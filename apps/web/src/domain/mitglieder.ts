import type { Mitglied } from '@cdp/regeln/typen';

/** Leer, bis die Mitglieder vom Server kommen. */
export const MITGLIEDER: Mitglied[] = [];

export const mitglied = (id: string): Mitglied =>
  MITGLIEDER.find((m) => m.id === id) ?? { id, name: id, kuerzel: id.slice(0, 2) };
