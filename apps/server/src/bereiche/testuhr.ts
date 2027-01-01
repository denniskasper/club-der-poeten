import { Router } from 'express';
import { z } from 'zod';
import type { Dienste } from '../dienste.ts';
import type { Erinnerungen } from '../erinnerungen.ts';

const Eingabe = z.object({ zeit: z.iso.datetime({ offset: true }).nullable() });

/** Nur für Tests, siehe `TESTUHR`. */
export function testuhr({ uhr, aenderungen }: Dienste, erinnerungen: Erinnerungen) {
  return Router().put('/test/uhr', async (req, res) => {
    const { zeit } = Eingabe.parse(req.body);
    uhr.stelle(zeit === null ? null : new Date(zeit));
    await erinnerungen.pruefe();
    // Von der Zeit kann alles abhängen.
    aenderungen.melde();
    res.status(204).end();
  });
}
