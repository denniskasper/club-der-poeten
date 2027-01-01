import type { Zahlung } from './typen.ts';
import { describe, expect, it } from 'vitest';
import { anteile, liesBetrag, schulden, zuKlaeren } from './geld.ts';
import type { Ausgabe } from './typen.ts';

const ausgabe = (bezahltVon: string, betrag: number, fuer: string[]): Ausgabe => ({
  id: `${bezahltVon}${betrag}`,
  titel: 'Test',
  betrag,
  bezahltVon,
  fuer,
  eingetragenVon: bezahltVon,
  zeit: '2027-01-01T12:00',
});

describe('Anteile', () => {
  it('ergeben zusammen immer den ganzen Betrag', () => {
    expect(anteile(ausgabe('b', 1000, ['a', 'b', 'c']))).toEqual([
      { id: 'b', betrag: 334 },
      { id: 'a', betrag: 333 },
      { id: 'c', betrag: 333 },
    ]);
  });
});

describe('Schulden', () => {
  it('betreffen nur die ausgewählten Leute', () => {
    expect(schulden([ausgabe('a', 900, ['a', 'b', 'c'])], [])).toEqual([
      { von: 'b', an: 'a', betrag: 300 },
      { von: 'c', an: 'a', betrag: 300 },
    ]);
  });

  it('gelten auch, wenn jemand nur für andere bezahlt', () => {
    expect(schulden([ausgabe('a', 500, ['b'])], [])).toEqual([{ von: 'b', an: 'a', betrag: 500 }]);
  });

  it('werden zwischen zwei Leuten verrechnet', () => {
    expect(schulden([ausgabe('m', 2000, ['i']), ausgabe('i', 5000, ['m'])], [])).toEqual([
      { von: 'm', an: 'i', betrag: 3000 },
    ]);
  });

  it('werden nicht über Dritte verrechnet', () => {
    expect(schulden([ausgabe('b', 100, ['a']), ausgabe('c', 100, ['b'])], [])).toHaveLength(2);
  });

  it('verschwinden erst, wenn die Zahlung bestätigt ist', () => {
    const zahlung = {
      id: 'z',
      art: 'bar' as const,
      von: 'b',
      an: 'a',
      betrag: 500,
      eingetragenVon: 'a',
      zeit: '2027-01-02T12:00',
    };
    const ausgaben = [ausgabe('a', 500, ['b'])];
    expect(schulden(ausgaben, [zahlung])).toEqual([]);
    // Unbestätigt oder abgelehnt bleibt die Schuld bestehen.
    expect(schulden(ausgaben, [{ ...zahlung, status: 'offen' }])).toHaveLength(1);
    expect(schulden(ausgaben, [{ ...zahlung, status: 'ungeklaert' }])).toHaveLength(1);
    expect(schulden(ausgaben, [{ ...zahlung, status: 'teilbetrag', angekommen: 1 }])).toHaveLength(
      1,
    );
  });
});

describe('Betrag lesen', () => {
  it('versteht übliche Schreibweisen', () => {
    expect(['12', '12,5', '12.50', '1.234,50', '1.234', '20 €'].map(liesBetrag)).toEqual([
      1200, 1250, 1250, 123450, 123400, 2000,
    ]);
  });
  it('lehnt alles andere ab', () => {
    expect(['', '0', 'zehn', '-5', '1,234'].map(liesBetrag)).toEqual(Array(5).fill(undefined));
  });
});

describe('Wer bei einer Zahlung noch etwas tun muss', () => {
  const jetzt = '2026-01-10T12:00';
  const leute = (weg?: string) =>
    ['a', 'b', 'c'].map((id) => ({
      id,
      name: id,
      kuerzel: id,
      ...(id === weg && { ausgeschieden: true as const }),
    }));
  const wer = (teil: Partial<Zahlung>, weg?: string) =>
    ['a', 'b', 'c'].filter(
      (ich) =>
        zuKlaeren(
          [
            {
              id: 'z',
              art: 'bar',
              von: 'a',
              an: 'b',
              betrag: 100,
              eingetragenVon: 'a',
              zeit: jetzt,
              ...teil,
            },
          ],
          ich,
          jetzt,
          leute(weg),
        ).length,
    );
  it('fragt erst den Empfänger, nach der Bestätigung niemanden', () => {
    expect(wer({ status: 'offen' })).toEqual(['b']);
    expect(wer({})).toEqual([]);
  });
  it('lässt den Empfänger bis zur nächsten Nachfrage in Ruhe', () => {
    expect(wer({ status: 'offen', wiederAb: '2026-01-11T12:00' })).toEqual([]);
    expect(wer({ status: 'offen', wiederAb: '2026-01-10T11:00' })).toEqual(['b']);
  });
  it('zeigt Ungeklärtes beiden, einen Teilbetrag dem Zahler', () => {
    expect(wer({ status: 'ungeklaert' })).toEqual(['a', 'b']);
    expect(wer({ status: 'teilbetrag', angekommen: 50 })).toEqual(['a']);
  });
  it('zeigt Unbestätigtes dem, der übrig ist, wenn die andere Person gegangen ist', () => {
    for (const status of ['offen', 'ungeklaert', 'teilbetrag'] as const) {
      expect(wer({ status, angekommen: 50 }, 'b')).toContain('a');
      expect(wer({ status, angekommen: 50 }, 'a')).toContain('b');
    }
    expect(wer({ status: 'offen', wiederAb: '2026-01-11T12:00' }, 'a')).toEqual(['b']);
    expect(wer({}, 'b')).toEqual([]);
  });
});
