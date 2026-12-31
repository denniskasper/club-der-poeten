import { randomUUID } from 'node:crypto';
import type { Ich, Wiederherstellung } from '@cdp/regeln/schnittstelle';
import { neuerSchluessel } from '@cdp/regeln/verschluesselung';
import {
  neuerWiederherstellungscode,
  oeffneMitCode,
  verschliesseMitCode,
} from '@cdp/regeln/wiederherstellung';
import { Client as Pg } from 'pg';
import { expect, it, onTestFinished, vi } from 'vitest';
import { testserver, type Client } from './hilfe.ts';

const PFAD = '/api/wiederherstellung';
const json = async <T>(antwort: Promise<Response>) => (await (await antwort).json()) as T;
const stand = (client: Client) => json<Wiederherstellung | null>(client.hole(PFAD));
const lege = (client: Client, paket: Wiederherstellung, ersetzt: string | null = null) =>
  client.sende('PUT', PFAD, { ...paket, ersetzt });

/** Merle und Tarek sind dabei, und Merles Gerät hat den Schlüssel schon angemeldet. */
async function gruppe() {
  const server = await testserver();
  const merle = await server.mitglied('Merle');
  const tarek = await server.mitglied('Tarek');
  const schluessel = neuerSchluessel(1);
  const { version, kennung } = schluessel;
  expect((await merle.sende('POST', '/api/schluessel', { version, kennung })).status).toBe(204);
  const { id } = await json<Ich>(merle.hole('/api/ich'));
  /** Ein neuer Code und was Merles App davon verschickt. */
  const neu = async () => {
    const code = neuerWiederherstellungscode();
    return { code, paket: await verschliesseMitCode(code, id, schluessel) };
  };
  return { ...server, merle, tarek, schluessel, id, neu };
}

it('gibt den verschlüsselten Schlüssel nur dem Mitglied zurück, dem er gehört', async () => {
  const { hole, sende, melde, merle, tarek, schluessel, id, neu } = await gruppe();
  expect(await stand(merle)).toBeNull();
  const { code, paket } = await neu();
  expect((await lege(merle, paket)).status).toBe(204);

  const neuesGeraet = await melde('merle@example.org');
  const geholt = await stand(neuesGeraet);
  expect(await oeffneMitCode(code, id, geholt!)).toEqual(schluessel);

  expect(await stand(tarek)).toBeNull();
  expect((await hole(PFAD)).status).toBe(401);
  expect((await sende('PUT', PFAD, { ...paket, ersetzt: null })).status).toBe(401);
});

it('ersetzt den alten Code, und der gilt dann nicht mehr', async () => {
  const { merle, id, neu, schluessel } = await gruppe();
  const alt = await neu();
  const frisch = await neu();
  await lege(merle, alt.paket);
  const naechste = await merle.hoereZu();
  expect((await lege(merle, frisch.paket, alt.paket.kennung)).status).toBe(204);
  expect(await naechste()).toEqual({ art: 'aenderung', bereich: 'wiederherstellung' });
  const jetzt = (await stand(merle))!;
  expect(await oeffneMitCode(frisch.code, id, jetzt)).toEqual(schluessel);
  await expect(oeffneMitCode(alt.code, id, jetzt)).rejects.toThrow();
});

it('lässt kein Gerät einen Code überschreiben, von dem es nichts weiß', async () => {
  const { merle, melde, neu } = await gruppe();
  const zweites = await melde('merle@example.org');
  const [a, b] = [await neu(), await neu()];
  const status = await Promise.all([lege(merle, a.paket), lege(zweites, b.paket)]);
  expect(status.map((s) => s.status).sort()).toEqual([204, 409]);
  const { kennung } = (await stand(merle))!;
  expect((await lege(merle, (await neu()).paket, randomUUID())).status).toBe(409);
  expect((await stand(merle))!.kennung).toBe(kennung);
});

it('nimmt nur Verschlüsseltes mit bekannter Schlüsselversion', async () => {
  const { merle, neu } = await gruppe();
  const { code, paket } = await neu();
  for (const falsch of [
    { ...paket, code },
    { ...paket, inhalt: { ...paket.inhalt, code } },
    { ...paket, inhalt: { version: 1, daten: code } },
    { kennung: paket.kennung, inhalt: code },
  ])
    expect((await merle.sende('PUT', PFAD, { ersetzt: null, ...falsch })).status).toBe(400);
  const unbekannt = { ...paket, inhalt: { ...paket.inhalt, version: 2 } };
  expect((await lege(merle, unbekannt)).status).toBe(409);
  expect(await stand(merle)).toBeNull();
});

it('speichert nur den verschlüsselten Schlüssel, nie den Code oder den Schlüssel selbst', async () => {
  const protokoll: unknown[] = [];
  for (const art of ['log', 'info', 'warn', 'error', 'debug'] as const)
    vi.spyOn(console, art).mockImplementation((...a) => void protokoll.push(...a));
  for (const aus of [process.stdout, process.stderr])
    vi.spyOn(aus, 'write').mockImplementation((text) => !!protokoll.push(text));
  onTestFinished(() => void vi.restoreAllMocks());

  const { merle, datenbank, neu, schluessel } = await gruppe();
  const { code, paket } = await neu();
  expect((await lege(merle, paket)).status).toBe(204);
  // Auch ein Gerät, das den Code versehentlich mitschickt, hinterlässt ihn nirgends.
  expect((await merle.sende('PUT', PFAD, { ...paket, ersetzt: null, code })).status).toBe(400);

  const pg = new Pg({ connectionString: datenbank.url });
  await pg.connect();
  onTestFinished(() => pg.end());
  const { rows: tabellen } = await pg.query<{ name: string }>(
    `SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public'`,
  );
  const zeilen: string[] = [];
  for (const { name } of tabellen) {
    const { rows } = await pg.query<{ zeile: string }>(`SELECT t::text AS zeile FROM "${name}" t`);
    zeilen.push(...rows.map((r) => r.zeile));
  }
  await pg.query('ALTER TABLE wiederherstellungen RENAME TO weg');
  expect((await lege(merle, paket)).status).toBe(500);

  const gesehen = { datenbank: zeilen.join('\n'), protokoll: protokoll.join('\n') };
  // Die Probe greift: Das Verschlüsselte steht in der Datenbank, und es gab ein Protokoll.
  expect(gesehen.datenbank).toContain(paket.inhalt.daten);
  expect(gesehen.protokoll).toContain('42P01');

  const verraeter = [code, code.replaceAll('-', ''), schluessel.geheimnis].flatMap((wort) => [
    wort,
    wort.toLowerCase(),
    Buffer.from(wort).toString('base64url').slice(0, -2),
    Buffer.from(wort).toString('hex'),
  ]);
  const bytes = Buffer.from(schluessel.geheimnis, 'base64url');
  verraeter.push(bytes.toString('hex'), bytes.toString('base64'));
  for (const [wo, inhalt] of Object.entries(gesehen))
    for (const wort of verraeter) expect(inhalt.includes(wort), `${wo}: ${wort}`).toBe(false);
});
