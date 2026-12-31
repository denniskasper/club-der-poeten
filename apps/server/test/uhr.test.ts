import { expect, it } from 'vitest';
import { testserver } from './hilfe.ts';

const zeitVon = async (hole: (pfad: string) => Promise<Response>) =>
  Date.parse(((await (await hole('/api/zustand')).json()) as { zeit: string }).zeit);

it('lässt sich vor- und wieder zurückstellen und läuft dabei weiter', async () => {
  const { hole, sende } = await testserver();
  const ziel = Date.parse('2031-05-04T10:00:00Z');

  expect((await sende('PUT', '/api/test/uhr', { zeit: '2031-05-04T10:00:00Z' })).status).toBe(204);
  const gestellt = await zeitVon(hole);
  expect(gestellt).toBeGreaterThanOrEqual(ziel);
  expect(gestellt).toBeLessThan(ziel + 60_000);
  await expect.poll(() => zeitVon(hole)).toBeGreaterThan(gestellt);

  expect((await sende('PUT', '/api/test/uhr', { zeit: null })).status).toBe(204);
  expect(Math.abs((await zeitVon(hole)) - Date.now())).toBeLessThan(60_000);
});

it.each([{}, { zeit: 'morgen' }, { zeit: 5 }, '{kaputt'])(
  'lehnt eine ungültige Eingabe ab: %j',
  async (eingabe) => {
    const { hole, sende } = await testserver();
    const antwort = await sende('PUT', '/api/test/uhr', eingabe);
    expect(antwort.status).toBe(400);
    expect(await antwort.json()).toMatchObject({ fehler: 'Eingabe ungültig' });
    expect(Math.abs((await zeitVon(hole)) - Date.now())).toBeLessThan(60_000);
  },
);

it('gibt es im Betrieb nicht', async () => {
  const { mitglied } = await testserver({ TESTUHR: 'aus' });
  const { sende } = await mitglied('Merle');
  expect((await sende('PUT', '/api/test/uhr', { zeit: null })).status).toBe(404);
});
