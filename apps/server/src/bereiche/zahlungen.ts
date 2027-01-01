import { schulden } from '@cdp/regeln/geld';
import type { GesendeteZahlung, NeueAktion, NeueZahlung } from '@cdp/regeln/schnittstelle';
import { gehtJetzt, NACHFRAGE_MS, stehtZu } from '@cdp/regeln/zahlungen';
import { and, asc, eq, inArray, isNotNull } from 'drizzle-orm';
import { Router, type Response } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { ausgaben, mitglieder, nachrichten, zahlungen as tabelle } from '../db/schema.ts';
import type { Dienste } from '../dienste.ts';
import { zurZahlung, type Schritt } from '../push/anlaesse.ts';
import { giltFuerNeues } from '../zugang/schluessel.ts';
import { sitzung } from '../zugang/sitzung.ts';
import { Verschluesselt } from '../zugang/verschluesselt.ts';
import { FUER } from './geld.ts';

/** Mehr fasst die Spalte nicht. Wie viel geht, sagt die Schuld. */
const Betrag = z.int().min(1).max(2_147_483_647);

// `strictObject`, damit nie der Freitext neben dem Verschlüsselten ankommt und niemand annimmt, er
// könne den Stand selbst bestimmen.
const Neu = z
  .strictObject({
    id: z.uuid(),
    von: z.uuid(),
    an: z.uuid(),
    betrag: Betrag,
    art: z.enum(tabelle.art.enumValues),
    inhalt: Verschluesselt(1000).optional(),
  })
  .refine((n) => n.von !== n.an, { path: ['an'] })
  .refine((n) => n.art === 'anders' || !n.inhalt, {
    path: ['inhalt'],
  }) satisfies z.ZodType<NeueZahlung>;

const Aktion = z.discriminatedUnion('aktion', [
  z.strictObject({
    aktion: z.enum([
      'bestaetigen',
      'nochNichtDa',
      'nichtsBekommen',
      'zurueckziehen',
      'rueckgaengig',
      'inDenChat',
    ]),
  }),
  z.strictObject({
    aktion: z.literal('nochEinmalFragen'),
    nachweis: z
      .strictObject({ inhalt: Verschluesselt(1000), datei: z.uuid() })
      .nullable()
      .optional(),
  }),
  z.strictObject({ aktion: z.enum(['teilbetrag', 'zustimmen']), betrag: Betrag }),
]) satisfies z.ZodType<NeueAktion>;

type Zeile = typeof tabelle.$inferSelect;

/** Eine Zahlung, wie `ich` sie sieht. Den Nachweis bekommen andere erst, wenn sie im Chat steht. */
const alsZahlung = (z: Zeile, ich: string): GesendeteZahlung => ({
  id: z.id,
  von: z.von,
  an: z.an,
  betrag: z.betrag,
  art: z.art,
  ...(z.version && z.daten && { inhalt: { version: z.version, daten: z.daten } }),
  status: z.status ?? undefined,
  wiederAb: z.wiederAb?.toISOString(),
  angekommen: z.angekommen ?? undefined,
  eingetragen: z.eingetragen ?? undefined,
  ablehnungen: z.ablehnungen,
  ...(z.nachweisVersion &&
    z.nachweisDaten &&
    (z.imChat || z.von === ich || z.an === ich) && {
      nachweis: { version: z.nachweisVersion, daten: z.nachweisDaten },
    }),
  ...(z.imChat && { imChat: true }),
  eingetragenVon: z.eingetragenVon,
  zeit: z.zeit.toISOString(),
});

const OHNE_NACHWEIS = { nachweis: null, nachweisVersion: null, nachweisDaten: null };
const GELOESCHT = { geloescht: true, version: null, daten: null, ...OHNE_NACHWEIS };

/** Was sich durch eine erlaubte Aktion ändert. */
function danach(z: Zeile, a: NeueAktion, jetzt: Date): Partial<Zeile> {
  switch (a.aktion) {
    case 'bestaetigen':
      return { status: null, wiederAb: null, angekommen: null };
    case 'nochNichtDa':
      return { wiederAb: new Date(jetzt.getTime() + NACHFRAGE_MS) };
    case 'nichtsBekommen':
      return { status: 'ungeklaert', wiederAb: null, ablehnungen: z.ablehnungen + 1 };
    case 'teilbetrag':
      return {
        status: 'teilbetrag',
        wiederAb: null,
        angekommen: a.betrag,
        ablehnungen: z.ablehnungen + 1,
      };
    case 'zustimmen':
      return { status: null, angekommen: null, betrag: a.betrag, eingetragen: z.betrag };
    case 'nochEinmalFragen':
      return {
        status: 'offen',
        angekommen: null,
        ...(a.nachweis === null && OHNE_NACHWEIS),
        ...(a.nachweis && {
          nachweis: a.nachweis.datei,
          nachweisVersion: a.nachweis.inhalt.version,
          nachweisDaten: a.nachweis.inhalt.daten,
        }),
      };
    case 'inDenChat':
      return { imChat: true };
    case 'zurueckziehen':
    case 'rueckgaengig':
      return GELOESCHT;
  }
}

