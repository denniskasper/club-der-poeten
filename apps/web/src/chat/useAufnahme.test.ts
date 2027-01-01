import { describe, expect, it } from 'vitest';
import { waehleFormat, zuBalken } from './useAufnahme';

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

describe('Format einer Sprachnachricht', () => {
  it('ist MP4 mit AAC, wo der Browser es aufnehmen kann, denn das spielt jedes Handy ab', () => {
    expect(waehleFormat(() => true)).toBe('audio/mp4;codecs=mp4a.40.2');
  });
  it('ist sonst Opus in WebM statt einem MP4 mit unbekanntem Inhalt', () => {
    const ohneAac = (f: string) => !f.includes('mp4a');
    expect(waehleFormat(ohneAac)).toBe('audio/webm;codecs=opus');
  });
  it('ist MP4 ohne nähere Angabe, wenn der Browser nichts anderes nennt', () => {
    expect(waehleFormat((f) => f === 'audio/mp4')).toBe('audio/mp4');
  });
});
