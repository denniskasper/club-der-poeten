import { UHRZEITEN } from '@cdp/regeln/kalender';
import { istKartenlink } from '@cdp/regeln/ort';
import {
  TERMIN_HOECHSTENS,
  type NeueAbstimmung,
  type NeuesTreffen,
} from '@cdp/regeln/schnittstelle';
import { darfFestlegen, stehtZurWahl } from '@cdp/regeln/termine';
import type { NeuesDatum, Termin } from '@cdp/regeln/typen';
import { and, asc, count, eq, isNull } from 'drizzle-orm';
import { Router, type Response } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  antworten,
  kommentare,
  nachrichten,
  stimmen,
  termine as tabelle,
  zeitraeume,
} from '../db/schema.ts';
import type { Dienste } from '../dienste.ts';
import { sitzung } from '../zugang/sitzung.ts';

const Text = (hoechstens: number) => z.string().trim().min(1).max(hoechstens);

// `strictObject`, damit niemand annimmt, er könne für andere anlegen oder antworten.
const Angaben = z.strictObject({
  id: z.uuid(),
  titel: Text(TERMIN_HOECHSTENS.titel),
  ort: Text(TERMIN_HOECHSTENS.ort).optional(),
  // Die App macht daraus einen Link, den alle antippen.
  kartenlink: Text(TERMIN_HOECHSTENS.kartenlink).refine(istKartenlink).optional(),
  notiz: Text(TERMIN_HOECHSTENS.notiz).optional(),
});
const NeuFest = Angaben.extend({
  tag: z.iso.date(),
  uhrzeit: z.enum(UHRZEITEN),
}) satisfies z.ZodType<NeuesTreffen>;

const ohneDoppelte = (daten: NeuesDatum[]) =>
  daten.every((d, i) => !stehtZurWahl(daten.slice(0, i), d));
const Zeitraum = z.strictObject({ von: z.iso.date(), bis: z.iso.date() });
/** Was je nach Art des Termins zur Wahl stehen kann. */
const ZurWahl = {
  treffen: z
    .array(
      Zeitraum.extend({ uhrzeit: z.enum(UHRZEITEN).optional() }).refine((d) => d.von === d.bis),
    )
    .min(1)
    .refine(ohneDoppelte),
  ausflug: z
    .array(Zeitraum.refine((d) => d.von <= d.bis))
    .min(1)
    .refine(ohneDoppelte),
};
const NeuZurWahl = z.discriminatedUnion('art', [
  Angaben.extend({ art: z.literal('treffen'), zeitraeume: ZurWahl.treffen.min(2) }),
  Angaben.extend({ art: z.literal('ausflug'), zeitraeume: ZurWahl.ausflug }),
]) satisfies z.ZodType<NeueAbstimmung>;
const Neu = z.union([NeuFest, NeuZurWahl]);
const NeueStimme = z.strictObject({ stimme: z.enum(stimmen.stimme.enumValues) });
const Festlegung = z.strictObject({ zeitraum: z.uuid() });
const NeueAntwort = z.strictObject({ antwort: z.enum(antworten.antwort.enumValues) });

type Tx = Parameters<Parameters<Dienste['db']['transaction']>[0]>[0];

/**
 * Der Termin mit allen Zeiträumen. Bis zum Ende der Transaktion legt niemand anders etwas fest
 * oder sagt ab. Mit `update` schlägt auch niemand etwas vor.
 */
async function sperre(tx: Tx, id: string, art: 'share' | 'update') {
  const [termin] = await tx.select().from(tabelle).where(eq(tabelle.id, id)).for(art);
  if (!termin) return undefined;
  const daten = await tx.select().from(zeitraeume).where(eq(zeitraeume.termin, id));
  const festgelegt = daten.find((d) => d.festgelegt)?.id;
  return { ...termin, daten, festgelegt, inAbstimmung: !festgelegt && !termin.abgesagtAm };
}

/** Wer etwas vorschlägt, kann dann auch. */
async function stelleZurWahl(tx: Tx, termin: string, mitglied: string, daten: NeuesDatum[]) {
  const neu = await tx
    .insert(zeitraeume)
    .values(daten.map((d) => ({ ...d, termin })))
    .returning();
  await tx
    .insert(stimmen)
    .values(neu.map((z) => ({ zeitraum: z.id, mitglied, stimme: 'ja' as const })));
}

