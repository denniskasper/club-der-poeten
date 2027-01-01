import type { NeuesDatum } from './typen.ts';

/** Jede Viertelstunde von 08:00 bis 23:45, nachts trifft sich niemand. */
export const UHRZEITEN = Array.from({ length: 16 * 4 }, (_, i) => {
  const stunde = String(8 + Math.floor(i / 4)).padStart(2, '0');
  return `${stunde}:${String((i % 4) * 15).padStart(2, '0')}`;
});

/** `bis` ist leer, solange beim Ausflug erst der erste Tag gewählt ist. */
export interface Eingabe {
  id: number;
  von: string;
  bis: string;
  uhrzeit: string;
}

/**
 * ein: ein fester Tag. tage: mehrere Tage zur Wahl. zeitraum: ein fester mit erstem und letztem Tag.
 * zeitraeume: mehrere davon zur Wahl.
 */
export type Modus = 'ein' | 'tage' | 'zeitraum' | 'zeitraeume';

export const sortiert = (daten: Eingabe[]) =>
  [...daten].sort((a, b) => (a.von + a.uhrzeit).localeCompare(b.von + b.uhrzeit) || a.id - b.id);

/** Gibt die Daten zurück oder sagt, was noch fehlt. */
export function pruefeDaten(daten: Eingabe[], modus: Modus): NeuesDatum[] | string {
  if (!daten.length)
    return modus === 'ein' || modus === 'tage'
      ? 'Wähle ein Datum.'
      : 'Wähle im Kalender einen Zeitraum.';
  if (daten.some((d) => !d.bis)) return 'Wähle noch den letzten Tag des Zeitraums.';
  if (modus === 'ein' && !daten[0]!.uhrzeit) return 'Wähle eine Uhrzeit.';
  const schluessel = daten.map((d) => d.von + d.bis + d.uhrzeit);
  if (new Set(schluessel).size < daten.length)
    return 'Zwei Vorschläge sind gleich. Ändere die Uhrzeit oder entferne einen.';
  return sortiert(daten).map(({ von, bis, uhrzeit }) => ({
    von,
    bis,
    uhrzeit: uhrzeit || undefined,
  }));
}

/** Was sich durch das Antippen eines Tages ändert. */
export function tippeAn(daten: Eingabe[], tag: string, modus: Modus): Eingabe[] {
  // Ein neuer Tag beginnt mit der Uhrzeit des zuletzt hinzugefügten.
  const letzter = daten.reduce<Eingabe | undefined>(
    (a, b) => (a && a.id > b.id ? a : b),
    undefined,
  );
  const id = (letzter?.id ?? 0) + 1;
  const uhrzeit = letzter?.uhrzeit ?? '18:00';
  if (modus === 'ein') return [{ id, von: tag, bis: tag, uhrzeit }];
  if (modus === 'tage')
    return daten.some((d) => d.von === tag)
      ? daten.filter((d) => d.von !== tag)
      : [...daten, { id, von: tag, bis: tag, uhrzeit }];
  const angefangen = daten.find((d) => !d.bis);
  if (!angefangen)
    return [...(modus === 'zeitraum' ? [] : daten), { id, von: tag, bis: '', uhrzeit: '' }];
  const fertig = tag < angefangen.von ? { ...angefangen, von: tag } : { ...angefangen, bis: tag };
  return daten.map((d) => (d === angefangen ? fertig : d));
}
