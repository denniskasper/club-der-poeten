/**
 * Beschreibt einen Fehler fürs Protokoll: Art, Code und Stelle, nie die Meldung. Die wiederholt oft,
 * was jemand eingegeben hat oder was in der Datenbank steht.
 */
export function beschreibe(fehler: unknown): string {
  if (!(fehler instanceof Error)) return 'Unbekannter Fehler';
  // Drizzle verpackt den Fehler der Datenbank. Der innerste sagt, was los war.
  if (fehler.cause instanceof Error) return beschreibe(fehler.cause);
  const { code, table, constraint } = fehler as Error & Record<string, unknown>;
  const stack = fehler.stack ?? '';
  const nachMeldung = stack.indexOf(fehler.message) + fehler.message.length;
  const stellen = stack
    .slice(nachMeldung)
    .split('\n')
    .filter((zeile) => /^\s+at .*(:\d+:\d+|<anonymous>)\)?$/.test(zeile));
  const art = [fehler.name, code, table, constraint].filter(Boolean).join(' ');
  return [art, ...stellen].join('\n');
}