/** Wer recht hat, entscheidet der Server nie. Er sorgt nur dafür, dass beide denselben Stand haben. */
export function zahlungen({ db, uhr, aenderungen, push, dateien }: Dienste) {
  const router = Router();

  const beende = (res: Response, id: string, [stand, fehler]: readonly [number, string?]) => {
    if (fehler) return void res.status(stand).json({ fehler });
    aenderungen.melde('geld');
    if (stand === 201) res.status(stand).json({ id });
    else res.status(stand).end();
  };

  /** Sagt dem anderen Mitglied Bescheid, falls es jetzt am Zug ist. */
  const sagBescheid = (res: Response, z: Pick<Zeile, 'id' | 'von' | 'an'>, schritt: Schritt) => {
    const { ich } = sitzung(res);
    const nachricht = zurZahlung(schritt, ich, z.id);
    if (nachricht) push.sendeAn(ich.id === z.von ? z.an : z.von, nachricht);
  };

  router.get('/zahlungen', async (_req, res) => {
    const alle = await db
      .select()
      .from(tabelle)
      .where(eq(tabelle.geloescht, false))
      .orderBy(asc(tabelle.zeit), asc(tabelle.id));
    const ich = sitzung(res).ich.id;
    res.json(alle.map((z) => alsZahlung(z, ich)));
  });

  /**
   * Trägt der Empfänger selbst ein, ist das schon seine Bestätigung. Hat die andere Person die Gruppe
   * verlassen, kann sie nichts mehr bestätigen. Dann gilt die Zahlung auch sofort.
   */
  router.post('/zahlungen', async (req, res) => {
    const { id, von, an, betrag, art, inhalt } = Neu.parse(req.body);
    const ich = sitzung(res).ich.id;
    if (ich !== von && ich !== an)
      return void res.status(403).json({ fehler: 'Das dürfen nur die beiden Beteiligten' });
    let neu = false;
    const stand = await db.transaction(async (tx) => {
      // Vor den Mitgliedern, denn wer die Gruppe verlässt, sperrt in dieser Reihenfolge.
      if (inhalt && !(await giltFuerNeues(tx, inhalt.version)))
        return [409, 'Dieser Schlüssel gilt nicht'] as const;
      // Tragen beide im selben Moment ein oder geht gerade jemand, wartet der zweite auf den ersten.
      const paar = await tx
        .select({ id: mitglieder.id, ausgeschiedenAm: mitglieder.ausgeschiedenAm })
        .from(mitglieder)
        .where(inArray(mitglieder.id, [von, an]))
        .orderBy(asc(mitglieder.id))
        .for('no key update');
      if (paar.length !== 2) return [409, 'Dieses Mitglied gibt es nicht'] as const;
      const [schon] = await tx.select().from(tabelle).where(eq(tabelle.id, id));
      // Kam nur die Antwort nicht an, schickt das Gerät dieselbe Zahlung noch einmal.
      if (schon)
        return schon.eingetragenVon === ich && schon.von === von && schon.an === an
          ? ([201] as const)
          : ([409, 'Diese Zahlung gibt es schon'] as const);
      // Die Zahlungen zuerst und nur einmal: Wird gerade eine bestätigt, ist sie hier entweder noch
      // unbestätigt oder mindert schon die Schuld.
      const bisher = await tx.select().from(tabelle).where(eq(tabelle.geloescht, false));
      if (bisher.some((b) => b.status && b.von === von && b.an === an))
        return [409, 'Hier wartet schon eine Zahlung auf die Bestätigung'] as const;
      const alle = await tx
        .select({ betrag: ausgaben.betrag, bezahltVon: ausgaben.bezahltVon, fuer: FUER })
        .from(ausgaben)
        .where(isNotNull(ausgaben.daten));
      const eingetragen = bisher.map((b) => alsZahlung(b, ich));
      const schuld = schulden(alle, eingetragen).find((s) => s.von === von && s.an === an);
      if (!schuld || betrag > schuld.betrag)
        return [409, 'So viel ist hier nicht geschuldet'] as const;
      const { rowCount } = await tx
        .insert(tabelle)
        .values({
          id,
          von,
          an,
          betrag,
          art,
          ...inhalt,
          status: ich === an || paar.some((m) => m.ausgeschiedenAm) ? null : 'offen',
          eingetragenVon: ich,
          zeit: uhr.jetzt(),
        })
        .onConflictDoNothing();
      neu = !!rowCount;
      return neu ? ([201] as const) : ([409, 'Diese Zahlung gibt es schon'] as const);
    });
    beende(res, id, stand);
    if (neu && ich === von) sagBescheid(res, { id, von, an }, 'eintragen');
  });

  /** Handeln beide im selben Moment, wartet der zweite und kommt dann vielleicht zu spät. */
  router.post('/zahlungen/:id/aktion', async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    const aktion = Aktion.parse(req.body);
    const ich = sitzung(res).ich.id;
    const nachweis = aktion.aktion === 'nochEinmalFragen' ? aktion.nachweis : undefined;
    let geaendert: Zeile | undefined;
    /** Die Karte im Chat ist neu, oder die Zahlung dazu ist weg. */
    let chatGeaendert = false;
    const stand = await db.transaction(async (tx) => {
      // Vor der Zahlung, damit alle in derselben Reihenfolge sperren.
      if (nachweis && !(await giltFuerNeues(tx, nachweis.inhalt.version)))
        return [409, 'Dieser Schlüssel gilt nicht'] as const;
      const [zahlung] = await tx.select().from(tabelle).where(eq(tabelle.id, id)).for('update');
      if (!zahlung) return [404, 'Diese Zahlung gibt es nicht'] as const;
      const gegangen = and(
        inArray(mitglieder.id, [zahlung.von, zahlung.an]),
        isNotNull(mitglieder.ausgeschiedenAm),
      );
      const allein = (await tx.$count(mitglieder, gegangen)) > 0;
      if (!stehtZu(zahlung, ich, aktion.aktion, allein))
        return [403, 'Das steht dir bei dieser Zahlung nicht zu'] as const;
      if (zahlung.geloescht)
        // Kam nur die Antwort nicht an, löscht das Gerät noch einmal.
        return aktion.aktion === 'zurueckziehen' || aktion.aktion === 'rueckgaengig'
          ? ([204] as const)
          : ([404, 'Diese Zahlung gibt es nicht mehr'] as const);
      // Kam nur die Antwort nicht an oder war der andere schneller, steht sie schon dort.
      if (aktion.aktion === 'inDenChat' && zahlung.imChat) return [204] as const;
      const { status, ablehnungen } = zahlung;
      if (!gehtJetzt({ status: status ?? undefined, ablehnungen }, aktion.aktion))
        return [409, 'Diese Zahlung hat inzwischen einen anderen Stand'] as const;
      if (aktion.aktion === 'teilbetrag' && aktion.betrag >= zahlung.betrag)
        return [400, 'Ein Teilbetrag ist kleiner als der eingetragene Betrag'] as const;
      if (aktion.aktion === 'zustimmen' && aktion.betrag !== zahlung.angekommen)
        return [409, 'Der Teilbetrag hat sich geändert'] as const;
      if (nachweis && !(await dateien.benutze(tx, nachweis.datei, ich, nachweis.inhalt.version)))
        return [409, 'Diese Datei gibt es nicht'] as const;
      const zeit = uhr.jetzt();
      const neu = danach(zahlung, aktion, zeit);
      await tx.update(tabelle).set(neu).where(eq(tabelle.id, id));
      if (neu.imChat)
        await tx.insert(nachrichten).values({ id: randomUUID(), von: ich, zeit, zahlung: id });
      geaendert = zahlung;
      chatGeaendert = !!neu.imChat || (!!neu.geloescht && zahlung.imChat);
      // Ersetzt, entfernt oder samt der Zahlung gelöscht.
      if (neu.nachweis !== undefined && zahlung.nachweis)
        await dateien.loesche(tx, zahlung.nachweis);
      return [204] as const;
    });
    // Der Chat zuerst: Dann weiß er schon, warum die Zahlung fehlt.
    if (chatGeaendert) aenderungen.melde('chat');
    beende(res, id, stand);
    if (geaendert) sagBescheid(res, geaendert, aktion.aktion);
  });

  return router;
}
