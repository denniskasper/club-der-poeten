import type { Geraetecode, Geraetecodestand } from '@cdp/regeln/schnittstelle';
import { and, eq } from 'drizzle-orm';
import { Router, type Response } from 'express';
import { z } from 'zod';
import { geraetecodes } from '../db/schema.ts';
import type { Dienste } from '../dienste.ts';
import { neuerGeraetecode } from '../zugang/geraetecode.ts';
import { nacheinander, nochAngemeldet } from '../zugang/schluessel.ts';
import { sitzung } from '../zugang/sitzung.ts';

// `strictObject` lehnt alles andere ab, auch einen versehentlich mitgeschickten Schlüssel.
const Neu = z.strictObject({ version: z.int().min(1).max(999_999) });

/** Zeigt QR-Codes für eigene neue Geräte. Eingelöst werden sie in `anmeldung`. */
export function geraetecode({ db, uhr, aenderungen }: Dienste) {
  const router = Router();

  const eigener = (id: unknown, res: Response) =>
    and(eq(geraetecodes.id, z.uuid().parse(id)), eq(geraetecodes.sitzung, sitzung(res).id));

  router.post('/geraetecode', async (req, res) => {
    const { version } = Neu.parse(req.body);
    const von = sitzung(res);
    const neu = await db.transaction(async (tx) => {
      await nacheinander(tx);
      if (!(await nochAngemeldet(tx, von.id))) return 'abgemeldet';
      return neuerGeraetecode(tx, von, version, uhr.jetzt());
    });
    if (neu === 'abgemeldet') return void res.status(401).json({ fehler: 'Nicht angemeldet' });
    if (!neu) return void res.status(409).json({ fehler: 'Dieser Schlüssel gilt nicht mehr' });
    // Zeigt ein anderes eigenes Gerät noch den bisherigen, blendet es ihn aus.
    if (neu.ersetzt) aenderungen.meldeNur(von.ich.id, 'geraete');
    const { id, geheimnis } = neu;
    res.status(201).json({ id, geheimnis } satisfies Geraetecode);
  });

  router.get('/geraetecode/:id', async (req, res) => {
    const [code] = await db.select().from(geraetecodes).where(eigener(req.params.id, res));
    const angemeldet = code?.angemeldet ?? undefined;
    const gilt = !!code && !angemeldet && code.laeuftAb > uhr.jetzt();
    res.json({ gilt, angemeldet } satisfies Geraetecodestand);
  });

  /** Die Seite mit dem Code ist zu. */
  router.delete('/geraetecode/:id', async (req, res) => {
    await db.delete(geraetecodes).where(eigener(req.params.id, res));
    res.status(204).end();
  });

  return router;
}
