import { describe, expect, it } from 'vitest';
import { zeitraumText } from './datum.ts';
import {
  antwortVon,
  besterZeitraum,
  darfFestlegen,
  hatOffeneAntwort,
  rueckmeldungen,
  stehtZurWahl,
  uebersicht,
  zaehle,
} from './termine.ts';
import type { Stimme, Termin, Zeitraum } from './typen.ts';

const leute = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ({ id, name: id, kuerzel: id }));

function zeitraum(id: string, stimmen: (Stimme | undefined)[]): Zeitraum {
  return {
    id,
    von: '2027-06-12',
    bis: '2027-06-14',
    stimmen: Object.fromEntries(leute.flatMap((m, i) => (stimmen[i] ? [[m.id, stimmen[i]]] : []))),
  };
}

function ausflug(zeitraeume: Zeitraum[], festgelegt?: string): Termin {
  return {
    art: 'ausflug',
    id: 'x',
    titel: 'Test',
    organisator: 'a',
    antworten: {},
    kommentare: 0,
    zeitraeume,
    festgelegt,
  };
}

describe('bester Zeitraum', () => {
  it('zieht wenige Nein vielen Ja vor', () => {
    const a = zeitraum('A', ['ja', 'ja', 'ja', 'ja', 'ja', 'nein']);
    const b = zeitraum('B', ['ja', 'ja', 'ja', 'zurNot', 'zurNot', 'zurNot']);
    expect(besterZeitraum(ausflug([a, b]), leute)?.id).toBe('B');
  });

  it('nimmt bei gleich vielen Nein den mit mehr Ja', () => {
    const a = zeitraum('A', ['ja', 'zurNot', 'zurNot']);
    const b = zeitraum('B', ['ja', 'ja', 'zurNot']);
    expect(besterZeitraum(ausflug([a, b]), leute)?.id).toBe('B');
  });

  it('zählt eine Offene Antwort nie als Nein', () => {
    const a = zeitraum('A', ['ja', 'ja', 'ja', 'ja', 'ja', 'nein']);
    const b = zeitraum('B', ['zurNot']);
    expect(besterZeitraum(ausflug([a, b]), leute)?.id).toBe('B');
  });

  it('nennt keinen, solange niemand abgestimmt hat', () => {
    expect(besterZeitraum(ausflug([zeitraum('A', [])]), leute)).toBeUndefined();
  });

  it('zählt Ausgeschiedene nicht mehr, weder ihre Stimme noch als offen', () => {
    const geblieben = leute.map((m) => (m.id > 'b' ? { ...m, ausgeschieden: true as const } : m));
    // Mit allen Stimmen läge A vorn.
    const a = zeitraum('A', ['ja', 'nein', 'ja', 'ja']);
    const b = zeitraum('B', ['ja', undefined, 'nein', 'nein']);
    expect(besterZeitraum(ausflug([a, b]), leute)?.id).toBe('A');
    expect(besterZeitraum(ausflug([a, b]), geblieben)?.id).toBe('B');
    const stand = zaehle(b, geblieben);
    expect(stand).toEqual({ ja: [leute[0]], zurNot: [], nein: [], offen: [leute[1]] });
    // Hat nur jemand abgestimmt, der nicht mehr dabei ist, hat niemand abgestimmt.
    const nurGegangen = zeitraum('C', [undefined, undefined, 'ja']);
    expect(besterZeitraum(ausflug([nurGegangen]), geblieben)).toBeUndefined();
  });
});

describe('Antwort nach dem Festlegen', () => {
  const fest = ausflug([zeitraum('A', ['ja', 'zurNot', 'nein'])], 'A');

  it('folgt aus der Stimme', () => {
    expect(['a', 'b', 'c', 'd'].map((id) => antwortVon(fest, id))).toEqual([
      'dabei',
      'dabei',
      'nichtDabei',
      undefined,
    ]);
    expect(hatOffeneAntwort(fest, 'd')).toBe(true);
  });

  it('lässt sich ändern', () => {
    expect(antwortVon({ ...fest, antworten: { a: 'nichtDabei' } }, 'a')).toBe('nichtDabei');
  });
});

it('erwartet von Ausgeschiedenen keine Antwort mehr, zeigt aber ihre frühere', () => {
  // Wofür c vor dem Gehen gestimmt hat, ist keine Zusage.
  const termin = ausflug([zeitraum('x', [undefined, undefined, 'ja'])], 'x');
  const [a, b, c] = leute;
  const gegangen = [
    a!,
    { ...b!, ausgeschieden: true as const },
    { ...c!, ausgeschieden: true as const },
  ];
  const stand = rueckmeldungen({ ...termin, antworten: { b: 'dabei' } }, gegangen);
  expect(stand.dabei.map((m) => m.id)).toEqual(['b']);
  expect(stand.offen.map((m) => m.id)).toEqual(['a']);
});

