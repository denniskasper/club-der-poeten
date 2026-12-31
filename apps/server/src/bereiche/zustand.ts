import type { Zustand } from '@cdp/regeln/schnittstelle';
import { Router } from 'express';
import { mitglieder } from '../db/schema.ts';
import type { Dienste } from '../dienste.ts';

/** Ohne Anmeldung lesbar, deshalb steht hier nichts über die Gruppe. */
export function zustand({ db, uhr }: Dienste, fassung: string) {
  return Router().get('/zustand', async (_req, res) => {
    try {
      await db.select({ id: mitglieder.id }).from(mitglieder).limit(1);
    } catch {
      res.status(503).json({ fehler: 'Datenbank nicht erreichbar' });
      return;
    }
    res.json({ zeit: uhr.jetzt().toISOString(), fassung } satisfies Zustand);
  });
}
