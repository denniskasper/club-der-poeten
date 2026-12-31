import { describe, expect, it } from 'vitest';
import { istKartenlink, nameAusLink, suchlink } from './ort.ts';

describe('Kartenlink', () => {
  it('sucht ohne eigenen Link nach dem Namen', () => {
    expect(suchlink('Merles Küche & Bar')).toBe(
      'https://www.google.com/maps/search/?api=1&query=Merles%20K%C3%BCche%20%26%20Bar',
    );
  });

  it('muss ein einzelner https-Link sein', () => {
    expect(istKartenlink('https://maps.app.goo.gl/abc123?g_st=ic')).toBe(true);
    for (const falsch of [
      'http://example.com',
      'maps.app.goo.gl/abc',
      'javascript:alert(1)//https://',
      'https://',
      'Zoo https://example.com',
      'https://example.com Zoo',
    ])
      expect(istKartenlink(falsch), falsch).toBe(false);
  });

  it('nennt den Ort, wenn der Name im Link steht', () => {
    expect(nameAusLink('https://www.google.com/maps/place/Zoo+Berlin/@52.5,13.3,17z')).toBe(
      'Zoo Berlin',
    );
    expect(nameAusLink('https://www.google.de/maps/place/M%C3%BCggelsee')).toBe('Müggelsee');
    expect(nameAusLink('https://maps.google.com/?q=Harz')).toBe('Harz');
  });

  it('bleibt ohne Namen bei Koordinaten, Kurzlinks und anderen Seiten', () => {
    for (const link of [
      'https://www.google.com/maps/place/52.5,13.3',
      'https://www.google.com/maps/@52.5,13.3,17z',
      'https://maps.app.goo.gl/abc123',
      'https://example.com/maps/place/Zoo',
      'https://www.google.com/maps/place/%E0%A4%A',
    ])
      expect(nameAusLink(link), link).toBeUndefined();
  });
});