describe('Festlegen', () => {
  const termin = { ...ausflug([zeitraum('A', [])]), abstimmungSeit: '2027-05-01T10:00:00.000Z' };

  it('darf der Organisator sofort, alle anderen genau eine Woche nach Beginn', () => {
    const beginn = new Date('2027-05-01T10:00:00Z');
    const kurzVorher = new Date('2027-05-08T09:59:59Z');
    const nachEinerWoche = new Date('2027-05-08T10:00:00Z');
    expect(darfFestlegen(termin, { id: 'a' }, 'a', beginn)).toBe(true);
    expect(darfFestlegen(termin, { id: 'a' }, 'b', beginn)).toBe(false);
    expect(darfFestlegen(termin, { id: 'a' }, 'b', kurzVorher)).toBe(false);
    expect(darfFestlegen(termin, { id: 'a' }, 'b', nachEinerWoche)).toBe(true);
    // Ist der Organisator gegangen, muss niemand warten.
    expect(darfFestlegen(termin, { id: 'a', ausgeschieden: true }, 'b', beginn)).toBe(true);
  });

  it('dürfen alle schon drei Tage nach der Erinnerung, dass alle abgestimmt haben', () => {
    const erinnert = { ...termin, erinnertAm: '2027-05-02T12:00:00.000Z' };
    expect(darfFestlegen(erinnert, { id: 'a' }, 'b', new Date('2027-05-05T11:59:59Z'))).toBe(false);
    expect(darfFestlegen(erinnert, { id: 'a' }, 'b', new Date('2027-05-05T12:00:00Z'))).toBe(true);
  });

  it('dürfen alle nach einer Woche, auch wenn die Erinnerung noch keine drei Tage her ist', () => {
    const spaet = { ...termin, erinnertAm: '2027-05-07T12:00:00.000Z' };
    expect(darfFestlegen(spaet, { id: 'a' }, 'b', new Date('2027-05-08T09:59:59Z'))).toBe(false);
    expect(darfFestlegen(spaet, { id: 'a' }, 'b', new Date('2027-05-08T10:00:00Z'))).toBe(true);
  });
});

describe('Steht schon zur Wahl', () => {
  const tag = { von: '2027-06-12', bis: '2027-06-12' };
  const zurWahl = [{ ...tag, uhrzeit: '18:00' }];

  it('nur bei gleichen Tagen und gleicher Uhrzeit', () => {
    expect(stehtZurWahl(zurWahl, { ...tag, uhrzeit: '18:00' })).toBe(true);
    expect(stehtZurWahl(zurWahl, { ...tag, uhrzeit: '19:00' })).toBe(false);
    expect(stehtZurWahl(zurWahl, tag)).toBe(false);
    expect(stehtZurWahl(zurWahl, { ...tag, bis: '2027-06-13', uhrzeit: '18:00' })).toBe(false);
    // Derselbe Tag ein Jahr später sieht als Text gleich aus.
    expect(stehtZurWahl(zurWahl, { von: '2028-06-12', bis: '2028-06-12', uhrzeit: '18:00' })).toBe(
      false,
    );
  });
});

describe('Übersicht', () => {
  const treffen = (id: string, tag: string, uhrzeit = '18:00', abgesagt = false): Termin => ({
    ...ausflug([{ id, von: tag, bis: tag, uhrzeit, stimmen: {} }], id),
    art: 'treffen',
    id,
    abgesagt,
  });

  it('beginnt mit dem nächsten Termin und lässt vergangene und abgesagte weg', () => {
    const { naechster, weitere } = uebersicht(
      [
        treffen('spaeter', '2027-07-01'),
        treffen('abends', '2027-06-12', '20:00'),
        treffen('gestern', '2027-06-11'),
        treffen('abgesagt', '2027-06-12', '08:00', true),
        treffen('heute', '2027-06-12', '09:00'),
      ],
      '2027-06-12',
    );
    expect(naechster?.id).toBe('heute');
    expect(weitere.map((t) => t.id)).toEqual(['abends', 'spaeter']);
  });
});

describe('Zeitraum als Text', () => {
  it('nennt bei einem Tag nur diesen, mit Uhrzeit falls vorhanden', () => {
    const tag = { von: '2027-06-12', bis: '2027-06-12' };
    expect(zeitraumText(tag)).toBe('Sa 12. Juni');
    expect(zeitraumText({ ...tag, uhrzeit: '19:00' })).toBe('Sa 12. Juni um 19:00');
  });

  it('nennt den Monat nur einmal, wenn er gleich bleibt', () => {
    expect(zeitraumText({ von: '2027-06-11', bis: '2027-06-13' })).toBe('Fr 11. bis So 13. Juni');
    expect(zeitraumText({ von: '2027-07-30', bis: '2027-08-01' })).toBe(
      'Fr 30. Juli bis So 1. August',
    );
  });
});
