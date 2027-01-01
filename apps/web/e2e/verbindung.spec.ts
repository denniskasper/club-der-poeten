import type { Page } from '@playwright/test';
import { expect, test } from './hilfe';

// Ein Test startet den Server zweimal. Auf einem ausgelasteten Rechner reichen 30 Sekunden nicht.
test.describe.configure({ timeout: 60_000 });

const geladen = (page: Page) =>
  page.getByRole('heading', { name: 'Nichts geplant. Leg das nächste Treffen an.' });
const getrennt = (page: Page) => page.getByText('Der Server ist nicht erreichbar.');
const laedtNeu = (page: Page) =>
  page.waitForResponse((a) => a.url().endsWith('/api/zustand') && a.ok(), { timeout: 5000 });

test('eine Änderung kommt sofort bei allen offenen Apps an', async ({ page, context, server }) => {
  const zweite = await context.newPage();
  for (const p of [page, zweite]) {
    await p.goto('/');
    await expect(geladen(p)).toBeVisible();
    await p.waitForLoadState('networkidle');
  }
  const beide = Promise.all([laedtNeu(page), laedtNeu(zweite)]);
  await server.stelleUhr('2031-05-04T10:00:00Z');
  for (const antwort of await beide) expect((await antwort.json()).zeit).toMatch(/^2031-05-04/);
});

test('nach einem Abbruch verbindet sich die App neu und lädt Verpasstes nach', async ({
  page,
  server,
}) => {
  await page.goto('/');
  await expect(geladen(page)).toBeVisible();

  await server.stoppe();
  await expect(getrennt(page)).toBeVisible();
  // Was schon geladen ist, bleibt stehen.
  await expect(geladen(page)).toBeVisible();

  const antwort = page.waitForResponse((a) => a.url().endsWith('/api/zustand') && a.ok());
  await server.starte();
  await antwort;
  await expect(getrennt(page)).toHaveCount(0);

  // Auch die neue Verbindung meldet Änderungen.
  await page.waitForLoadState('networkidle');
  const neu = laedtNeu(page);
  await server.stelleUhr('2031-05-04T10:00:00Z');
  expect((await (await neu).json()).zeit).toMatch(/^2031-05-04/);
});

test('wechselt das Netz, verbindet sich die App sofort neu', async ({ page, context }) => {
  await page.goto('/');
  await expect(geladen(page)).toBeVisible();
  // Der alte WebSocket kann danach tot sein, ohne dass der Browser es meldet.
  const neu = page.waitForEvent('websocket', { timeout: 5000 });
  await context.setOffline(true);
  await context.setOffline(false);
  await neu;
  await expect(getrennt(page)).toHaveCount(0);
});

test('eine Änderung lädt nur den genannten Bereich neu', async ({ page }) => {
  let melde = (_bereich: string) => {};
  await page.routeWebSocket('**/api/ws', (ws) => {
    ws.connectToServer();
    melde = (bereich) => ws.send(JSON.stringify({ art: 'aenderung', bereich }));
  });
  await page.goto('/');
  await expect(geladen(page)).toBeVisible();
  await page.waitForLoadState('networkidle');

  let anfragen = 0;
  page.on('request', (a) => {
    if (a.url().endsWith('/api/zustand')) anfragen++;
  });
  melde('geld');
  await page.waitForTimeout(500);
  expect(anfragen).toBe(0);
  melde('zustand');
  await expect.poll(() => anfragen).toBe(1);
});
