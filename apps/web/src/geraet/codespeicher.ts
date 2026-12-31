/** Ein Wiederherstellungscode, den das Mitglied noch nicht aufbewahrt hat. */
export interface GemerkterCode {
  /** Die Kennung, unter der ihn der Server führt. */
  kennung: string;
  code: string;
}

/**
 * Hebt neue Codes auf, bis das Mitglied sie aufbewahrt hat. Sonst wäre der Code nach einem Neuladen
 * weg, obwohl er schon gilt. Native Apps bekommen hier später ihre eigene Lösung.
 */
export interface Codespeicher {
  alle(mitglied: string): GemerkterCode[];
  merke(mitglied: string, code: GemerkterCode): void;
  vergiss(mitglied: string): void;
}

const fach = (mitglied: string) => `wiederherstellungscode/${mitglied}`;

export const codespeicher: Codespeicher = {
  alle: (mitglied) => JSON.parse(localStorage.getItem(fach(mitglied)) ?? '[]') as GemerkterCode[],
  // Die bisherigen bleiben: Kommt der neue beim Server nicht an, gilt noch der alte.
  merke: (mitglied, code) =>
    localStorage.setItem(
      fach(mitglied),
      JSON.stringify([code, ...codespeicher.alle(mitglied)].slice(0, 5)),
    ),
  vergiss: (mitglied) => localStorage.removeItem(fach(mitglied)),
};
