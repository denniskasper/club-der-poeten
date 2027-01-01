import type { Einladung, NeueEinladung } from '@cdp/regeln/schnittstelle';
import { and, asc, eq } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { einladungen as tabelle } from '../db/schema.ts';
import type { Dienste } from '../dienste.ts';
import { GILT_MS, istOffen } from '../zugang/einladung.ts';
import { hash, neuesGeheimnis } from '../zugang/geheimnis.ts';
import { nochAngemeldet } from '../zugang/schluessel.ts';
import { sitzung } from '../zugang/sitzung.ts';

const alsEinladung = ({ id, von, laeuftAb }: typeof tabelle.$inferSelect): Einladung => ({
  id,
  von,
  laeuftAb: laeuftAb.toISOString(),
});

/** Alle Mitglieder sehen alle offenen Einladungen und dürfen jede zurückziehen. */
export function einladungen({ db, uhr, aenderungen }: Dienste) {
  const router = Router();

  router.get('/einladungen', async (_req, res) => {
    const offen = await db
      .select()
      .from(tabelle)
      .where(istOffen(uhr.jetzt()))
      .orderBy(asc(tabelle.laeuftAb));
    res.json(offen.map(alsEinladung));
  });

  router.post('/einladungen', async (_req, res) => {
    const token = neuesGeheimnis();
    const { id, ich } = sitzung(res);
    const laeuftAb = new Date(uhr.jetzt().getTime() + GILT_MS);
    // Wird das Gerät in diesem Moment abgemeldet, bliebe sein Einladungslink sonst gültig.
    const neu = await db.transaction(async (tx) => {
      if (!(await nochAngemeldet(tx, id))) return;
      const werte = { hash: hash(token), von: ich.id, laeuftAb };
      return (await tx.insert(tabelle).values(werte).returning())[0];
    });
    if (!neu) return void res.status(401).json({ fehler: 'Nicht angemeldet' });
    aenderungen.melde('einladungen');
    res.status(201).json({ ...alsEinladung(neu), token } satisfies NeueEinladung);
  });

  router.delete('/einladungen/:id', async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    const jetzt = uhr.jetzt();
    const zurueckgezogen = await db
      .update(tabelle)
      .set({ zurueckgezogenAm: jetzt })
      .where(and(eq(tabelle.id, id), istOffen(jetzt)))
      .returning();
    if (!zurueckgezogen.length)
      return void res.status(409).json({ fehler: 'Diese Einladung gilt nicht mehr' });
    aenderungen.melde('einladungen');
    res.status(204).end();
  });

  return router;
}
