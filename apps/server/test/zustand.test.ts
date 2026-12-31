import { expect, it } from 'vitest';
import { testserver } from './hilfe.ts';

it('startet mit einer leeren Datenbank und meldet sich bereit', async () => {
  const { hole } = await testserver();
  const antwort = await hole('/api/zustand');
  expect(antwort.status).toBe(200);
  expect(await antwort.json()).toEqual({ zeit: expect.any(String), fassung: 'unbekannt' });
});

it('nennt die Fassung, aus der das Image gebaut ist', async () => {
  const { hole } = await testserver({ FASSUNG: 'a1b2c3d' });
  expect(await (await hole('/api/zustand')).json()).toMatchObject({ fassung: 'a1b2c3d' });
});

it('meldet 503, wenn die Datenbank fehlt', async () => {
  const { hole, datenbank } = await testserver();
  await datenbank.loesche();
  const antwort = await hole('/api/zustand');
  expect(antwort.status).toBe(503);
});

it('beantwortet unbekannte Adressen mit 404 und JSON', async () => {
  const { mitglied } = await testserver();
  const { hole } = await mitglied('Merle');
  const antwort = await hole('/api/gibtsnicht');
  expect(antwort.status).toBe(404);
  expect(await antwort.json()).toEqual({ fehler: 'Nicht gefunden' });
});
