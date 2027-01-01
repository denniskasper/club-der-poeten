import {
  NACHRICHTEN_HOECHSTENS,
  NACHRICHTEN_JE_SEITE,
  type GesendeteNachricht,
  type GesendeteReaktion,
  type Ungelesen,
} from '@cdp/regeln/schnittstelle';
import { and, asc, count, desc, eq, gt, gte, lt, min, ne, sql } from 'drizzle-orm';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  ausgaben,
  mitglieder,
  nachrichten as tabelle,
  reaktionen,
  versteckte,
  zahlungen,
} from '../db/schema.ts';
import type { Dienste } from '../dienste.ts';
import { neueNachricht } from '../push/anlaesse.ts';
import { giltFuerNeues } from '../zugang/schluessel.ts';
import { sitzung } from '../zugang/sitzung.ts';
import { Verschluesselt } from '../zugang/verschluesselt.ts';

// `strictObject`, damit nie Klartext neben dem Verschlüsselten ankommt.
const Neu = z.strictObject({
  id: z.uuid(),
  inhalt: Verschluesselt(60_000),
  antwortAuf: z.uuid().optional(),
  /** Schon hochgeladen, siehe `dateien.ts`. */
  datei: z.uuid().optional(),
});

const Teil = z.strictObject({ vor: z.uuid().optional(), ab: z.uuid().optional() });
const Gelesen = z.strictObject({ bis: z.uuid() });

const Reaktion = z.strictObject({ inhalt: Verschluesselt(1000) });

