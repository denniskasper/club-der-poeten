import { expect, it } from 'vitest';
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

const warte = (ms: number) => new Promise((fertig) => setTimeout(() => fertig('nichts'), ms));
