/** Die Reihenfolge zählt: Fast jeder Browser gibt sich auch als Chrome oder Safari aus. */
const BROWSER: [RegExp, string][] = [
  [/SamsungBrowser/, 'Samsung Internet'],
  [/Edg(e|A|iOS)?\//, 'Edge'],
  [/OPR\/|OPT\//, 'Opera'],
  [/Firefox|FxiOS/, 'Firefox'],
  [/Chrome|CriOS/, 'Chrome'],
  [/Version\/.*Safari/, 'Safari'],
];
const SYSTEM: [RegExp, string][] = [
  [/iPhone/, 'iPhone'],
  [/iPad/, 'iPad'],
  [/Android/, 'Android'],
  [/Windows/, 'Windows'],
  [/CrOS/, 'Chromebook'],
  [/Macintosh/, 'Mac'],
  [/Linux/, 'Linux'],
];

/** Woran ein Mitglied sein Gerät wiedererkennt, etwa „Safari auf iPhone“. */
export function geraetename(kennung = ''): string {
  const finde = (liste: [RegExp, string][]) => liste.find(([muster]) => muster.test(kennung))?.[1];
  const [browser, system] = [finde(BROWSER), finde(SYSTEM)];
  return browser && system ? `${browser} auf ${system}` : (system ?? browser ?? UNBEKANNT);
}

export const UNBEKANNT = 'Unbekanntes Gerät';
