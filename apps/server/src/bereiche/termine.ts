import { UHRZEITEN } from '@cdp/regeln/kalender';
import { istKartenlink } from '@cdp/regeln/ort';
import {
  TERMIN_HOECHSTENS,
  type GeaenderterTermin,
  type NeueAbstimmung,
  type NeuesTreffen,
  type Pushnachricht,
} from '@cdp/regeln/schnittstelle';
import { darfFestlegen, darfOrganisieren, stehtZurWahl } from '@cdp/regeln/termine';
import type { NeuesDatum, Termin } from '@cdp/regeln/typen';
import { and, asc, count, eq } from 'drizzle-orm';
import { Router, type Response } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  antworten,
  erinnerungen,
  kommentare,
  mitglieder,
  nachrichten,
  stimmen,
  termine as tabelle,
  zeitraeume,
} from '../db/schema.ts';
import type { Dienste } from '../dienste.ts';
import { zumTermin } from '../push/anlaesse.ts';
import { oeffentlich } from '../zugang/mitglied.ts';
import type { Vorgang } from '../zugang/schluessel.ts';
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
/** Was fehlt, bleibt. `null` leert eine Angabe. */
const Aenderbar = z.strictObject({
  titel: Angaben.shape.titel.optional(),
  ort: Angaben.shape.ort.nullable(),
  kartenlink: Angaben.shape.kartenlink.nullable(),
  notiz: Angaben.shape.notiz.nullable(),
});
/** Welches Datum nach einer Änderung feststehen kann. Wie beim Anlegen hat ein Treffen eine Uhrzeit. */
const Geaendert = {
  treffen: Aenderbar.extend({
    datum: Zeitraum.extend({ uhrzeit: z.enum(UHRZEITEN) })
      .refine((d) => d.von === d.bis)
      .optional(),
  }),
  ausflug: Aenderbar.extend({ datum: Zeitraum.refine((d) => d.von <= d.bis).optional() }),
} satisfies Record<Termin['art'], z.ZodType<GeaenderterTermin>>;
const NeueStimme = z.strictObject({ stimme: z.enum(stimmen.stimme.enumValues) });
const Festlegung = z.strictObject({ zeitraum: z.uuid() });
const NeueAntwort = z.strictObject({
  antwort: z.enum(antworten.antwort.enumValues),
  /** Für welches Datum sie gilt. Hat es sich gerade geändert, zählt die Antwort nicht. */
  zeitraum: z.uuid().optional(),
});

/**
 * Der Termin mit allen Zeiträumen. Bis zum Ende der Transaktion legt niemand anders etwas fest
 * oder sagt ab. Mit `update` schlägt auch niemand etwas vor.
 */
async function sperre(tx: Vorgang, id: string, art: 'share' | 'update') {
  const [termin] = await tx.select().from(tabelle).where(eq(tabelle.id, id)).for(art);
  if (!termin) return undefined;
  const daten = await tx.select().from(zeitraeume).where(eq(zeitraeume.termin, id));
  const festgelegt = daten.find((d) => d.festgelegt)?.id;
  const [m] = await tx.select().from(mitglieder).where(eq(mitglieder.id, termin.organisator));
  return {
    ...termin,
    organisator: oeffentlich(m!),
    daten,
    festgelegt,
    inAbstimmung: !festgelegt && !termin.abgesagtAm,
  };
}

export const alsDatum = ({ von, bis, uhrzeit }: typeof zeitraeume.$inferSelect): NeuesDatum => ({
  von,
  bis,
  uhrzeit: uhrzeit ?? undefined,
});

type Zeile = Pick<typeof tabelle.$inferSelect, 'id' | 'geoeffnetAm' | 'angelegtAm'>;
/** Mit jedem Öffnen beginnt sie neu. */
export const abstimmungBegann = ({ geoeffnetAm, angelegtAm }: Zeile) => geoeffnetAm ?? angelegtAm;
const abstimmungSeit = (termin: Zeile) => abstimmungBegann(termin).toISOString();
/** Nur, was zur laufenden Abstimmung gehört. Nach dem Öffnen zählt die alte Erinnerung nicht mehr. */
const erinnertAm = (termin: Zeile, verschickte: (typeof erinnerungen.$inferSelect)[]) =>
  verschickte
    .find((e) => e.bezug === termin.id && +e.seit === +abstimmungBegann(termin))
    ?.verschicktAm.toISOString();

/** Wer etwas vorschlägt, kann dann auch. */
async function stelleZurWahl(
  tx: Vorgang,
  termin: string,
  mitglied: string,
  daten: NeuesDatum[],
  vorgeschlagenAm: Date,
) {
  const neu = await tx
    .insert(zeitraeume)
    .values(daten.map((d) => ({ ...d, termin, vorgeschlagenAm })))
    .returning();
  await tx
    .insert(stimmen)
    .values(neu.map((z) => ({ zeitraum: z.id, mitglied, stimme: 'ja' as const })));
}

