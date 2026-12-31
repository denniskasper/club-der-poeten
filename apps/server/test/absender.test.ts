import { Client as Pg } from 'pg';
import { expect, it, onTestFinished, vi } from 'vitest';
import { neueAbsendergrenze } from '../src/zugang/absender.ts';
import { testserver } from './hilfe.ts';

const MERLE = 'merle@example.org';

/** Ein Server hinter einem Proxy auf diesem Rechner. `von` fordert Codes für einen Absender an. */
async function hinterProxy(umgebung: Record<string, string> = { PROXY: 'loopback' }) {
  const server = await testserver(umgebung);
  const { mitglied, adresse, post } = server;
  await mitglied('Merle');
  const bisher = (await post(MERLE)).length;
  return {
    ...server,
    von: (absender: string, email = MERLE) =>
      fetch(`${adresse}/api/anmeldung`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': absender },
        body: JSON.stringify({ email }),
      }),
    /** So viele Codes gingen an Merle, seit es Merle gibt. */
    anMerle: async () => (await post(MERLE)).length - bisher,
  };
}

it('lässt ein Mitglied hinein, auch wenn jemand anders alle Codes für die Adresse verbraucht', async () => {
  const { von, anMerle, bestaetige } = await hinterProxy();
  for (let i = 0; i < 8; i++) expect((await von('203.0.113.7')).status).toBe(200);
  expect(await anMerle()).toBe(5);

  const anfrage = await von('198.51.100.20');
  expect(await anMerle()).toBe(6);
  expect((await bestaetige(anfrage, MERLE)).status).toBe(200);
});

it('begrenzt, wie oft ein Absender überhaupt fragt, egal für welche Adressen', async () => {
  const { von, sende, post } = await hinterProxy();
  await sende('PUT', '/api/test/uhr', { zeit: '2031-05-04T10:00:00Z' });
  // Gleichzeitig, damit sich die Grenze nicht umgehen lässt.
  const antworten = await Promise.all(
    Array.from({ length: 25 }, (_, i) => von('203.0.113.7', `fremd${i}@example.org`)),
  );
  const status = antworten.map((a) => a.status).sort();
  expect(status).toEqual([...Array(20).fill(200), ...Array(5).fill(429)]);
  // Das gilt dann für bekannte und unbekannte Adressen, aber nur für diesen Absender.
  expect((await von('203.0.113.7')).status).toBe(429);
  expect((await von('198.51.100.20')).status).toBe(200);

  await sende('PUT', '/api/test/uhr', { zeit: '2031-05-04T11:01:00Z' });
  const vorher = (await post(MERLE)).length;
  expect((await von('203.0.113.7')).status).toBe(200);
  expect(await post(MERLE)).toHaveLength(vorher + 1);
});

it('verschickt von allen Absendern zusammen höchstens 30 Codes je Stunde an eine Adresse', async () => {
  const { von, anMerle, sende } = await hinterProxy();
  await sende('PUT', '/api/test/uhr', { zeit: '2031-05-04T10:00:00Z' });
  const antworten = await Promise.all(
    Array.from({ length: 40 }, (_, i) => von(`203.0.113.${i % 10}`)),
  );
  expect(await anMerle()).toBe(30);
  // Von außen ist das nicht zu sehen, sonst verriete es, dass jemand die Adresse benutzt.
  expect(antworten.map((a) => a.status)).toEqual(Array(40).fill(200));
  const fuerFremd = await von('198.51.100.20', 'fremd@example.org');
  const fuerMerle = await von('198.51.100.20');
  expect([...fuerMerle.headers.keys()]).toEqual([...fuerFremd.headers.keys()]);
  for (const antwort of [fuerMerle, fuerFremd])
    expect(await antwort.json()).toEqual({ versuch: expect.any(String) });
  expect(await anMerle()).toBe(30);

  await sende('PUT', '/api/test/uhr', { zeit: '2031-05-04T11:01:00Z' });
  await von('198.51.100.20');
  expect(await anMerle()).toBe(31);
});

