import { expect, it } from 'vitest';
import { testserver } from './hilfe.ts';

it('meldet eine Änderung sofort an alle offenen Verbindungen', async () => {
  const { sende, hoereZu } = await testserver();
  const a = await hoereZu();
  const b = await hoereZu();
  await sende('PUT', '/api/test/uhr', { zeit: '2031-05-04T10:00:00Z' });
  expect(await a()).toEqual({ art: 'aenderung' });
  expect(await b()).toEqual({ art: 'aenderung' });
});

it('meldet nichts, wenn die Eingabe abgelehnt wurde', async () => {
  const { sende, hoereZu } = await testserver();
  const naechste = await hoereZu();
  await sende('PUT', '/api/test/uhr', { zeit: 'morgen' });
  await sende('PUT', '/api/test/uhr', { zeit: null });
  await naechste();
  await expect(Promise.race([naechste(), warte(200)])).resolves.toBe('nichts');
});

const warte = (ms: number) => new Promise((fertig) => setTimeout(() => fertig('nichts'), ms));
