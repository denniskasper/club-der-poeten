import { QueryClient } from '@tanstack/react-query';

/** Fragt den Server und liest seine Antwort als JSON. Bei jedem Fehler wirft es. */
export async function frage<T>(pfad: string, init?: RequestInit): Promise<T> {
  const antwort = await fetch(`/api${pfad}`, init);
  if (!antwort.ok) throw new Error(`${pfad}: ${antwort.status}`);
  return (await antwort.json()) as T;
}

/**
 * Der erste Teil jedes `queryKey` ist der Bereich, etwa `['termine', id]`. Meldet der Server dort
 * eine Änderung, lädt die App alles darunter neu. Bis dahin gilt Geladenes als aktuell.
 */
export const abfragen = new QueryClient({
  defaultOptions: { queries: { staleTime: Infinity } },
});
