import type { Schluesselstand } from '@cdp/regeln/schnittstelle';
import { asc, desc } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { mitglieder, schluessel as tabelle } from '../db/schema.ts';
import type { Dienste } from '../dienste.ts';
import { sitzung } from '../zugang/sitzung.ts';

// `strictObject` lehnt alles andere ab, auch einen versehentlich mitgeschickten Schlüssel.
const Neu = z.strictObject({ version: z.literal(1), kennung: z.uuid() });

/** Merkt sich nur, welcher Schlüssel gilt. Er entsteht auf dem Gerät des ersten Mitglieds. */
export function schluessel({ db, uhr, aenderungen }: Dienste) {
  const router = Router();

  const aktueller = async (): Promise<Schluesselstand | null> => {
    const [zeile] = await db
      .select({ version: tabelle.version, kennung: tabelle.kennung })
      .from(tabelle)
      .orderBy(desc(tabelle.version))
      .limit(1);
    return zeile ?? null;
  };

  router.get('/schluessel', async (_req, res) => void res.json(await aktueller()));

  router.post('/schluessel', async (req, res) => {
    const { version, kennung } = Neu.parse(req.body);
    const { ich } = sitzung(res);
    const [erstes] = await db
      .select({ id: mitglieder.id })
      .from(mitglieder)
      .orderBy(asc(mitglieder.dabeiSeit), asc(mitglieder.id))
      .limit(1);
    if (erstes?.id !== ich.id)
      return void res.status(403).json({ fehler: 'Das darf nur das erste Mitglied' });
    const neu = await db
      .insert(tabelle)
      .values({ version, kennung, von: ich.id, seit: uhr.jetzt() })
      .onConflictDoNothing()
      .returning();
    if (neu.length) aenderungen.melde('schluessel');
    else if ((await aktueller())?.kennung !== kennung)
      return void res.status(409).json({ fehler: 'Ein anderes Gerät war schneller' });
    res.status(204).end();
  });

  return router;
}
