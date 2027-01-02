/** Ein Wiederherstellungscode, den das Mitglied noch nicht aufbewahrt hat. */
export interface GemerkterCode {
  /** Die Kennung, unter der ihn der Server führt. */
  kennung: string;
  code: string;
  /** Davor gab es einen anderen, der nicht mehr gilt. */
  ersetzt?: true;
}

/**
 * Hebt neue Codes auf, bis das Mitglied sie aufbewahrt hat. Sonst wäre der Code nach einem Neuladen
 * weg, obwohl er schon gilt. Native Apps bekommen hier später ihre eigene Lösung.
 */
export interface Codespeicher {
  alle(mitglied: string): GemerkterCode[];
  merke(mitglied: string, code: GemerkterCode): void;
  /** Vergisst den Code mit dieser Kennung und alle älteren. Neuere hat das Mitglied noch nicht gesehen. */
  vergiss(mitglied: string, kennung: string): void;
  /**
   * Die Kennung des Codes, den das Mitglied ersetzen soll, weil ihn vielleicht jemand Fremdes hat.
   * Gilt er nicht mehr, ist es geschehen.
   */
  zuErsetzen(mitglied: string): string | undefined;
  merkeZuErsetzen(mitglied: string, kennung: string): void;
  /** Vergisst alles zu diesem Mitglied. */
  leere(mitglied: string): void;
}

const fach = (mitglied: string) => `wiederherstellungscode/${mitglied}`;

const fachZuErsetzen = (mitglied: string) => `${fach(mitglied)}/zu-ersetzen`;

/** Der neueste steht vorn. */
const schreibe = (mitglied: string, codes: GemerkterCode[]) =>
  codes.length
    ? localStorage.setItem(fach(mitglied), JSON.stringify(codes))
    : localStorage.removeItem(fach(mitglied));

export const codespeicher: Codespeicher = {
  alle: (mitglied) => JSON.parse(localStorage.getItem(fach(mitglied)) ?? '[]') as GemerkterCode[],
  // Die bisherigen bleiben: Kommt der neue beim Server nicht an, gilt noch der alte.
  merke: (mitglied, code) => schreibe(mitglied, [code, ...codespeicher.alle(mitglied)].slice(0, 5)),
  vergiss(mitglied, kennung) {
    const alle = codespeicher.alle(mitglied);
    const stelle = alle.findIndex((c) => c.kennung === kennung);
    if (stelle >= 0) schreibe(mitglied, alle.slice(0, stelle));
  },
  zuErsetzen: (mitglied) => localStorage.getItem(fachZuErsetzen(mitglied)) ?? undefined,
  merkeZuErsetzen: (mitglied, kennung) => localStorage.setItem(fachZuErsetzen(mitglied), kennung),
  leere(mitglied) {
    localStorage.removeItem(fach(mitglied));
    localStorage.removeItem(fachZuErsetzen(mitglied));
  },
};
