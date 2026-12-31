import { describe, expect, it } from 'vitest';
import { zuBalken } from './useAufnahme';

describe('Balken einer Sprachnachricht', () => {
  it('nimmt je Abschnitt den lautesten Wert, gemessen am lautesten insgesamt', () => {
    expect(zuBalken([0.1, 0.2, 0.4, 0.1], 2)).toEqual([50, 100]);
  });
  it('füllt auch bei sehr kurzen Aufnahmen alle Balken', () => {
    expect(zuBalken([0.2], 3)).toEqual([100, 100, 100]);
  });
  it('bleibt bei Stille flach', () => {
    expect(zuBalken([], 2)).toEqual([0, 0]);
    expect(zuBalken([0, 0], 2)).toEqual([0, 0]);
  });
});
