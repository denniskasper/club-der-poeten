import { Router } from 'express';
import { z } from 'zod';
import type { Dienste } from '../dienste.ts';

const Eingabe = z.object({ zeit: z.iso.datetime({ offset: true }).nullable() });

/** Nur für Tests, siehe `TESTUHR`. */
export function testuhr({ uhr, aenderungen }: Dienste) {
  return Router().put('/test/uhr', (req, res) => {
    const { zeit } = Eingabe.parse(req.body);
    uhr.stelle(zeit === null ? null : new Date(zeit));
    // Von der Zeit kann alles abhängen.
    aenderungen.melde();
    res.status(204).end();
  });
}