/**
 * Von jetzt an steht ein anderes Datum fest, und niemand hat darauf geantwortet. Es bekommt immer
 * eine neue Kennung, auch wenn es schon zur Wahl steht. So zählen weder alte Stimmen dafür noch
 * eine Antwort, die noch dem bisherigen Datum galt.
 */
async function verschiebe(
  tx: Vorgang,
  termin: string,
  daten: (typeof zeitraeume.$inferSelect)[],
  neu: NeuesDatum,
  feststehtSeit: Date,
) {
  const alt = daten.find((d) => d.festgelegt)!;
  await tx.delete(antworten).where(eq(antworten.termin, termin));
  // Hat die Gruppe über das alte abgestimmt, steht es nach dem Öffnen wieder zur Wahl.
  if (await tx.$count(stimmen, eq(stimmen.zeitraum, alt.id)))
    await tx.update(zeitraeume).set({ festgelegt: false }).where(eq(zeitraeume.id, alt.id));
  else await tx.delete(zeitraeume).where(eq(zeitraeume.id, alt.id));
  await tx.insert(zeitraeume).values({ ...neu, termin, festgelegt: true });
  await tx.update(tabelle).set({ feststehtSeit }).where(eq(tabelle.id, termin));
}

export function termine({ db, uhr, aenderungen, push }: Dienste) {
  const router = Router();

  /** Was die anderen als Push-Nachricht erfahren, steht an dritter Stelle. */
  type Ausgang = readonly [number, string?, Pushnachricht?];
  const beende = (res: Response, [stand, fehler, nachricht]: Ausgang) => {
    if (fehler) return void res.status(stand).json({ fehler });
    aenderungen.melde('termine');
    if (nachricht) push.sendeAnAlleAusser(sitzung(res).ich.id, nachricht);
    res.status(stand).end();
  };
  const FEHLT = [404, 'Diesen Termin gibt es nicht'] as const;
  const FEHLT_ZEITRAUM = [404, 'Diesen Zeitraum gibt es nicht'] as const;
  const NUR_ORGANISATOR = [403, 'Das darf nur der Organisator'] as const;
  const ABGESAGT = [409, 'Dieser Termin ist abgesagt'] as const;
  const VORBEI = [409, 'Hier wird nicht mehr abgestimmt'] as const;

  router.get('/termine', async (_req, res) => {
    // Alle Abfragen sehen denselben Stand.
    const [alle, daten, gegeben, abgestimmt, anzahlen, verschickte] = await db.transaction(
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
        await tx.select().from(erinnerungen).where(eq(erinnerungen.anlass, 'festlegen')),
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
          abstimmungSeit: festgelegt ? undefined : abstimmungSeit(t),
          erinnertAm: festgelegt ? undefined : erinnertAm(t, verschickte),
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
        .values({
          id,
          art,
          titel,
          ort,
          kartenlink,
          notiz,
          organisator: ich,
          angelegtAm: jetzt,
          feststehtSeit: 'tag' in neuer ? jetzt : undefined,
        })
        .onConflictDoNothing()
        .returning();
      if (!neu.length) return false;
      if ('zeitraeume' in neuer) await stelleZurWahl(tx, id, ich, neuer.zeitraeume, jetzt);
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
      const datum =
        'tag' in neuer ? { von: neuer.tag, bis: neuer.tag, uhrzeit: neuer.uhrzeit } : undefined;
      push.sendeAnAlleAusser(
        ich,
        zumTermin('geplant', sitzung(res).ich, { id, art, titel }, datum),
      );
    } else if (!(await db.$count(tabelle, and(eq(tabelle.id, id), eq(tabelle.organisator, ich)))))
      // Kam nur die Antwort nicht an, schickt das Gerät denselben Termin noch einmal.
      return void res.status(409).json({ fehler: 'Diesen Termin gibt es schon' });
    res.status(201).json({ id });
  });

  /** Alles gilt auf einmal oder gar nicht. */
  router.put('/termine/:id', async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    const ich = sitzung(res).ich.id;
    const stand = await db.transaction(async (tx) => {
      const termin = await sperre(tx, id, 'update');
      if (!termin) return FEHLT;
      if (!darfOrganisieren(termin.organisator, ich)) return NUR_ORGANISATOR;
      const neu: GeaenderterTermin = Geaendert[termin.art].parse(req.body);
      if (termin.abgesagtAm) return ABGESAGT;
      const { datum, ...angaben } = neu;
      let verschoben = false;
      if (datum) {
        const bisher = termin.daten.find((d) => d.festgelegt);
        if (!bisher) return [409, 'Über das Datum wird noch abgestimmt'] as const;
        verschoben = !stehtZurWahl([alsDatum(bisher)], datum);
        if (verschoben) await verschiebe(tx, id, termin.daten, datum, uhr.jetzt());
      }
      // Ohne eine einzige Spalte wirft `set`.
      if (Object.keys(angaben).length)
        await tx.update(tabelle).set(angaben).where(eq(tabelle.id, id));
      if (!verschoben) return [204] as const;
      const jetzt = { ...termin, titel: angaben.titel ?? termin.titel };
      return [204, undefined, zumTermin('verschoben', sitzung(res).ich, jetzt, datum)] as const;
    });
    beende(res, stand);
  });

  /** Zeiträume und Stimmen bleiben. Ist die Abstimmung schon offen, ändert sich nichts. */
  router.post('/termine/:id/oeffnung', async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    const ich = sitzung(res).ich.id;
    const stand = await db.transaction(async (tx) => {
      const termin = await sperre(tx, id, 'update');
      if (!termin) return FEHLT;
      if (!darfOrganisieren(termin.organisator, ich)) return NUR_ORGANISATOR;
      if (termin.abgesagtAm) return ABGESAGT;
      const fest = termin.daten.find((d) => d.festgelegt);
      if (!fest) return [204] as const;
      await tx.delete(antworten).where(eq(antworten.termin, id));
      const andere = termin.daten.filter((d) => d !== fest).map(alsDatum);
      // Nach `verschiebe` kann dasselbe Datum schon mit seinen Stimmen zur Wahl stehen.
      if (stehtZurWahl(andere, alsDatum(fest)))
        await tx.delete(zeitraeume).where(eq(zeitraeume.id, fest.id));
      else await tx.update(zeitraeume).set({ festgelegt: false }).where(eq(zeitraeume.id, fest.id));
      await tx.update(tabelle).set({ geoeffnetAm: uhr.jetzt() }).where(eq(tabelle.id, id));
      return [204, undefined, zumTermin('geoeffnet', sitzung(res).ich, termin)] as const;
    });
    beende(res, stand);
  });

  /** Jeder antwortet nur für sich. Für wen, sagt allein die Sitzung. */
  router.put('/termine/:id/antwort', async (req, res) => {
    const termin = z.uuid().parse(req.params.id);
    const { antwort, zeitraum } = NeueAntwort.parse(req.body);
    const mitglied = sitzung(res).ich.id;
    const stand = await db.transaction(async (tx) => {
      // Sagt der Organisator im selben Moment ab, wartet er auf diese Antwort.
      const [zeile] = await tx
        .select({ abgesagtAm: tabelle.abgesagtAm })
        .from(tabelle)
        .where(eq(tabelle.id, termin))
        .for('share');
      if (!zeile) return 404;
      const fest = and(
        eq(zeitraeume.termin, termin),
        eq(zeitraeume.festgelegt, true),
        zeitraum ? eq(zeitraeume.id, zeitraum) : undefined,
      );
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
      const bisher = termin.daten.map(alsDatum);
      if (neu.some((d) => stehtZurWahl(bisher, d)))
        return [409, 'Dieser Zeitraum steht schon zur Wahl'] as const;
      await stelleZurWahl(tx, id, ich, neu, uhr.jetzt());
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
      const verschickte = await tx
        .select()
        .from(erinnerungen)
        .where(and(eq(erinnerungen.anlass, 'festlegen'), eq(erinnerungen.bezug, id)));
      const fristen = {
        abstimmungSeit: abstimmungSeit(termin),
        erinnertAm: erinnertAm(termin, verschickte),
      };
      const jetzt = uhr.jetzt();
      if (!darfFestlegen(fristen, termin.organisator, ich, jetzt))
        return [403, 'Das darf noch nur der Organisator'] as const;
      const datum = termin.daten.find((d) => d.id === zeitraum);
      if (!datum) return FEHLT_ZEITRAUM;
      // Kam nur die Antwort nicht an, legt das Gerät denselben Zeitraum noch einmal fest.
      if (termin.festgelegt === zeitraum && !termin.abgesagtAm) return [204] as const;
      if (!termin.inAbstimmung) return VORBEI;
      await tx.update(zeitraeume).set({ festgelegt: true }).where(eq(zeitraeume.id, zeitraum));
      await tx.update(tabelle).set({ feststehtSeit: jetzt }).where(eq(tabelle.id, id));
      const nachricht = zumTermin('festgelegt', sitzung(res).ich, termin, alsDatum(datum));
      return [204, undefined, nachricht] as const;
    });
    beende(res, stand);
  });

  router.post('/termine/:id/absage', async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    const { ich } = sitzung(res);
    const stand = await db.transaction(async (tx) => {
      const termin = await sperre(tx, id, 'update');
      if (!termin) return FEHLT;
      if (!darfOrganisieren(termin.organisator, ich.id)) return NUR_ORGANISATOR;
      if (termin.abgesagtAm) return [204] as const;
      await tx.update(tabelle).set({ abgesagtAm: uhr.jetzt() }).where(eq(tabelle.id, id));
      return [204, undefined, zumTermin('abgesagt', ich, termin)] as const;
    });
    beende(res, stand);
  });

  return router;
}
