/** Ein Wiederherstellungscode, den das Mitglied noch nicht aufbewahrt hat. */
export interface GemerkterCode {
  /** Die Kennung, unter der ihn der Server führt. */
  kennung: string;
  code: string;
  /** Davor gab es einen anderen, der nicht mehr gilt. */
  ersetzt?: true;
}

/** Ein Code, der ersetzt werden soll, sobald eines der Geräte abgemeldet ist. */
export interface BekannterCode {
  kennung: string;
  /** Andere Geräte, die das Mitglied abmelden wollte. Vielleicht kennen sie den Code. */
  geraete: string[];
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
  /** Gilt der Code nicht mehr, ist er schon ersetzt. */
  bekannter(mitglied: string): BekannterCode | undefined;
  /** Vor dem Abmelden von `geraet` aufrufen. Sonst fehlt der Rat, wenn die Antwort verloren geht. */
  merkeBekannten(mitglied: string, kennung: string, geraet: string): void;
  /** Vergisst alles zu diesem Mitglied. */
  leere(mitglied: string): void;
}

const fach = (mitglied: string) => `wiederherstellungscode/${mitglied}`;

const fachBekannter = (mitglied: string) => `${fach(mitglied)}/bekannt`;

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
  bekannter: (mitglied) =>
    (JSON.parse(localStorage.getItem(fachBekannter(mitglied)) ?? 'null') as BekannterCode | null) ??
    undefined,
  merkeBekannten(mitglied, kennung, geraet) {
    const bisher = codespeicher.bekannter(mitglied);
    const geraete = bisher?.kennung === kennung ? bisher.geraete : [];
    const neu: BekannterCode = { kennung, geraete: [...new Set([...geraete, geraet])] };
    localStorage.setItem(fachBekannter(mitglied), JSON.stringify(neu));
  },
  leere(mitglied) {
    localStorage.removeItem(fach(mitglied));
    localStorage.removeItem(fachBekannter(mitglied));
  },
};
