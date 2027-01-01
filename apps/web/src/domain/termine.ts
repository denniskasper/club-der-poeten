import type { NeuesTreffen } from '@cdp/regeln/schnittstelle';
import type { Antwort, Termin } from '@cdp/regeln/typen';
import { useQuery } from '@tanstack/react-query';
import { abfragen, frage, sende } from '@/server/anfrage';

/** Alle Termine der Gruppe, auch vergangene und abgesagte. */
export const useTermine = () =>
  useQuery({ queryKey: ['termine'], queryFn: () => frage<Termin[]>('/termine') });

// Auch ohne offene Verbindung stimmt danach, was auf dem Bildschirm steht.
const ladeNeu = () => abfragen.invalidateQueries({ queryKey: ['termine'] });

/** Danach steht das Treffen auf Start und seine Terminkarte im Chat. */
export async function legeAn(treffen: NeuesTreffen) {
  await sende('POST', '/termine', treffen);
  // Nicht darauf warten: Die Terminseite öffnet sich gleich danach und lädt es selbst.
  void ladeNeu();
  void abfragen.invalidateQueries({ queryKey: ['chat'] });
}

export async function antworte(id: string, antwort: Antwort) {
  await sende('PUT', `/termine/${id}/antwort`, { antwort });
  await ladeNeu();
}

export async function sageAb(id: string) {
  await sende('POST', `/termine/${id}/absage`);
  await ladeNeu();
}
