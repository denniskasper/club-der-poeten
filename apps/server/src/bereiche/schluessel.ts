import type { Schluesselring } from '@cdp/regeln/schnittstelle';
import type { MitgliedId } from '@cdp/regeln/typen';
import { asc, desc, eq, isNotNull, isNull } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { mitglieder, schluessel as tabelle, sitzungen } from '../db/schema.ts';
import type { Dienste } from '../dienste.ts';
import {
  aktuellerSchluessel,
  darfAusweisen,
  empfaenger,
  nacheinander,
  ohneAusweis,
  wechsle,
} from '../zugang/schluessel.ts';
import { sitzung } from '../zugang/sitzung.ts';
import { Verschluesselt, Wechsel } from '../zugang/verschluesselt.ts';

// `strictObject` lehnt alles andere ab, auch einen versehentlich mitgeschickten Schlüssel.
const Erster = z.strictObject({ version: z.literal(1), kennung: z.uuid() });
const Neu = z.union([Erster, Wechsel]);

/**
 * Merkt sich, welcher Schlüssel gilt, und reicht einen neuen in Umschlägen weiter. Der erste entsteht
 * auf dem Gerät des ersten Mitglieds, jeder weitere auf einem, das bei einem Wechsel noch dabei ist.
 */
export function schluessel({ db, uhr, aenderungen }: Dienste) {
  const router = Router();

  router.get('/schluessel', async (_req, res) => {
    const aktueller = await aktuellerSchluessel(db);
    if (!aktueller) return void res.json(null);
    const { version, kennung, gesperrtAm } = aktueller;
    const [geraet] = await db
      .select()
      .from(sitzungen)
      .where(eq(sitzungen.id, sitzung(res).id));
    // In diesem Moment abgemeldet.
    if (!geraet) return void res.status(401).json({ fehler: 'Nicht angemeldet' });
    const vorherige = await db
      .select({ version: tabelle.version, daten: tabelle.vorheriger })
      .from(tabelle)
      .where(isNotNull(tabelle.vorheriger))
      .orderBy(desc(tabelle.version));
    res.json({
      version,
      kennung,
      gesperrt: !!gesperrtAm,
      vorherige: vorherige.map((v) => ({ version: v.version, daten: v.daten! })),
      geraet: {
        id: geraet.id,
        ausweis: geraet.ausweis ? { version: geraet.ausweisVersion!, daten: geraet.ausweis } : null,
        umschlag: geraet.umschlagVersion === version ? geraet.umschlag : null,
      },
    } satisfies Schluesselring);
  });

  router.get('/schluessel/empfaenger', async (_req, res) => void res.json(await empfaenger(db)));

  /** Welche anderen Mitglieder nach einem Wechsel einen QR-Code brauchen. */
  router.get('/schluessel/ohne-ausweis', async (_req, res) => {
    const ohne = (await aktuellerSchluessel(db)) ? await ohneAusweis(db) : [];
    res.json(ohne.filter((id) => id !== sitzung(res).ich.id) satisfies MitgliedId[]);
  });

  router.put('/schluessel/ausweis', async (req, res) => {
    const { version, daten } = Verschluesselt(500).parse(req.body);
    const { id } = sitzung(res);
    const passt = await db.transaction(async (tx) => {
      await nacheinander(tx);
      if (!(await darfAusweisen(tx, id, version))) return false;
      await tx
        .update(sitzungen)
        .set({ ausweis: daten, ausweisVersion: version, umschlag: null, umschlagVersion: null })
        .where(eq(sitzungen.id, id));
      return true;
    });
    if (!passt) return void res.status(409).json({ fehler: 'Dieser Schlüssel gilt nicht mehr' });
    // Wer gerade ein Gerät abmeldet, sieht so, dass dieses Mitglied keinen QR-Code mehr braucht.
    aenderungen.melde('geraete');
    res.status(204).end();
  });

  router.post('/schluessel', async (req, res) => {
    const neuer = Neu.parse(req.body);
    const { version, kennung } = neuer;
    const von = sitzung(res);
    if ('umschlaege' in neuer) {
      const gewechselt = await db.transaction(async (tx) => {
        await nacheinander(tx);
        return wechsle(tx, neuer, von, uhr.jetzt());
      });
      if (!gewechselt)
        return void res.status(409).json({ fehler: 'Inzwischen hat sich etwas geändert' });
      aenderungen.melde('schluessel');
      return void res.status(204).end();
    }
    const [erstes] = await db
      .select({ id: mitglieder.id })
      .from(mitglieder)
      .where(isNull(mitglieder.ausgeschiedenAm))
      .orderBy(asc(mitglieder.dabeiSeit), asc(mitglieder.id))
      .limit(1);
    if (erstes?.id !== von.ich.id)
      return void res.status(403).json({ fehler: 'Das darf nur das erste Mitglied' });
    const neu = await db
      .insert(tabelle)
      .values({ version, kennung, von: von.ich.id, seit: uhr.jetzt() })
      .onConflictDoNothing()
      .returning();
    if (neu.length) aenderungen.melde('schluessel');
    else if ((await aktuellerSchluessel(db))?.kennung !== kennung)
      return void res.status(409).json({ fehler: 'Ein anderes Gerät war schneller' });
    res.status(204).end();
  });

  return router;
}
