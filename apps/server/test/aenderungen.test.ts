import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, it, onTestFinished } from 'vitest';
import WebSocket from 'ws';
import { neueAenderungen } from '../src/aenderungen.ts';
import type { Sitzung } from '../src/zugang/sitzung.ts';
import { testserver } from './hilfe.ts';

it('meldet eine Änderung sofort an alle offenen Verbindungen', async () => {
  const { sende, mitglied } = await testserver();
  const merle = await mitglied('Merle');
  const tarek = await mitglied('Tarek');
  const a = await merle.hoereZu();
  const b = await tarek.hoereZu();
  await sende('PUT', '/api/test/uhr', { zeit: '2031-05-04T10:00:00Z' });
  expect(await a()).toEqual({ art: 'aenderung' });
  expect(await b()).toEqual({ art: 'aenderung' });
});

it('meldet nichts, wenn die Eingabe abgelehnt wurde', async () => {
  const { sende, mitglied } = await testserver();
  const { hoereZu } = await mitglied('Merle');
  const naechste = await hoereZu();
  await sende('PUT', '/api/test/uhr', { zeit: 'morgen' });
  await sende('PUT', '/api/test/uhr', { zeit: null });
  await naechste();
  await expect(Promise.race([naechste(), warte(200)])).resolves.toBe('nichts');
});

it('verbindet kein Gerät, das sich während des Verbindens abmeldet', async () => {
  const http = createServer().listen(0, '127.0.0.1');
  await once(http, 'listening');
  let antworte!: (sitzung: Sitzung) => void;
  const aenderungen = neueAenderungen(http, () => new Promise((fertig) => (antworte = fertig)));
  onTestFinished(() => {
    aenderungen.schliesse();
    http.close();
  });
  const ws = new WebSocket(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/api/ws`);
  const ergebnis = new Promise((fertig) => {
    ws.on('error', (fehler) => fertig(fehler.message));
    ws.on('open', () => fertig('offen'));
  });
  await expect.poll(() => antworte).toBeDefined();
  // Die Datenbank kannte die Sitzung noch, ihre Antwort kommt aber erst nach dem Abmelden an.
  aenderungen.trenne('handy');
  antworte({ id: 'handy', zuletzt: null, ich: { id: 'm', name: 'M', kuerzel: 'M', email: '' } });
  expect(await ergebnis).toMatch(/401/);
});

const warte = (ms: number) => new Promise((fertig) => setTimeout(() => fertig('nichts'), ms));
