import { describe, expect, it } from 'vitest';
import { pruefeDaten, tippeAn, type Eingabe, type Modus } from './kalender.ts';

const tippe = (modus: Modus, ...tage: string[]) =>
  tage.reduce<Eingabe[]>((daten, tag) => tippeAn(daten, tag, modus), []);

describe('Tage antippen', () => {
  it('ersetzt beim festen Datum den bisherigen Tag', () => {
    expect(pruefeDaten(tippe('ein', '2027-06-12', '2027-06-14'), 'ein')).toEqual([
      { von: '2027-06-14', bis: '2027-06-14', uhrzeit: '18:00' },
    ]);
  });

  it('sammelt beim Abstimmen mehrere Tage und nimmt sie wieder weg', () => {
    const daten = tippe('tage', '2027-06-14', '2027-06-12', '2027-06-13', '2027-06-14');
    expect(daten.map((d) => d.von)).toEqual(['2027-06-12', '2027-06-13']);
  });

  it('übernimmt die Uhrzeit des zuletzt hinzugefügten Tages', () => {
    const erster = tippe('tage', '2027-06-12').map((d) => ({ ...d, uhrzeit: '20:15' }));
    expect(tippeAn(erster, '2027-06-13', 'tage')[1]?.uhrzeit).toBe('20:15');
  });

  it('macht beim Ausflug aus je zwei Tagen einen Zeitraum', () => {
    const daten = tippe('zeitraeume', '2027-06-11', '2027-06-13', '2027-06-20', '2027-06-20');
    expect(pruefeDaten(daten, 'zeitraeume')).toEqual([
      { von: '2027-06-11', bis: '2027-06-13', uhrzeit: undefined },
      { von: '2027-06-20', bis: '2027-06-20', uhrzeit: undefined },
    ]);
  });

  it('ersetzt beim festen Zeitraum den bisherigen', () => {
    const daten = tippe('zeitraum', '2027-06-11', '2027-06-13', '2027-06-20');
    expect(daten).toMatchObject([{ von: '2027-06-20', bis: '' }]);
    expect(pruefeDaten(daten, 'zeitraum')).toMatch(/letzten Tag/);
    expect(pruefeDaten(tippeAn(daten, '2027-06-22', 'zeitraum'), 'zeitraum')).toEqual([
      { von: '2027-06-20', bis: '2027-06-22', uhrzeit: undefined },
    ]);
  });

  it('verschiebt den ersten Tag, wenn ein früherer folgt', () => {
    const daten = tippe('zeitraeume', '2027-06-13', '2027-06-11');
    expect(daten).toMatchObject([{ von: '2027-06-11', bis: '' }]);
    expect(pruefeDaten(daten, 'zeitraeume')).toMatch(/letzten Tag/);
  });
});
