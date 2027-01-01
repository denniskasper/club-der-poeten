import type { Browser, Page } from '@playwright/test';
import { neuesMitglied } from './gruppe';
import { expect, GAST, test } from './hilfe';

// Hier spielen bis zu zwei Mitglieder mit.
test.describe.configure({ timeout: 90_000 });

const HEUTE = '2031-05-04T10:00:00+02:00';
type Server = Parameters<typeof neuesMitglied>[2] & { stelleUhr: (zeit: string) => Promise<void> };

const bereich = (page: Page) => page.getByRole('region', { name: 'Kommentare' });
const feld = (page: Page) => page.getByRole('textbox', { name: 'Kommentar' });
const senden = (page: Page) => page.getByRole('button', { name: 'Kommentar senden' });
const karte = (page: Page) => page.getByRole('log', { name: 'Chat' }).locator('section');

async function kommentiere(page: Page, text: string) {
  await feld(page).fill(text);
  await senden(page).click();
  await expect(bereich(page).getByText(text, { exact: true })).toBeVisible();
  await expect(feld(page)).toHaveValue('');
}

/** Merle hat ein Treffen angelegt und ist auf dessen Terminseite. */
async function treffen(page: Page, server: Server) {
  await server.stelleUhr(HEUTE);
  await page.clock.setFixedTime(HEUTE);
  await page.goto('/neu');
  await page.getByRole('textbox', { name: 'Titel' }).fill('Pizza essen');
  await page.getByRole('button', { name: 'Samstag, 10. Mai', exact: true }).click();
  await page.getByRole('button', { name: 'Treffen anlegen' }).click();
  await expect(page.getByRole('heading', { name: 'Pizza essen' })).toBeVisible();
}

async function tarekKommt(page: Page, browser: Browser, server: Server) {
  const tarek = await neuesMitglied(page, browser, server, 'Tarek');
  await tarek.clock.setFixedTime(HEUTE);
  return tarek;
}

test('Kommentare erscheinen sofort bei allen, und im Chat steht nur ihre Anzahl', async ({
  page,
  browser,
  server,
}) => {
  const verschickt: string[] = [];
  page.on('request', (a) => verschickt.push(a.url(), a.postData() ?? ''));
  await treffen(page, server);
  const tarek = await tarekKommt(page, browser, server);
  await tarek.goto(page.url());
  await expect(bereich(tarek)).toContainText(
    'Noch keine. Hier passt alles hin, was nur diesen Termin betrifft.',
  );
  await expect(senden(tarek)).toBeDisabled();

  await kommentiere(page, 'Ich reserviere für sechs');
  await expect(bereich(tarek).getByText('Ich reserviere für sechs')).toBeVisible();
  await expect(bereich(tarek)).not.toContainText('Noch keine.');
  await expect(bereich(tarek).getByRole('listitem')).toContainText('Merle');
  await expect(bereich(tarek).getByRole('listitem')).toContainText('Heute, 10:00');

  await tarek.goto('/chat');
  await expect(karte(tarek).getByRole('link', { name: '1 Kommentar', exact: true })).toBeVisible();
  await kommentiere(page, 'Um sechs sind wir da');
  const anzahl = karte(tarek).getByRole('link', { name: '2 Kommentare', exact: true });
  await expect(anzahl).toBeVisible();
  await expect(tarek.getByText('Um sechs sind wir da')).toHaveCount(0);

  // Die Anzahl führt zu den Kommentaren, der Reihe nach. Dort antwortet Tarek mit der Tastatur.
  await anzahl.click();
  await expect(bereich(tarek).getByRole('listitem')).toHaveText([
    /Ich reserviere für sechs$/,
    /Um sechs sind wir da$/,
  ]);
  await feld(tarek).fill('Bin dabei');
  await feld(tarek).press('Enter');
  await expect(bereich(page).getByText('Bin dabei')).toBeVisible();

  const alles = verschickt.join('\n');
  expect(alles).toMatch(/\/kommentare\n.*"daten":/);
  for (const wort of ['reserviere', 'Um sechs']) expect(alles.includes(wort), wort).toBe(false);
  await tarek.context().close();
});

test('ohne Kommentare lädt die Terminkarte zum Kommentieren ein', async ({ page, server }) => {
  await treffen(page, server);
  await page.goto('/chat');
  await karte(page).getByRole('link', { name: 'Kommentieren' }).click();
  await expect(feld(page)).toBeVisible();
});