export function termine({ db, uhr, aenderungen }: Dienste) {
  const router = Router();

  const beende = (res: Response, [stand, fehler]: readonly [number, string?]) => {
    if (fehler) return void res.status(stand).json({ fehler });
    aenderungen.melde('termine');
    res.status(stand).end();
  };
  const FEHLT = [404, 'Diesen Termin gibt es nicht'] as const;
  const FEHLT_ZEITRAUM = [404, 'Diesen Zeitraum gibt es nicht'] as const;
  const VORBEI = [409, 'Hier wird nicht mehr abgestimmt'] as const;

  router.get('/termine', async (_req, res) => {
    // Alle Abfragen sehen denselben Stand.
    const [alle, daten, gegeben, abgestimmt, anzahlen] = await db.transaction(
      async (tx) => [
        await tx.select().from(tabelle).orderBy(asc(tabelle.angelegtAm), asc(tabelle.id)),
        await tx
          .select()
          .from(zeitraeume)
          .orderBy(
            asc(zeitraeume.von),
            asc(zeitraeume.bis),
            asc(zeitraeume.uhrzeit),
            asc(zeitraeume.id),
          ),
        await tx.select().from(antworten),
        await tx.select().from(stimmen),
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
        const festgelegt = eigene.find((d) => d.festgelegt)?.id;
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
            stimmen: Object.fromEntries(
              abgestimmt.filter((s) => s.zeitraum === id).map((s) => [s.mitglied, s.stimme]),
            ),
          })),
          festgelegt,
          abstimmungSeit: festgelegt ? undefined : t.angelegtAm.toISOString(),
          antworten: Object.fromEntries(
            gegeben.filter((a) => a.termin === t.id).map((a) => [a.mitglied, a.antwort]),
          ),
          kommentare: anzahlen.find((k) => k.termin === t.id)?.anzahl ?? 0,
          abgesagt: !!t.abgesagtAm,
        };
      }) satisfies Termin[],
    );
  });

  /** Legt den Termin an und stellt seine Terminkarte in den Chat. */
  router.post('/termine', async (req, res) => {
    const neuer = Neu.parse(req.body);
    const { id, titel, ort, kartenlink, notiz } = neuer;
    const art = 'art' in neuer ? neuer.art : 'treffen';
    const ich = sitzung(res).ich.id;
    const jetzt = uhr.jetzt();
    const angelegt = await db.transaction(async (tx) => {
      const neu = await tx
        .insert(tabelle)
        .values({ id, art, titel, ort, kartenlink, notiz, organisator: ich, angelegtAm: jetzt })
        .onConflictDoNothing()
        .returning();
      if (!neu.length) return false;
      if ('zeitraeume' in neuer) await stelleZurWahl(tx, id, ich, neuer.zeitraeume);
      else {
        const { tag, uhrzeit } = neuer;
        await tx
          .insert(zeitraeume)
          .values({ termin: id, von: tag, bis: tag, uhrzeit, festgelegt: true });
      }
      await tx.insert(nachrichten).values({ id: randomUUID(), von: ich, zeit: jetzt, termin: id });
      return true;
    });
    if (angelegt) {
      aenderungen.melde('termine');
      aenderungen.melde('chat');
    } else if (!(await db.$count(tabelle, and(eq(tabelle.id, id), eq(tabelle.organisator, ich)))))
      // Kam nur die Antwort nicht an, schickt das Gerät denselben Termin noch einmal.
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

  /** Auch hier sagt allein die Sitzung, für wen. */
  router.put('/termine/:id/zeitraeume/:zeitraum/stimme', async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    const zeitraum = z.uuid().parse(req.params.zeitraum);
    const { stimme } = NeueStimme.parse(req.body);
    const mitglied = sitzung(res).ich.id;
    const stand = await db.transaction(async (tx) => {
      const termin = await sperre(tx, id, 'share');
      if (!termin) return FEHLT;
      if (!termin.daten.some((d) => d.id === zeitraum)) return FEHLT_ZEITRAUM;
      if (!termin.inAbstimmung) return VORBEI;
      await tx
        .insert(stimmen)
        .values({ zeitraum, mitglied, stimme })
        .onConflictDoUpdate({ target: [stimmen.zeitraum, stimmen.mitglied], set: { stimme } });
      return [204] as const;
    });
    beende(res, stand);
  });

  /** Kommen mehrere auf einmal, gelten alle oder keiner. */
  router.post('/termine/:id/zeitraeume', async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    const ich = sitzung(res).ich.id;
    const stand = await db.transaction(async (tx) => {
      const termin = await sperre(tx, id, 'update');
      if (!termin) return FEHLT;
      const Vorschlag = z.strictObject({ zeitraeume: ZurWahl[termin.art] });
      const neu: NeuesDatum[] = Vorschlag.parse(req.body).zeitraeume;
      if (!termin.inAbstimmung) return VORBEI;
      const bisher = termin.daten.map((d) => ({ ...d, uhrzeit: d.uhrzeit ?? undefined }));
      if (neu.some((d) => stehtZurWahl(bisher, d)))
        return [409, 'Dieser Zeitraum steht schon zur Wahl'] as const;
      await stelleZurWahl(tx, id, ich, neu);
      return [201] as const;
    });
    beende(res, stand);
  });

  /** Tun es zwei im selben Moment, wartet der zweite und kommt dann zu spät. */
  router.post('/termine/:id/festlegung', async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    const { zeitraum } = Festlegung.parse(req.body);
    const ich = sitzung(res).ich.id;
    const stand = await db.transaction(async (tx) => {
      const termin = await sperre(tx, id, 'update');
      if (!termin) return FEHLT;
      const { organisator, angelegtAm } = termin;
      const abstimmungSeit = angelegtAm.toISOString();
      if (!darfFestlegen({ organisator, abstimmungSeit }, ich, uhr.jetzt()))
        return [403, 'Das darf noch nur der Organisator'] as const;
      if (!termin.daten.some((d) => d.id === zeitraum)) return FEHLT_ZEITRAUM;
      // Kam nur die Antwort nicht an, legt das Gerät denselben Zeitraum noch einmal fest.
      if (termin.festgelegt === zeitraum && !termin.abgesagtAm) return [204] as const;
      if (!termin.inAbstimmung) return VORBEI;
      await tx.update(zeitraeume).set({ festgelegt: true }).where(eq(zeitraeume.id, zeitraum));
      return [204] as const;
    });
    beende(res, stand);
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
