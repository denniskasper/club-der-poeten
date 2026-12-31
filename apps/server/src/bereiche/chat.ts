import {
  NACHRICHTEN_JE_SEITE,
  type GesendeteNachricht,
  type Ungelesen,
} from '@cdp/regeln/schnittstelle';
import { and, asc, count, desc, eq, gt, gte, lt, min, ne } from 'drizzle-orm';
import { Router, type Response } from 'express';
import { z } from 'zod';
import { mitglieder, nachrichten as tabelle, schluessel } from '../db/schema.ts';
import type { Dienste } from '../dienste.ts';
import { sitzung } from '../zugang/sitzung.ts';
import { Verschluesselt } from '../zugang/verschluesselt.ts';

// `strictObject`, damit nie Klartext neben dem Verschlüsselten ankommt.
const Neu = z.strictObject({ id: z.uuid(), inhalt: Verschluesselt(60_000) });

const Teil = z.strictObject({ vor: z.uuid().optional(), ab: z.uuid().optional() });
const Gelesen = z.strictObject({ bis: z.uuid() });

/** Mehr Nachrichten lädt die App nie auf einmal, damit der Chat schnell öffnet. */
const HOECHSTENS = 500;

const alsNachricht = (n: typeof tabelle.$inferSelect): GesendeteNachricht => ({
  id: n.id,
  von: n.von,
  zeit: n.zeit.toISOString(),
  inhalt: n.version && n.daten ? { version: n.version, daten: n.daten } : undefined,
  terminId: n.termin ?? undefined,
});

/** Speichert und verteilt Nachrichten, ohne sie lesen zu können. */
export function chat({ db, uhr, aenderungen }: Dienste) {
  const router = Router();

  const nummerVon = async (id: string) =>
    (await db.select({ nummer: tabelle.nummer }).from(tabelle).where(eq(tabelle.id, id)))[0]
      ?.nummer;
  const unbekannt = (res: Response) =>
    void res.status(404).json({ fehler: 'Diese Nachricht gibt es nicht' });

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
        ),
      );
    return zeile!;
  };

  /** Die neuesten vor einer Nummer, aufsteigend. */
  const neueste = async (anzahl: number, vor?: number) =>
    (
      await db
        .select()
        .from(tabelle)
        .where(vor === undefined ? undefined : lt(tabelle.nummer, vor))
        .orderBy(desc(tabelle.nummer))
        .limit(anzahl)
    ).reverse();
  /** Alle ab einer Nummer, oder nichts, wenn es zu viele sind. */
  const alleAb = async (nummer: number) => {
    const zeilen = await db
      .select()
      .from(tabelle)
      .where(gte(tabelle.nummer, nummer))
      .orderBy(asc(tabelle.nummer))
      .limit(HOECHSTENS + 1);
    return zeilen.length > HOECHSTENS ? undefined : zeilen;
  };

  router.get('/nachrichten', async (req, res) => {
    const teil = Teil.parse(req.query);
    const grenze = teil.vor ?? teil.ab;
    if (grenze) {
      const nummer = await nummerVon(grenze);
      if (nummer === undefined) return unbekannt(res);
      const zeilen = teil.vor ? await neueste(NACHRICHTEN_JE_SEITE, nummer) : await alleAb(nummer);
      if (zeilen) return void res.json(zeilen.map(alsNachricht));
    }
    let zeilen = await neueste(NACHRICHTEN_JE_SEITE);
    // Reicht das nicht bis zum Ungelesenen, kommt es mit, damit man dort anfangen kann zu lesen.
    const { ab } = await ungelesene(sitzung(res).ich.id);
    if (ab !== null && zeilen[0] && ab < zeilen[0].nummer) zeilen = (await alleAb(ab)) ?? zeilen;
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

  router.post('/nachrichten', async (req, res) => {
    const { id, inhalt } = Neu.parse(req.body);
    const von = sitzung(res).ich.id;
    if (!(await db.$count(schluessel, eq(schluessel.version, inhalt.version))))
      return void res.status(409).json({ fehler: 'Diesen Schlüssel gibt es nicht' });
    const [neu] = await db
      .insert(tabelle)
      .values({ id, von, zeit: uhr.jetzt(), ...inhalt })
      .onConflictDoNothing()
      .returning();
    if (neu) aenderungen.melde('chat');
    // Kam die Antwort beim ersten Mal nicht an, schickt das Gerät dieselbe Nachricht noch einmal.
    const [gespeichert] = neu ? [neu] : await db.select().from(tabelle).where(eq(tabelle.id, id));
    if (gespeichert?.von !== von)
      return void res.status(409).json({ fehler: 'Diese Nachricht gibt es schon' });
    res.status(201).json(alsNachricht(gespeichert));
  });

  return router;
}
