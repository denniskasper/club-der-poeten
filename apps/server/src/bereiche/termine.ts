import { UHRZEITEN } from '@cdp/regeln/kalender';
import { istKartenlink } from '@cdp/regeln/ort';
import { TERMIN_HOECHSTENS, type NeuesTreffen } from '@cdp/regeln/schnittstelle';
import type { Termin } from '@cdp/regeln/typen';
import { and, asc, count, eq, isNull } from 'drizzle-orm';
import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  antworten,
  kommentare,
  nachrichten,
  termine as tabelle,
  zeitraeume,
} from '../db/schema.ts';
import type { Dienste } from '../dienste.ts';
import { sitzung } from '../zugang/sitzung.ts';

const Text = (hoechstens: number) => z.string().trim().min(1).max(hoechstens);

// `strictObject`, damit niemand annimmt, er könne für andere anlegen oder antworten.
const Neu = z.strictObject({
  id: z.uuid(),
  titel: Text(TERMIN_HOECHSTENS.titel),
  tag: z.iso.date(),
  uhrzeit: z.enum(UHRZEITEN),
  ort: Text(TERMIN_HOECHSTENS.ort).optional(),
  // Die App macht daraus einen Link, den alle antippen.
  kartenlink: Text(TERMIN_HOECHSTENS.kartenlink).refine(istKartenlink).optional(),
  notiz: Text(TERMIN_HOECHSTENS.notiz).optional(),
}) satisfies z.ZodType<NeuesTreffen>;
const NeueAntwort = z.strictObject({ antwort: z.enum(antworten.antwort.enumValues) });

export function termine({ db, uhr, aenderungen }: Dienste) {
  const router = Router();

  router.get('/termine', async (_req, res) => {
    // Alle Abfragen sehen denselben Stand.
    const [alle, daten, gegeben, anzahlen] = await db.transaction(
      async (tx) => [
        await tx.select().from(tabelle).orderBy(asc(tabelle.angelegtAm), asc(tabelle.id)),
        await tx
          .select()
          .from(zeitraeume)
          .orderBy(asc(zeitraeume.von), asc(zeitraeume.uhrzeit), asc(zeitraeume.id)),
        await tx.select().from(antworten),
        await tx
          .select({ termin: kommentare.termin, anzahl: count() })
          .from(kommentare)
          .groupBy(kommentare.termin),
      ],
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
    res.json(
      alle.map((t) => {
        const eigene = daten.filter((d) => d.termin === t.id);
        return {
          id: t.id,
          art: t.art,
          titel: t.titel,
          ort: t.ort ?? undefined,
          kartenlink: t.kartenlink ?? undefined,
          notiz: t.notiz ?? undefined,
          organisator: t.organisator,
          zeitraeume: eigene.map(({ id, von, bis, uhrzeit }) => ({
            id,
            von,
            bis,
            uhrzeit: uhrzeit ?? undefined,
            stimmen: {},
          })),
          festgelegt: eigene.find((d) => d.festgelegt)?.id,
          antworten: Object.fromEntries(
            gegeben.filter((a) => a.termin === t.id).map((a) => [a.mitglied, a.antwort]),
          ),
          kommentare: anzahlen.find((k) => k.termin === t.id)?.anzahl ?? 0,
          abgesagt: !!t.abgesagtAm,
        };
      }) satisfies Termin[],
    );
  });

  /** Legt das Treffen an und stellt seine Terminkarte in den Chat. */
  router.post('/termine', async (req, res) => {
    const { tag, uhrzeit, ...angaben } = Neu.parse(req.body);
    const { id } = angaben;
    const ich = sitzung(res).ich.id;
    const jetzt = uhr.jetzt();
    const angelegt = await db.transaction(async (tx) => {
      const neu = await tx
        .insert(tabelle)
        .values({ ...angaben, art: 'treffen', organisator: ich, angelegtAm: jetzt })
        .onConflictDoNothing()
        .returning();
      if (!neu.length) return false;
      await tx
        .insert(zeitraeume)
        .values({ termin: id, von: tag, bis: tag, uhrzeit, festgelegt: true });
      await tx.insert(nachrichten).values({ id: randomUUID(), von: ich, zeit: jetzt, termin: id });
      return true;
    });
    if (angelegt) {
      aenderungen.melde('termine');
      aenderungen.melde('chat');
    } else if (!(await db.$count(tabelle, and(eq(tabelle.id, id), eq(tabelle.organisator, ich)))))
      // Kam nur die Antwort nicht an, schickt das Gerät dasselbe Treffen noch einmal.
      return void res.status(409).json({ fehler: 'Diesen Termin gibt es schon' });
    res.status(201).json({ id });
  });

  /** Jeder antwortet nur für sich. Für wen, sagt allein die Sitzung. */
  router.put('/termine/:id/antwort', async (req, res) => {
    const termin = z.uuid().parse(req.params.id);
    const { antwort } = NeueAntwort.parse(req.body);
    const mitglied = sitzung(res).ich.id;
    const stand = await db.transaction(async (tx) => {
      // Sagt der Organisator im selben Moment ab, wartet er auf diese Antwort.
      const [zeile] = await tx
        .select({ abgesagtAm: tabelle.abgesagtAm })
        .from(tabelle)
        .where(eq(tabelle.id, termin))
        .for('share');
      if (!zeile) return 404;
      const fest = and(eq(zeitraeume.termin, termin), eq(zeitraeume.festgelegt, true));
      if (zeile.abgesagtAm || !(await tx.$count(zeitraeume, fest))) return 409;
      await tx
        .insert(antworten)
        .values({ termin, mitglied, antwort })
        .onConflictDoUpdate({ target: [antworten.termin, antworten.mitglied], set: { antwort } });
      return 204;
    });
    if (stand === 404) return void res.status(404).json({ fehler: 'Diesen Termin gibt es nicht' });
    if (stand === 409)
      return void res.status(409).json({ fehler: 'Für diesen Termin zählt keine Antwort' });
    aenderungen.melde('termine');
    res.status(204).end();
  });

  router.post('/termine/:id/absage', async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    const [termin] = await db.select().from(tabelle).where(eq(tabelle.id, id));
    if (!termin) return void res.status(404).json({ fehler: 'Diesen Termin gibt es nicht' });
    if (termin.organisator !== sitzung(res).ich.id)
      return void res.status(403).json({ fehler: 'Das darf nur der Organisator' });
    const abgesagt = await db
      .update(tabelle)
      .set({ abgesagtAm: uhr.jetzt() })
      .where(and(eq(tabelle.id, id), isNull(tabelle.abgesagtAm)))
      .returning();
    if (abgesagt.length) aenderungen.melde('termine');
    res.status(204).end();
  });

  return router;
}
