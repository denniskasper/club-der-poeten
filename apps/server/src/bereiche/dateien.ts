import { DATEI_HOECHSTENS } from '@cdp/regeln/schnittstelle';
import { eq } from 'drizzle-orm';
import { Router, raw } from 'express';
import { z } from 'zod';
import { dateien as tabelle, schluessel } from '../db/schema.ts';
import type { Dienste } from '../dienste.ts';
import { sitzung } from '../zugang/sitzung.ts';

const Kennung = z.object({ id: z.uuid().toLowerCase() });
const Angaben = z.strictObject({ version: z.coerce.number().int().min(1).max(999_999) });
/** IV und Prüfsumme brauchen 28 Bytes, dazu mindestens eines Inhalt. */
const Inhalt = z.instanceof(Buffer).refine((bytes) => bytes.length > 28);

/** Nimmt verschlüsselte Dateien an und gibt sie heraus, egal wozu sie gehören. */
export function dateien({ db, dateien: ablage }: Dienste) {
  const router = Router();

  router.put(
    '/dateien/:id',
    raw({ type: 'application/octet-stream', limit: DATEI_HOECHSTENS }),
    async (req, res) => {
      const { id } = Kennung.parse(req.params);
      const { version } = Angaben.parse(req.query);
      const bytes = Inhalt.parse(req.body);
      if (!(await db.$count(schluessel, eq(schluessel.version, version))))
        return void res.status(409).json({ fehler: 'Diesen Schlüssel gibt es nicht' });
      if (!(await ablage.speichere(id, sitzung(res).ich.id, version, bytes)))
        return void res.status(409).json({ fehler: 'Diese Datei gibt es schon' });
      res.status(204).end();
    },
  );

  router.get('/dateien/:id', async (req, res) => {
    const { id } = Kennung.parse(req.params);
    if (!(await db.$count(tabelle, eq(tabelle.id, id))))
      return void res.status(404).json({ fehler: 'Diese Datei gibt es nicht' });
    res.set({
      'content-type': 'application/octet-stream',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    });
    res.sendFile(id, { root: ablage.ordner, cacheControl: false });
  });

  return router;
}
