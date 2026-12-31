import { expect, it } from 'vitest';
import { neuerSchluessel } from './verschluesselung.ts';
import {
  neuerWiederherstellungscode,
  oeffneMitCode,
  pruefeWiederherstellungscode,
  verschliesseMitCode,
} from './wiederherstellung.ts';

// Von Hand nachgerechnet: In jedem Block ist das vierte Zeichen das Prüfzeichen.
const NULLEN = '0001-0002-0003-0004-0005-0006';

it('erzeugt jedes Mal einen anderen Code, der sich gut abschreiben lässt', () => {
  const codes = Array.from({ length: 50 }, neuerWiederherstellungscode);
  expect(new Set(codes).size).toBe(50);
  for (const code of codes) {
    // Ohne I, L, O und U, die man leicht verwechselt.
    expect(code).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){5}[0-9A-HJKMNP-TV-Z]{4}$/);
    expect(pruefeWiederherstellungscode(code)).toEqual({ code });
  }
});

it('nimmt den Code auch klein, ohne Striche und mit verwechselten Buchstaben an', () => {
  for (const eingabe of [
    '000100020003000400050006',
    ' 0001 0002 0003\n0004 0005 0006 ',
    'oool-ooo2-ooo3-ooo4-ooo5-ooo6',
    'OOOI-0002–0003—0004-0005-0006',
  ])
    expect(pruefeWiederherstellungscode(eingabe), eingabe).toEqual({ code: NULLEN });
});

it('erkennt jedes falsche und jedes vertauschte Zeichen und nennt den Block', () => {
  const code = neuerWiederherstellungscode();
  const zeichen = '0123456789ABCDEFGHJKMNPQRSTVWXYZU?';
  for (let i = 0; i < code.length; i++) {
    if (code[i] === '-') continue;
    const block = Math.floor(i / 5) + 1;
    for (const z of zeichen) {
      if (z === code[i]) continue;
      const falsch = code.slice(0, i) + z + code.slice(i + 1);
      expect(pruefeWiederherstellungscode(falsch), falsch).toEqual({ fehler: 'block', block });
    }
    const [a, b] = [code[i], code[i + 1]];
    if (!b || b === '-' || a === b) continue;
    const vertauscht = code.slice(0, i) + b + a + code.slice(i + 2);
    expect(pruefeWiederherstellungscode(vertauscht)).toEqual({ fehler: 'block', block });
  }
});

it('erkennt vertauschte Blöcke und eine falsche Länge', () => {
  expect(pruefeWiederherstellungscode('0002-0001-0003-0004-0005-0006')).toEqual({
    fehler: 'block',
    block: 1,
  });
  for (const [eingabe, zeichen] of [
    ['', 0],
    [NULLEN.slice(0, -1), 23],
    [`${NULLEN}7`, 25],
  ] as const)
    expect(pruefeWiederherstellungscode(eingabe)).toEqual({ fehler: 'laenge', zeichen });
});

it('öffnet den Schlüssel nur mit demselben Code und nur für dasselbe Mitglied', async () => {
  const schluessel = neuerSchluessel(3);
  const code = neuerWiederherstellungscode();
  const paket = await verschliesseMitCode(code, 'merle', schluessel);
  expect(paket.inhalt.version).toBe(3);
  expect(await oeffneMitCode(code, 'merle', paket)).toEqual(schluessel);
  expect(await oeffneMitCode(neuerWiederherstellungscode(), 'merle', paket).catch(() => 'zu')).toBe(
    'zu',
  );
  expect(await oeffneMitCode(code, 'tarek', paket).catch(() => 'zu')).toBe('zu');
});