/** Speichert und verteilt Nachrichten, ohne sie lesen zu können. */
export function chat({ db, uhr, aenderungen, push, dateien }: Dienste) {
  const router = Router();

  const istVersteckt = (ich: string) => sql<boolean>`EXISTS (
    SELECT FROM ${versteckte} v WHERE v.nachricht = ${tabelle}.id AND v.mitglied = ${ich})`;

  /** Nachrichten, wie `ich` sie sieht. */
  const fuer = (ich: string) =>
    db
      .select({
        id: tabelle.id,
        nummer: tabelle.nummer,
        von: tabelle.von,
        zeit: tabelle.zeit,
        antwortAuf: tabelle.antwortAuf,
        version: tabelle.version,
        daten: tabelle.daten,
        termin: tabelle.termin,
        ausgabe: tabelle.ausgabe,
        ausgabeGeloescht: sql<boolean>`EXISTS (
          SELECT FROM ${ausgaben} a WHERE a.id = ${tabelle}.ausgabe AND a.daten IS NULL)`,
        zahlung: tabelle.zahlung,
        zahlungGeloescht: sql<boolean>`EXISTS (
          SELECT FROM ${zahlungen} z WHERE z.id = ${tabelle}.zahlung AND z.geloescht)`,
        reaktionen: sql<GesendeteReaktion[]>`(
          SELECT coalesce(json_agg(json_build_object('von', r.von, 'inhalt',
            json_build_object('version', r.version, 'daten', r.daten))
            ORDER BY m.dabei_seit, m.id), '[]')
          FROM ${reaktionen} r JOIN ${mitglieder} m ON m.id = r.von WHERE r.nachricht = ${tabelle}.id)`,
        versteckt: istVersteckt(ich),
      })
      .from(tabelle);

  function alsNachricht(n: Awaited<ReturnType<typeof fuer>>[number]): GesendeteNachricht {
    const { id, von, version, daten } = n;
    const rest = { id, von, zeit: n.zeit.toISOString() };
    if (n.versteckt) return { ...rest, reaktionen: [], versteckt: true };
    return {
      ...rest,
      ...(version && daten && { inhalt: { version, daten } }),
      ...(n.termin && { terminId: n.termin }),
      ...(n.ausgabe && { ausgabeId: n.ausgabe }),
      ...(n.ausgabeGeloescht && { ausgabeGeloescht: true }),
      ...(n.zahlung && { zahlungId: n.zahlung }),
      ...(n.zahlungGeloescht && { zahlungGeloescht: true }),
      ...(n.antwortAuf && { antwortAuf: n.antwortAuf }),
      reaktionen: n.reaktionen,
    };
  }

  const unbekannt = (res: Response) =>
    void res.status(404).json({ fehler: 'Diese Nachricht gibt es nicht' });
  const schluesselGiltNicht = (res: Response) =>
    void res.status(409).json({ fehler: 'Dieser Schlüssel gilt nicht' });
  const idAus = (req: Request) => z.uuid().parse(req.params.id);

  const nummerVon = async (id: string) =>
    (await db.select({ nummer: tabelle.nummer }).from(tabelle).where(eq(tabelle.id, id)))[0]
      ?.nummer;
  /** Was andere seit dem Beitritt geschrieben haben und dieses Mitglied noch nicht gelesen hat. */
  const ungelesene = async (ich: string) => {
    const [zeile] = await db
      .select({ anzahl: count(), ab: min(tabelle.nummer) })
      .from(tabelle)
      .innerJoin(mitglieder, eq(mitglieder.id, ich))
      .where(
        and(
          gt(tabelle.nummer, mitglieder.gelesenBis),
          gte(tabelle.zeit, mitglieder.dabeiSeit),
          ne(tabelle.von, ich),
          // Was man für sich gelöscht hat, sieht man nicht mehr und kann es auch nicht lesen.
          sql`NOT ${istVersteckt(ich)}`,
        ),
      );
    return zeile!;
  };

  /** Die neuesten zwischen zwei Nummern, aufsteigend. */
  const neueste = async (ich: string, anzahl: number, vor?: number, ab?: number) =>
    (
      await fuer(ich)
        .where(
          and(
            vor === undefined ? undefined : lt(tabelle.nummer, vor),
            ab === undefined ? undefined : gte(tabelle.nummer, ab),
          ),
        )
        .orderBy(desc(tabelle.nummer))
        .limit(anzahl)
    ).reverse();
  /** Alle ab einer Nummer, oder nichts, wenn es zu viele sind. */
  const alleAb = async (ich: string, nummer: number) => {
    const zeilen = await fuer(ich)
      .where(gte(tabelle.nummer, nummer))
      .orderBy(asc(tabelle.nummer))
      .limit(NACHRICHTEN_HOECHSTENS + 1);
    return zeilen.length > NACHRICHTEN_HOECHSTENS ? undefined : zeilen;
  };

  router.get('/nachrichten', async (req, res) => {
    const teil = Teil.parse(req.query);
    const ich = sitzung(res).ich.id;
    const vor = teil.vor && (await nummerVon(teil.vor));
    const ab = teil.ab && (await nummerVon(teil.ab));
    if ((teil.vor && !vor) || (teil.ab && !ab)) return unbekannt(res);
    if (vor) {
      const anzahl = ab ? NACHRICHTEN_HOECHSTENS : NACHRICHTEN_JE_SEITE;
      const zeilen = await neueste(ich, anzahl, vor, ab || undefined);
      return void res.json(zeilen.map(alsNachricht));
    }
    let zeilen = ab ? await alleAb(ich, ab) : undefined;
    if (!zeilen) {
      zeilen = await neueste(ich, NACHRICHTEN_JE_SEITE);
      // Reicht das nicht bis zum Ungelesenen, kommt es mit, damit man dort anfangen kann zu lesen.
      const { ab: neu } = await ungelesene(ich);
      if (neu !== null && zeilen[0] && neu < zeilen[0].nummer)
        zeilen = (await alleAb(ich, neu)) ?? zeilen;
    }
    res.json(zeilen.map(alsNachricht));
  });

  router.get('/gelesen', async (_req, res) => {
    const { anzahl, ab } = await ungelesene(sitzung(res).ich.id);
    const [erste] =
      ab === null
        ? []
        : await db.select({ id: tabelle.id }).from(tabelle).where(eq(tabelle.nummer, ab));
    res.json({ anzahl, ab: erste?.id ?? null } satisfies Ungelesen);
  });

  router.put('/gelesen', async (req, res) => {
    const { bis } = Gelesen.parse(req.body);
    const { ich } = sitzung(res);
    const nummer = await nummerVon(bis);
    if (nummer === undefined) return unbekannt(res);
    // Nur vorwärts: Ein Gerät, das hinterherhinkt, macht nichts wieder ungelesen.
    const weiter = await db
      .update(mitglieder)
      .set({ gelesenBis: nummer })
      .where(and(eq(mitglieder.id, ich.id), lt(mitglieder.gelesenBis, nummer)))
      .returning({ id: mitglieder.id });
    if (weiter.length) aenderungen.meldeNur(ich.id, 'chat/gelesen');
    res.status(204).end();
  });

  router.get('/nachrichten/:id', async (req, res) => {
    const [eine] = await fuer(sitzung(res).ich.id).where(eq(tabelle.id, idAus(req)));
    if (!eine) return unbekannt(res);
    res.json(alsNachricht(eine));
  });

  router.post('/nachrichten', async (req, res) => {
    const { id, inhalt, antwortAuf, datei } = Neu.parse(req.body);
    const { ich } = sitzung(res);
    const von = ich.id;
    const stand = await db.transaction(async (tx) => {
      if (!(await giltFuerNeues(tx, inhalt.version))) return 'schluessel';
      if (antwortAuf && !(await tx.$count(tabelle, eq(tabelle.id, antwortAuf)))) return 'antwort';
      const { rowCount } = await tx
        .insert(tabelle)
        .values({ id, von, zeit: uhr.jetzt(), antwortAuf, ...inhalt })
        .onConflictDoNothing();
      if (!rowCount) return 'schon da';
      if (datei) {
        if (!(await dateien.benutze(tx, datei, von, inhalt.version))) {
          await tx.delete(tabelle).where(eq(tabelle.id, id));
          return 'ohne Datei';
        }
        await tx.update(tabelle).set({ datei }).where(eq(tabelle.id, id));
      }
      return 'neu';
    });
    if (stand === 'schluessel') return schluesselGiltNicht(res);
    if (stand === 'antwort')
      return void res.status(409).json({ fehler: 'Die Nachricht dazu gibt es nicht' });
    if (stand === 'ohne Datei')
      return void res.status(409).json({ fehler: 'Diese Datei gibt es nicht' });
    if (stand === 'neu') {
      aenderungen.melde('chat');
      push.sendeAnAlleAusser(von, neueNachricht(ich, id));
    }
    // Kam die Antwort beim ersten Mal nicht an, schickt das Gerät dieselbe Nachricht noch einmal.
    const [gespeichert] = await fuer(von).where(eq(tabelle.id, id));
    if (gespeichert?.von !== von)
      return void res.status(409).json({ fehler: 'Diese Nachricht gibt es schon' });
    res.status(201).json(alsNachricht(gespeichert));
  });

  // Alle Emojis eines Mitglieds stehen zusammen im Verschlüsselten. Der Server erfährt nur, dass es
  // auf diese Nachricht reagiert hat.
  router.put('/nachrichten/:id/reaktion', async (req, res) => {
    const nachricht = idAus(req);
    const { inhalt } = Reaktion.parse(req.body);
    const von = sitzung(res).ich.id;
    const stand = await db.transaction(async (tx) => {
      if (!(await giltFuerNeues(tx, inhalt.version))) return 'schluessel';
      // Gesperrt, damit nicht gleichzeitig jemand die Nachricht löscht.
      const [n] = await tx.select().from(tabelle).where(eq(tabelle.id, nachricht)).for('share');
      if (!n) return 'unbekannt';
      if (n.termin) return 'termin';
      if (n.ausgabe) return 'ausgabe';
      if (n.zahlung) return 'zahlung';
      if (!n.daten) return 'geloescht';
      await tx
        .insert(reaktionen)
        .values({ nachricht, von, ...inhalt })
        .onConflictDoUpdate({ target: [reaktionen.nachricht, reaktionen.von], set: inhalt });
      return 'gespeichert';
    });
    if (stand === 'schluessel') return schluesselGiltNicht(res);
    if (stand === 'unbekannt') return unbekannt(res);
    if (stand === 'termin')
      return void res.status(409).json({ fehler: 'Auf eine Terminkarte reagiert niemand' });
    if (stand === 'ausgabe')
      return void res.status(409).json({ fehler: 'Auf eine Ausgabe reagiert niemand' });
    if (stand === 'zahlung')
      return void res.status(409).json({ fehler: 'Auf eine Zahlung reagiert niemand' });
    if (stand === 'geloescht')
      return void res.status(409).json({ fehler: 'Diese Nachricht ist gelöscht' });
    aenderungen.melde('chat');
    res.status(204).end();
  });

  router.delete('/nachrichten/:id/reaktion', async (req, res) => {
    const eigene = and(
      eq(reaktionen.nachricht, idAus(req)),
      eq(reaktionen.von, sitzung(res).ich.id),
    );
    const { rowCount } = await db.delete(reaktionen).where(eigene);
    if (rowCount) aenderungen.melde('chat');
    res.status(204).end();
  });

  /** Für alle. Übrig bleibt nur, dass hier eine Nachricht war. */
  router.delete('/nachrichten/:id', async (req, res) => {
    const id = idAus(req);
    const [n] = await db.select().from(tabelle).where(eq(tabelle.id, id));
    if (!n) return unbekannt(res);
    if (n.von !== sitzung(res).ich.id)
      return void res.status(403).json({ fehler: 'Das ist nicht deine Nachricht' });
    // Die Karte gehört zum Termin. Den sagt man ab.
    if (n.termin)
      return void res.status(409).json({ fehler: 'Eine Terminkarte lässt sich nicht löschen' });
    if (n.ausgabe)
      return void res.status(409).json({ fehler: 'Lösche stattdessen die Ausgabe unter Geld' });
    if (n.zahlung)
      return void res.status(409).json({ fehler: 'Die Karte bleibt, auch wenn alles geklärt ist' });
    await db.transaction(async (tx) => {
      const leer = { version: null, daten: null, antwortAuf: null, datei: null };
      await tx.update(tabelle).set(leer).where(eq(tabelle.id, id));
      await tx.delete(reaktionen).where(eq(reaktionen.nachricht, id));
      if (n.datei) await dateien.loesche(tx, n.datei);
    });
    aenderungen.melde('chat');
    res.status(204).end();
  });

  router.put('/nachrichten/:id/versteckt', async (req, res) => {
    const nachricht = idAus(req);
    if (!(await db.$count(tabelle, eq(tabelle.id, nachricht)))) return unbekannt(res);
    await db
      .insert(versteckte)
      .values({ nachricht, mitglied: sitzung(res).ich.id })
      .onConflictDoNothing();
    aenderungen.melde('chat');
    res.status(204).end();
  });

  return router;
}
