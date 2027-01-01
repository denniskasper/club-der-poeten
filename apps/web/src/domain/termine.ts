import type { GeaenderterTermin, NeueAbstimmung, NeuesTreffen } from '@cdp/regeln/schnittstelle';
import type { Antwort, NeuesDatum, Stimme, Termin } from '@cdp/regeln/typen';
import { useQuery } from '@tanstack/react-query';
import { abfragen, frage, sende } from '@/server/anfrage';

/** Alle Termine der Gruppe, auch vergangene und abgesagte. */
export const useTermine = () =>
  useQuery({ queryKey: ['termine'], queryFn: () => frage<Termin[]>('/termine') });

// Auch ohne offene Verbindung stimmt danach, was auf dem Bildschirm steht.
const ladeNeu = () => abfragen.invalidateQueries({ queryKey: ['termine'] });

/** Danach steht der Termin auf Start und seine Terminkarte im Chat. */
export async function legeAn(neu: NeuesTreffen | NeueAbstimmung) {
  await sende('POST', '/termine', neu);
  // Nicht darauf warten: Die Terminseite öffnet sich gleich danach und lädt es selbst.
  void ladeNeu();
  void abfragen.invalidateQueries({ queryKey: ['chat'] });
}

// Lehnt der Server ab, war jemand anders schneller. Auch dann zeigt die App gleich den neuen Stand.

/** Die Antwort gilt für das Datum, das gerade auf dem Bildschirm steht. */
export const antworte = (id: string, antwort: Antwort, zeitraum?: string) =>
  sende('PUT', `/termine/${id}/antwort`, { antwort, zeitraum }).finally(ladeNeu);

export const aendere = (id: string, neu: GeaenderterTermin) =>
  sende('PUT', `/termine/${id}`, neu).finally(ladeNeu);

export const oeffne = (id: string) => sende('POST', `/termine/${id}/oeffnung`).finally(ladeNeu);

export const stimmeAb = (id: string, zeitraum: string, stimme: Stimme) =>
  sende('PUT', `/termine/${id}/zeitraeume/${zeitraum}/stimme`, { stimme }).finally(ladeNeu);

export const schlageVor = (id: string, zeitraeume: NeuesDatum[]) =>
  sende('POST', `/termine/${id}/zeitraeume`, { zeitraeume }).finally(ladeNeu);

export const legeFest = (id: string, zeitraum: string) =>
  sende('POST', `/termine/${id}/festlegung`, { zeitraum }).finally(ladeNeu);

export async function sageAb(id: string) {
  await sende('POST', `/termine/${id}/absage`);
  await ladeNeu();
}
