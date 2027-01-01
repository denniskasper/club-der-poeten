import type { Mitglied } from '@cdp/regeln/typen';
import { z } from 'zod';

export const Name = z.string().trim().min(1).max(40);
export const Email = z.string().trim().toLowerCase().max(254).pipe(z.email());

/** Was alle Mitglieder voneinander sehen. Die E-Mail-Adresse gehört nicht dazu. */
export const oeffentlich = ({
  id,
  name,
  ausgeschiedenAm,
}: {
  id: string;
  name: string;
  ausgeschiedenAm: Date | null;
}): Mitglied => ({
  id,
  name,
  kuerzel: [...name].slice(0, 2).join(''),
  ...(ausgeschiedenAm && { ausgeschieden: true }),
});
