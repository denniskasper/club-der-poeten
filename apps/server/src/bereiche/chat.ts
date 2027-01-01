import type { GesendeteNachricht, GesendeteReaktion } from '@cdp/regeln/schnittstelle';
import { and, asc, eq, sql } from 'drizzle-orm';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  ausgaben,
  mitglieder,
  nachrichten as tabelle,
  reaktionen,
  schluessel,
  versteckte,
} from '../db/schema.ts';
import type { Dienste } from '../dienste.ts';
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

const Reaktion = z.strictObject({ inhalt: Verschluesselt(1000) });

/** Speichert und verteilt Nachrichten, ohne sie lesen zu können. */
export function chat({ db, uhr, aenderungen, dateien }: Dienste) {
  const router = Router();

  const kennt = async (version: number) =>
    !!(await db.$count(schluessel, eq(schluessel.version, version)));

  /** Nachrichten, wie `ich` sie sieht. */
  const fuer = (ich: string) =>
    db
      .select({
        id: tabelle.id,
        von: tabelle.von,
        zeit: tabelle.zeit,
        antwortAuf: tabelle.antwortAuf,
        version: tabelle.version,
        daten: tabelle.daten,
        termin: tabelle.termin,
        ausgabe: tabelle.ausgabe,
        ausgabeGeloescht: sql<boolean>`EXISTS (
          SELECT FROM ${ausgaben} a WHERE a.id = ${tabelle}.ausgabe AND a.daten IS NULL)`,
        reaktionen: sql<GesendeteReaktion[]>`(
          SELECT coalesce(json_agg(json_build_object('von', r.von, 'inhalt',
            json_build_object('version', r.version, 'daten', r.daten))
            ORDER BY m.dabei_seit, m.id), '[]')
          FROM ${reaktionen} r JOIN ${mitglieder} m ON m.id = r.von WHERE r.nachricht = ${tabelle}.id)`,
        versteckt: sql<boolean>`EXISTS (
          SELECT FROM ${versteckte} v WHERE v.nachricht = ${tabelle}.id AND v.mitglied = ${ich})`,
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
      ...(n.antwortAuf && { antwortAuf: n.antwortAuf }),
      reaktionen: n.reaktionen,
    };
  }

  const unbekannt = (res: Response) =>
    void res.status(404).json({ fehler: 'Diese Nachricht gibt es nicht' });
  const idAus = (req: Request) => z.uuid().parse(req.params.id);

  router.get('/nachrichten', async (_req, res) => {
    const alle = await fuer(sitzung(res).ich.id).orderBy(asc(tabelle.nummer));
    res.json(alle.map(alsNachricht));
  });

  router.get('/nachrichten/:id', async (req, res) => {
    const [eine] = await fuer(sitzung(res).ich.id).where(eq(tabelle.id, idAus(req)));
    if (!eine) return unbekannt(res);
    res.json(alsNachricht(eine));
  });

  router.post('/nachrichten', async (req, res) => {
    const { id, inhalt, antwortAuf, datei } = Neu.parse(req.body);
    const von = sitzung(res).ich.id;
    if (!(await kennt(inhalt.version)))
      return void res.status(409).json({ fehler: 'Diesen Schlüssel gibt es nicht' });
    if (antwortAuf && !(await db.$count(tabelle, eq(tabelle.id, antwortAuf))))
      return void res.status(409).json({ fehler: 'Die Nachricht dazu gibt es nicht' });
    const stand = await db.transaction(async (tx) => {
      const { rowCount } = await tx
        .insert(tabelle)
        .values({ id, von, zeit: uhr.jetzt(), antwortAuf, ...inhalt })
        .onConflictDoNothing();
      if (!rowCount) return 'schon da';
      if (datei) {
        if (!(await dateien.benutze(tx, datei, von))) {
          await tx.delete(tabelle).where(eq(tabelle.id, id));
          return 'ohne Datei';
        }
        await tx.update(tabelle).set({ datei }).where(eq(tabelle.id, id));
      }
      return 'neu';
    });
    if (stand === 'ohne Datei')
      return void res.status(409).json({ fehler: 'Diese Datei gibt es nicht' });
    if (stand === 'neu') aenderungen.melde('chat');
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
    if (!(await kennt(inhalt.version)))
      return void res.status(409).json({ fehler: 'Diesen Schlüssel gibt es nicht' });
    const stand = await db.transaction(async (tx) => {
      // Gesperrt, damit nicht gleichzeitig jemand die Nachricht löscht.
      const [n] = await tx.select().from(tabelle).where(eq(tabelle.id, nachricht)).for('share');
      if (!n) return 'unbekannt';
      if (n.termin) return 'termin';
      if (n.ausgabe) return 'ausgabe';
      if (!n.daten) return 'geloescht';
      await tx
        .insert(reaktionen)
        .values({ nachricht, von, ...inhalt })
        .onConflictDoUpdate({ target: [reaktionen.nachricht, reaktionen.von], set: inhalt });
      return 'gespeichert';
    });
    if (stand === 'unbekannt') return unbekannt(res);
    if (stand === 'termin')
      return void res.status(409).json({ fehler: 'Auf eine Terminkarte reagiert niemand' });
    if (stand === 'ausgabe')
      return void res.status(409).json({ fehler: 'Auf eine Ausgabe reagiert niemand' });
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
