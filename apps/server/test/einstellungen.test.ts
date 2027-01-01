import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { expect, it } from 'vitest';
import { EINSTELLUNGEN, liesEinstellungen } from '../src/einstellungen.ts';

const DATABASE_URL = 'postgres://jemand:geheim@127.0.0.1/cdp';

it('nennt jede fehlende oder falsche Einstellung, aber nie ihren Wert', () => {
  const lies = () => liesEinstellungen({ DATABASE_URL: 'geheim', PORT: 'viele' });
  expect(lies).toThrow(/DATABASE_URL/);
  expect(lies).toThrow(/PORT/);
  expect(lies).not.toThrow(/geheim/);
});

it('ist ohne Angaben nur von diesem Rechner erreichbar und hat keine Testuhr', () => {
  expect(liesEinstellungen({ DATABASE_URL })).toMatchObject({ HOST: '127.0.0.1', TESTUHR: 'aus' });
});

it('verweigert die Testuhr im Betrieb', () => {
  expect(() => liesEinstellungen({ DATABASE_URL, NODE_ENV: 'production', TESTUHR: 'an' })).toThrow(
    /TESTUHR/,
  );
});

it('verlangt im Betrieb einen Postausgang und einen Ordner für Dateien und verweigert die Testpost', () => {
  const lies = () => liesEinstellungen({ DATABASE_URL, NODE_ENV: 'production', TESTPOST: 'an' });
  for (const name of ['TESTPOST', 'MAIL_URL', 'MAIL_VON', 'DATEIEN']) expect(lies).toThrow(name);
});

it.each(['irgendwer', '10.0.0.0/33', '0.0.0.0/0', '10.0.0.1,', '10.0.0.1/8/8'])(
  'lehnt eine ungültige Angabe zum Proxy ab: „%s“',
  (PROXY) => {
    expect(() => liesEinstellungen({ DATABASE_URL, PROXY })).toThrow(/PROXY/);
  },
);

it('stehen vollständig in der Beispieldatei', () => {
  const beispiel = readFileSync(new URL('../../../.env.example', import.meta.url), 'utf8');
  // Freiwillige Einstellungen stehen dort auskommentiert.
  const namen = Object.keys(parseEnv(beispiel.replaceAll(/^# ?(?=[A-Z_]+=)/gm, '')));
  expect(namen.sort()).toEqual(Object.keys(EINSTELLUNGEN.shape).sort());
});