test('am Computer stehen Kommentare neben den Angaben zum Termin, am Handy darunter', async ({
  page,
  server,
}, { project }) => {
  await treffen(page, server);
  await kommentiere(page, 'Wer fährt?');
  const angaben = (await page.getByText('Du organisierst.').boundingBox())!;
  const titel = (await page.getByRole('heading', { name: 'Pizza essen' }).boundingBox())!;
  const daneben = (await bereich(page).boundingBox())!;
  if (project.name === 'handy')
    return void expect(daneben.y).toBeGreaterThan(angaben.y + angaben.height);
  expect(daneben.x).toBeGreaterThanOrEqual(titel.x + titel.width);
  expect(daneben.y).toBeLessThan(angaben.y);
});

test('bei einem abgesagten Termin bleiben die Kommentare lesbar', async ({
  page,
  browser,
  server,
}) => {
  await treffen(page, server);
  await kommentiere(page, 'Ich bringe Nachtisch mit');
  await page.getByRole('button', { name: 'Termin absagen' }).click();
  await page.getByRole('button', { name: 'Termin absagen' }).click();
  await expect(page.getByText('Dieser Termin ist abgesagt.')).toBeVisible();
  await expect(bereich(page).getByText('Ich bringe Nachtisch mit')).toBeVisible();

  const tarek = await tarekKommt(page, browser, server);
  await tarek.goto('/chat');
  await expect(karte(tarek)).toContainText('Abgesagt');
  await karte(tarek).getByRole('link', { name: '1 Kommentar' }).click();
  await expect(bereich(tarek).getByText('Ich bringe Nachtisch mit')).toBeVisible();
  await tarek.context().close();
});

test('was nicht ankam, bleibt im Textfeld und erscheint danach nur einmal', async ({
  page,
  server,
}) => {
  await treffen(page, server);
  // Der Server speichert den Kommentar, seine Antwort geht aber verloren.
  const pfad = '**/kommentare';
  await page.route(pfad, async (r) => {
    if (r.request().method() !== 'POST') return r.fallback();
    await r.fetch();
    await r.abort();
  });
  await feld(page).fill('Kommt das an?');
  await senden(page).click();
  await expect(bereich(page).getByRole('alert')).toContainText('nicht gesendet');
  await expect(feld(page)).toHaveValue('Kommt das an?');
  await page.unroute(pfad);
  await senden(page).click();
  await expect(feld(page)).toHaveValue('');
  await expect(bereich(page).getByRole('alert')).toHaveCount(0);
  await expect(bereich(page).getByText('Kommt das an?')).toHaveCount(1);
});

test('solange ein Kommentar angefangen ist, lädt Ziehen nach unten die Seite nicht neu', async ({
  page,
  server,
}) => {
  await treffen(page, server);
  // Die Geste selbst gibt es in Playwright nicht. Ob der Browser neu lädt, entscheidet diese Regel.
  const seite = page.locator('.verlauf').filter({ has: bereich(page) });
  await expect(seite).toHaveCSS('overscroll-behavior-y', 'auto');
  await feld(page).fill('Ich bringe');
  await expect(seite).toHaveCSS('overscroll-behavior-y', 'contain');
  await senden(page).click();
  await expect(feld(page)).toHaveValue('');
  await expect(seite).toHaveCSS('overscroll-behavior-y', 'auto');
});

test('ein Gerät ohne Zugang erklärt, wie es die Kommentare lesen kann', async ({
  page,
  browser,
  server,
}) => {
  await treffen(page, server);
  await kommentiere(page, 'Nur für uns');
  // Dasselbe Mitglied, aber ein Gerät ohne Schlüssel.
  const { cookies } = await page.context().storageState();
  const neu = await (
    await browser.newContext({ ...GAST, storageState: { cookies, origins: [] } })
  ).newPage();
  await neu.clock.setFixedTime(HEUTE);
  await neu.goto(page.url());
  await expect(bereich(neu)).toContainText('Dieses Gerät kann die Kommentare noch nicht lesen.');
  await expect(feld(neu)).toHaveCount(0);
  await bereich(neu).getByRole('link', { name: 'Code scannen' }).click();
  await expect(neu).toHaveURL('/geraet');
  await neu.context().close();
});
