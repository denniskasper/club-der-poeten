import type { Wiederherstellung } from '@cdp/regeln/schnittstelle';
import { and, eq } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { wiederherstellungen as tabelle } from '../db/schema.ts';
import type { Dienste } from '../dienste.ts';
import { aktuellerSchluessel, darfAusweisen, nacheinander } from '../zugang/schluessel.ts';
import { sitzung } from '../zugang/sitzung.ts';
import { Verschluesselt } from '../zugang/verschluesselt.ts';

// `strictObject`, damit nie der Code neben dem Verschlüsselten ankommt.
const Neu = z.strictObject({
  kennung: z.uuid(),
  inhalt: Verschluesselt(1000),
  ausweis: Verschluesselt(500),
  /** Was das Gerät für den bisherigen Stand hält. So verdrängt kein Gerät unbemerkt ein anderes. */
  ersetzt: z.uuid().nullable(),
});

/** Bewahrt je Mitglied den Schlüssel auf, verschlüsselt mit einem Code, den der Server nie sieht. */
export function wiederherstellung({ db, uhr, aenderungen }: Dienste) {
  const router = Router();

  router.get('/wiederherstellung', async (_req, res) => {
    const [zeile] = await db
      .select()
      .from(tabelle)
      .where(eq(tabelle.mitglied, sitzung(res).ich.id));
    if (!zeile) return void res.json(null);
    const { kennung, version, daten, ausweis, umschlag, umschlagVersion } = zeile;
    const aktueller = await aktuellerSchluessel(db);
    res.json({
      kennung,
      inhalt: { version, daten },
      ...(umschlag &&
        umschlagVersion === aktueller?.version && {
          umschlag: { version: aktueller.version, kennung: aktueller.kennung, daten: umschlag },
        }),
      ...(!ausweis && { veraltet: true }),
    } satisfies Wiederherstellung);
  });

  router.put('/wiederherstellung', async (req, res) => {
    const { kennung, inhalt, ausweis, ersetzt } = Neu.parse(req.body);
    const { id, ich } = sitzung(res);
    const mitglied = ich.id;
    const werte = {
      kennung,
      ...inhalt,
      seit: uhr.jetzt(),
      ausweis: ausweis.daten,
      ausweisVersion: ausweis.version,
      umschlag: null,
      umschlagVersion: null,
    };
    const gespeichert = await db.transaction(async (tx) => {
      await nacheinander(tx);
      // Sonst enthielte der neue Code von Anfang an nur einen alten Schlüssel.
      if (inhalt.version !== ausweis.version) return 'veraltet';
      if (!(await darfAusweisen(tx, id, ausweis.version))) return 'veraltet';
      return ersetzt
        ? tx
            .update(tabelle)
            .set(werte)
            .where(and(eq(tabelle.mitglied, mitglied), eq(tabelle.kennung, ersetzt)))
            .returning()
        : tx
            .insert(tabelle)
            .values({ mitglied, ...werte })
            .onConflictDoNothing()
            .returning();
    });
    if (gespeichert === 'veraltet')
      return void res.status(409).json({ fehler: 'Dieser Schlüssel gilt nicht' });
    if (!gespeichert.length)
      return void res.status(409).json({ fehler: 'Ein anderes Gerät war schneller' });
    aenderungen.melde('wiederherstellung');
    res.status(204).end();
  });

  return router;
}
