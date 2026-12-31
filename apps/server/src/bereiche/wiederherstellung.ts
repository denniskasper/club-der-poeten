import type { Wiederherstellung } from '@cdp/regeln/schnittstelle';
import { and, eq } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { schluessel, wiederherstellungen as tabelle } from '../db/schema.ts';
import type { Dienste } from '../dienste.ts';
import { sitzung } from '../zugang/sitzung.ts';
import { Verschluesselt } from '../zugang/verschluesselt.ts';

// `strictObject`, damit nie der Code neben dem Verschlüsselten ankommt.
const Neu = z.strictObject({
  kennung: z.uuid(),
  inhalt: Verschluesselt(1000),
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
    const antwort: Wiederherstellung | null = zeile
      ? { kennung: zeile.kennung, inhalt: { version: zeile.version, daten: zeile.daten } }
      : null;
    res.json(antwort);
  });

  router.put('/wiederherstellung', async (req, res) => {
    const { kennung, inhalt, ersetzt } = Neu.parse(req.body);
    const mitglied = sitzung(res).ich.id;
    if (!(await db.$count(schluessel, eq(schluessel.version, inhalt.version))))
      return void res.status(409).json({ fehler: 'Diesen Schlüssel gibt es nicht' });
    const werte = { kennung, ...inhalt, seit: uhr.jetzt() };
    const gespeichert = ersetzt
      ? await db
          .update(tabelle)
          .set(werte)
          .where(and(eq(tabelle.mitglied, mitglied), eq(tabelle.kennung, ersetzt)))
          .returning()
      : await db
          .insert(tabelle)
          .values({ mitglied, ...werte })
          .onConflictDoNothing()
          .returning();
    if (!gespeichert.length)
      return void res.status(409).json({ fehler: 'Ein anderes Gerät war schneller' });
    aenderungen.melde('wiederherstellung');
    res.status(204).end();
  });

  return router;
}
