/** Alles Zeitabhängige im Server fragt diese Uhr, nie `new Date()`. Tests können sie stellen. */
export function neueUhr() {
  let versatz = 0;
  return {
    jetzt: () => new Date(Date.now() + versatz),
    /** Ab dem gestellten Zeitpunkt läuft sie normal weiter. Ohne Angabe gilt wieder die echte Zeit. */
    stelle(auf: Date | null) {
      versatz = auf ? auf.getTime() - Date.now() : 0;
    },
  };
}

export type Uhr = ReturnType<typeof neueUhr>;
