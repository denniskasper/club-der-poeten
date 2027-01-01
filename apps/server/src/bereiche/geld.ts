import {
  AUSGABE_HOECHSTENS,
  type GesendeteAusgabe,
  type NeueAusgabe,
} from '@cdp/regeln/schnittstelle';
import { and, asc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { ausgaben as tabelle, beteiligte, mitglieder, nachrichten, termine } from '../db/schema.ts';
import type { Dienste } from '../dienste.ts';
import { giltFuerNeues } from '../zugang/schluessel.ts';
import { sitzung } from '../zugang/sitzung.ts';
import { Verschluesselt } from '../zugang/verschluesselt.ts';

// `strictObject`, damit nie der Titel neben dem Verschlüsselten ankommt und niemand annimmt, er
// könne im Namen anderer eintragen.
const Neu = z
  .strictObject({
    id: z.uuid(),
    inhalt: Verschluesselt(1000),
    betrag: z.int().min(1).max(AUSGABE_HOECHSTENS.betrag),
    bezahltVon: z.uuid(),
    fuer: z
      .array(z.uuid())
      .min(1)
      .refine((ids) => new Set(ids).size === ids.length),
    terminId: z.uuid().optional(),
    /** Der Beleg, schon hochgeladen, siehe `dateien.ts`. */
    datei: z.uuid().optional(),
  })
  // Wer nur für sich selbst bezahlt, hat nichts zu teilen.
  .refine((a) => a.fuer.some((id) => id !== a.bezahltVon), {
    path: ['fuer'],
  }) satisfies z.ZodType<NeueAusgabe>;

/** Immer in derselben Reihenfolge, damit überall dieselben Mitglieder die übrigen Cent tragen. */
export const FUER = sql<string[]>`(
  SELECT json_agg(b.mitglied ORDER BY m.dabei_seit, m.id)
  FROM ${beteiligte} b JOIN ${mitglieder} m ON m.id = b.mitglied
  WHERE b.ausgabe = ${tabelle}.id)`;

/** Kennt Beträge und Beteiligte, aber nie Titel und Beleg. */
export function geld({ db, uhr, aenderungen, dateien }: Dienste) {
  const router = Router();

  router.get('/ausgaben', async (_req, res) => {
    const alle = await db
      .select({
        id: tabelle.id,
        betrag: tabelle.betrag,
        bezahltVon: tabelle.bezahltVon,
        termin: tabelle.termin,
        eingetragenVon: tabelle.eingetragenVon,
        zeit: tabelle.zeit,
        version: tabelle.version,
        daten: tabelle.daten,
        fuer: FUER,
      })
      .from(tabelle)
      .where(isNotNull(tabelle.daten))
      .orderBy(asc(tabelle.zeit), asc(tabelle.id));
    res.json(
      alle.map(({ termin, version, daten, zeit, ...a }) => ({
        ...a,
        inhalt: { version: version!, daten: daten! },
        ...(termin && { terminId: termin }),
        zeit: zeit.toISOString(),
      })) satisfies GesendeteAusgabe[],
    );
  });

  /** Trägt die Ausgabe ein und meldet sie im Chat. */
  router.post('/ausgaben', async (req, res) => {
    const { id, inhalt, betrag, bezahltVon, fuer, terminId, datei } = Neu.parse(req.body);
    const ich = sitzung(res).ich.id;
    const leute = [...new Set([bezahltVon, ...fuer])];
    const zeit = uhr.jetzt();
    const stand = await db.transaction(async (tx) => {
      if (!(await giltFuerNeues(tx, inhalt.version)))
        return { fehler: 'Dieser Schlüssel gilt nicht' };
      // Vor allem anderen: Inzwischen hat vielleicht jemand die Gruppe verlassen.
      if (await tx.$count(tabelle, eq(tabelle.id, id))) return 'schon da';
      // Wer die Gruppe verlassen hat, trägt zu nichts Neuem mehr bei.
      const dabei = and(inArray(mitglieder.id, leute), isNull(mitglieder.ausgeschiedenAm));
      if ((await tx.$count(mitglieder, dabei)) !== leute.length)
        return { fehler: 'Dieses Mitglied gibt es nicht' };
      if (terminId && !(await tx.$count(termine, eq(termine.id, terminId))))
        return { fehler: 'Diesen Termin gibt es nicht' };
      const { rowCount } = await tx
        .insert(tabelle)
        .values({ id, betrag, bezahltVon, termin: terminId, eingetragenVon: ich, zeit, ...inhalt })
        .onConflictDoNothing();
      if (!rowCount) return 'schon da';
      if (datei) {
        if (!(await dateien.benutze(tx, datei, ich, inhalt.version))) {
          await tx.delete(tabelle).where(eq(tabelle.id, id));
          return { fehler: 'Diese Datei gibt es nicht' };
        }
        await tx.update(tabelle).set({ datei }).where(eq(tabelle.id, id));
      }
      await tx.insert(beteiligte).values(fuer.map((mitglied) => ({ ausgabe: id, mitglied })));
      await tx.insert(nachrichten).values({ id: randomUUID(), von: ich, zeit, ausgabe: id });
      return 'neu';
    });
    if (typeof stand === 'object') return void res.status(409).json(stand);
    if (stand === 'neu') {
      aenderungen.melde('geld');
      aenderungen.melde('chat');
    } else if (
      !(await db.$count(tabelle, and(eq(tabelle.id, id), eq(tabelle.eingetragenVon, ich))))
    )
      // Kam nur die Antwort nicht an, schickt das Gerät dieselbe Ausgabe noch einmal.
      return void res.status(409).json({ fehler: 'Diese Ausgabe gibt es schon' });
    res.status(201).json({ id });
  });

  /** Ohne Titel zählt sie nicht mehr. Die leere Zeile bleibt für den Chat und gegen Wiederholtes. */
  router.delete('/ausgaben/:id', async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    const [ausgabe] = await db.select().from(tabelle).where(eq(tabelle.id, id));
    if (!ausgabe) return void res.status(404).json({ fehler: 'Diese Ausgabe gibt es nicht' });
    if (ausgabe.eingetragenVon !== sitzung(res).ich.id)
      return void res.status(403).json({ fehler: 'Das darf nur, wer sie eingetragen hat' });
    const geloescht = await db.transaction(async (tx) => {
      const { rowCount } = await tx
        .update(tabelle)
        .set({ version: null, daten: null, datei: null })
        .where(and(eq(tabelle.id, id), isNotNull(tabelle.daten)));
      if (rowCount && ausgabe.datei) await dateien.loesche(tx, ausgabe.datei);
      return !!rowCount;
    });
    if (geloescht) {
      // Der Chat zuerst: Dann weiß er schon, warum die Ausgabe fehlt.
      aenderungen.melde('chat');
      aenderungen.melde('geld');
    }
    res.status(204).end();
  });

  return router;
}
