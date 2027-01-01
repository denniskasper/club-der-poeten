import type { Einladungsstand } from '@cdp/regeln/schnittstelle';
import { QueryClient } from '@tanstack/react-query';

/** Der Server hat abgelehnt. `inhalt` sagt, woran es liegt. */
export class Ablehnung extends Error {
  readonly status: number;
  readonly inhalt: { felder?: string[]; stand?: Einladungsstand };
  constructor(pfad: string, status: number, inhalt: Ablehnung['inhalt']) {
    super(`${pfad}: ${status}`);
    this.status = status;
    this.inhalt = inhalt;
  }
}

/** Fragt den Server und liest seine Antwort als JSON. Bei jedem Fehler wirft es. */
export async function frage<T>(pfad: string, init?: RequestInit): Promise<T> {
  const antwort = await fetch(`/api${pfad}`, init);
  if (!antwort.ok) {
    // Die Sitzung ist zu Ende. Dann zeigt die App wieder die Anmeldung.
    if (antwort.status === 401 && pfad !== '/ich')
      void abfragen.invalidateQueries({ queryKey: ['ich'] });
    throw new Ablehnung(pfad, antwort.status, await antwort.json().catch(() => ({})));
  }
  return (antwort.status === 204 ? undefined : await antwort.json()) as T;
}

/** Bei schlechtem Netz bleibt eine Anfrage sonst minutenlang hängen. */
export const zeitgrenze = () => AbortSignal.timeout(20_000);

let unterwegs = 0;
/** Ein Neuladen könnte jetzt verlieren, was gerade zum Server geht. */
export const sendetGerade = () => unterwegs > 0;

/**
 * Schickt dem Server etwas, sonst wie `frage`. Mit `keepalive` kommt es auch an, wenn die Seite
 * gleich danach schließt. Das erlaubt der Browser nur für höchstens 64 KB.
 */
export const sende = <T = void>(
  methode: 'POST' | 'PUT' | 'DELETE',
  pfad: string,
  inhalt?: unknown,
  optionen?: Pick<RequestInit, 'signal' | 'keepalive'>,
) => {
  unterwegs++;
  return frage<T>(pfad, {
    method: methode,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(inhalt),
    ...optionen,
  }).finally(() => unterwegs--);
};

/**
 * Der erste Teil jedes `queryKey` ist der Bereich, etwa `['termine', id]`. Meldet der Server dort
 * eine Änderung, lädt die App alles darunter neu. Bis dahin gilt Geladenes als aktuell.
 */
export const abfragen = new QueryClient({
  defaultOptions: { queries: { staleTime: Infinity } },
});
