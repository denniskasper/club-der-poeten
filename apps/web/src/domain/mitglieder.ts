import type { Mitglied } from '@cdp/regeln/typen';
import { useQuery } from '@tanstack/react-query';
import { frage } from '@/server/anfrage';

/** Alle Mitglieder, in der Reihenfolge ihres Beitritts. Der Einlass lädt sie vor jeder Seite. */
export let MITGLIEDER: Mitglied[] = [];

/** Zeichnet neu, wenn jemand dazukommt. Danach ist auch `MITGLIEDER` aktuell. */
export const useMitglieder = () =>
  useQuery({
    queryKey: ['mitglieder'],
    queryFn: async () => (MITGLIEDER = await frage<Mitglied[]>('/mitglieder')),
  });

export const mitglied = (id: string): Mitglied =>
  MITGLIEDER.find((m) => m.id === id) ?? { id, name: id, kuerzel: id.slice(0, 2) };
