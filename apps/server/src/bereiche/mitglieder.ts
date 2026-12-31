import type { Mitglied } from '@cdp/regeln/typen';
import { asc } from 'drizzle-orm';
import { Router } from 'express';
import { mitglieder as tabelle } from '../db/schema.ts';
import type { Dienste } from '../dienste.ts';
import { oeffentlich } from '../zugang/mitglied.ts';

export const mitglieder = ({ db }: Dienste) =>
  Router().get('/mitglieder', async (_req, res) => {
    // Die Reihenfolge bestimmt die Farben und bleibt deshalb gleich, wenn jemand dazukommt.
    const alle = await db.select().from(tabelle).orderBy(asc(tabelle.dabeiSeit), asc(tabelle.id));
    res.json(alle.map(oeffentlich) satisfies Mitglied[]);
  });