it.each([
  ['ohne eingestellten Proxy', {}],
  ['von einem anderen Rechner als dem Proxy', { PROXY: '192.0.2.1, 192.0.2.128/25' }],
])('glaubt einer selbst gesetzten Kopfzeile nicht: %s', async (_, umgebung) => {
  const { von, anMerle } = await hinterProxy(umgebung);
  for (let i = 0; i < 8; i++) await von(`203.0.113.${i}`);
  expect(await anMerle()).toBe(5);
});

it('nimmt vom Proxy nur, was er selbst angehängt hat', async () => {
  const { von, anMerle } = await hinterProxy();
  for (let i = 0; i < 8; i++) await von(`198.51.100.${i}, 203.0.113.7`);
  expect(await anMerle()).toBe(5);
  // Auch Unsinn verschafft niemandem einen neuen Absender.
  for (let i = 0; i < 8; i++) await von(`unsinn${i}`);
  expect(await anMerle()).toBe(10);
});

it('zählt alle IPv6-Adressen eines Anschlusses zusammen', async () => {
  const { von, anMerle } = await hinterProxy();
  const einAnschluss = [
    '2001:db8:7::1',
    '2001:db8:7:0:aaaa::1',
    '2001:0DB8:0007:1:2:3:4:5',
    '2001:db8:7:ff00::',
    '2001:db8:7:ffff:ffff:ffff:ffff:ffff',
    '2001:db8:7:2::9',
  ];
  for (const adresse of einAnschluss) await von(adresse);
  expect(await anMerle()).toBe(5);
  await von('2001:db8:8::1');
  await von('2001:db8::7:0:0:1');
  expect(await anMerle()).toBe(7);
});

it('zählt eine IPv4-Adresse gleich, wenn sie als IPv6 geschrieben ist', async () => {
  const { von, anMerle } = await hinterProxy();
  for (let i = 0; i < 4; i++) await von('203.0.113.7');
  for (let i = 0; i < 4; i++) await von('::ffff:203.0.113.7');
  expect(await anMerle()).toBe(5);
  await von('::ffff:203.0.113.8');
  expect(await anMerle()).toBe(6);
});

it('schreibt Absender weder in die Datenbank noch ins Protokoll', async () => {
  const { von, datenbank } = await hinterProxy();
  const ausgabe = (['log', 'warn', 'error'] as const).map((art) =>
    vi.spyOn(console, art).mockImplementation(() => {}),
  );
  onTestFinished(() => ausgabe.forEach((a) => a.mockRestore()));
  const pg = new Pg({ connectionString: datenbank.url });
  await pg.connect();
  onTestFinished(() => pg.end());

  for (let i = 0; i < 21; i++) await von('203.0.113.7');
  const { rows } = await pg.query('SELECT c::text AS zeile FROM codes c');
  expect(rows).toHaveLength(20);
  expect(JSON.stringify(rows)).not.toMatch(/203\.0\.113|cb00:/);

  await pg.query('TRUNCATE codes');
  await pg.query('ALTER TABLE codes ALTER COLUMN email TYPE uuid USING NULL');
  expect((await von('198.51.100.20')).status).toBe(500);
  const protokoll = ausgabe.flatMap((a) => a.mock.calls.flat().map(String)).join('\n');
  expect(protokoll).toContain('22P02');
  expect(protokoll).not.toMatch(/203\.0\.113|198\.51\.100|cb00:|c633:/);
});

it('behält Absender nach einer Stunde nicht im Speicher', () => {
  vi.useFakeTimers();
  onTestFinished(() => void vi.useRealTimers());
  // Diese Uhr steht. Platz gibt es also nur, wenn die alten Anfragen wirklich gelöscht sind.
  const jetzt = new Date();
  const grenze = neueAbsendergrenze({ jetzt: () => jetzt, stelle: () => {} });
  const zaehle = (i: number) => grenze.zaehle('203.0.113.7', `${i}`, `fremd${i}@example.org`);
  for (let i = 0; i < 20; i++) expect(zaehle(i)).toBe('frei');
  vi.advanceTimersByTime(3_599_000);
  expect(zaehle(20)).toBe('absender voll');
  vi.advanceTimersByTime(1000);
  expect(zaehle(21)).toBe('frei');
});
