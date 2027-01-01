import type { Browser, Page } from '@playwright/test';
import { neuesMitglied } from './gruppe';
import { expect, test } from './hilfe';

// Hier spielen bis zu drei Mitglieder mit.
test.describe.configure({ timeout: 90_000 });

/** Ein Sonntag. Der Kalender öffnet sich damit im Mai 2031. */
const HEUTE = '2031-05-04T10:00:00+02:00';
const verlauf = (page: Page) => page.getByRole('log', { name: 'Chat' });
const karte = (page: Page, titel: string) =>
  verlauf(page).locator('section').filter({ hasText: titel });
const knopf = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const feld = (page: Page, name: string) => page.getByRole('textbox', { name });
const leer = (page: Page) => page.getByRole('heading', { name: /^Nichts geplant/ });

type Server = Parameters<typeof neuesMitglied>[2] & { stelleUhr: (zeit: string) => Promise<void> };

/** Alle Geräte und der Server glauben, es sei `HEUTE`. */
async function gruppe(page: Page, browser: Browser, server: Server, ...namen: string[]) {
  await server.stelleUhr(HEUTE);
  await page.clock.setFixedTime(HEUTE);
  await page.goto('/');
  await expect(leer(page)).toBeVisible();
  const andere: Page[] = [];
  for (const name of namen) {
    const neu = await neuesMitglied(page, browser, server, name);
    await neu.clock.setFixedTime(HEUTE);
    andere.push(neu);
  }
  return andere;
}

/** Trägt Pflichtangaben ein. `tag` steht so im Kalender, etwa „Samstag, 10. Mai“. */
async function fuelleAus(page: Page, titel: string, tag: string) {
  await page.goto('/neu');
  await feld(page, 'Titel').fill(titel);
  if (tag.endsWith('Juni')) await knopf(page, 'Nächster Monat').click();
  await knopf(page, tag).click();
}

async function legeAn(page: Page, titel: string, tag: string) {
  await fuelleAus(page, titel, tag);
  await knopf(page, 'Treffen anlegen').click();
  await expect(page.getByRole('heading', { name: titel, level: 1 })).toBeVisible();
}

test('ein Treffen braucht Titel, Datum und Uhrzeit', async ({ page, browser, server }) => {
  await gruppe(page, browser, server);
  await page.getByRole('link', { name: 'Termin anlegen' }).click();
  await expect(knopf(page, 'Treffen')).toHaveAttribute('aria-pressed', 'true');
  await expect(knopf(page, 'Datum steht fest')).toHaveAttribute('aria-pressed', 'true');

  await knopf(page, 'Treffen anlegen').click();
  await expect(page.getByRole('alert')).toHaveText('Gib dem Termin einen Titel.');
  await feld(page, 'Titel').fill('Pizza essen');
  await knopf(page, 'Treffen anlegen').click();
  await expect(page.getByRole('alert')).toHaveText('Wähle ein Datum.');

  await expect(page.getByText('Mai 2031')).toBeVisible();
  await expect(knopf(page, 'Voriger Monat')).toBeDisabled();
  await expect(knopf(page, 'Heute')).toBeEnabled();
  await expect(knopf(page, 'Gestern')).toBeDisabled();
  await knopf(page, 'Freitag, 9. Mai').click();
  // Steht das Datum fest, gibt es nur eines.
  await knopf(page, 'Samstag, 10. Mai').click();
  await expect(knopf(page, 'Freitag, 9. Mai')).toHaveAttribute('aria-pressed', 'false');
  const uhrzeit = page.getByRole('combobox');
  await expect(uhrzeit).toHaveCount(1);
  await expect(uhrzeit).toHaveValue('18:00');
  const zeiten = (await uhrzeit.locator('option:not([hidden])').allInnerTexts()).map((z) =>
    z.trim(),
  );
  expect(zeiten).toHaveLength(64);
  expect([zeiten[0], zeiten[1], zeiten.at(-1)]).toEqual(['08:00', '08:15', '23:45']);
  await uhrzeit.selectOption('19:30');

  await feld(page, 'Google-Maps-Link').fill('maps.app.goo.gl/abc');
  await knopf(page, 'Treffen anlegen').click();
  await expect(page.getByRole('alert')).toContainText('https://');
  await feld(page, 'Google-Maps-Link').fill('');
  await knopf(page, 'Treffen anlegen').click();

  await expect(page).toHaveURL(/\/termin\//);
  await expect(page.getByRole('heading', { name: 'Pizza essen' })).toBeVisible();
  await expect(page.getByText('Samstag um 19:30, noch 6 Tage')).toBeVisible();
  await expect(page.getByText('Du organisierst.')).toBeVisible();
  // Das Anlegen ist erledigt. Zurück geht es dorthin, wo man herkam.
  await knopf(page, 'Zurück').click();
  await expect(page).toHaveURL('/');
});

test('der Ort öffnet Google Maps, auch wenn nur ein Name angegeben ist', async ({
  page,
  browser,
  server,
}) => {
  await gruppe(page, browser, server);
  await fuelleAus(page, 'Pizza essen', 'Samstag, 10. Mai');
  await feld(page, 'Ort').fill('Pizzeria am Eck');
  await feld(page, 'Notiz').fill('Bringt Hunger mit');
  await knopf(page, 'Treffen anlegen').click();
  const ort = page.getByRole('link', { name: 'Pizzeria am Eck' });
  await expect(ort).toHaveAttribute(
    'href',
    'https://www.google.com/maps/search/?api=1&query=Pizzeria%20am%20Eck',
  );
  await expect(ort).toHaveAttribute('target', '_blank');
  await expect(page.getByText('Bringt Hunger mit')).toBeVisible();
  await page.goto('/');
  await expect(ort).toBeVisible();
  await page.goto('/chat');
  await expect(karte(page, 'Pizza essen').getByRole('link', { name: /Eck/ })).toBeVisible();

  // Ein eigener Link geht vor, und sein Name füllt den Ort.
  await fuelleAus(page, 'Zoobesuch', 'Sonntag, 11. Mai');
  await feld(page, 'Google-Maps-Link').fill('https://www.google.com/maps/place/Zoo+Berlin');
  await expect(feld(page, 'Ort')).toHaveValue('Zoo Berlin');
  await knopf(page, 'Treffen anlegen').click();
  await expect(page.getByRole('link', { name: 'Zoo Berlin' })).toHaveAttribute(
    'href',
    'https://www.google.com/maps/place/Zoo+Berlin',
  );
});

test('die Terminkarte erscheint bei allen sofort, und man antwortet direkt darauf', async ({
  page,
  browser,
  server,
}) => {
  const [tarek] = await gruppe(page, browser, server, 'Tarek');
  await tarek!.goto('/chat');
  await expect(verlauf(tarek!)).toBeVisible();
  // Am Handy lässt der Hinweis darüber der Karte sonst zu wenig Platz.
  await knopf(tarek!, 'Ich habe ihn aufbewahrt').click();
  await expect(knopf(tarek!, 'Ich habe ihn aufbewahrt')).toHaveCount(0);
  await legeAn(page, 'Pizza essen', 'Samstag, 10. Mai');

  const beiTarek = karte(tarek!, 'Pizza essen');
  await expect(beiTarek).toBeInViewport({ ratio: 1 });
  await expect(beiTarek).toContainText('Merle plant ein Treffen');
  await expect(beiTarek).toContainText('Samstag um 18:00');
  await expect(beiTarek).toContainText('Noch niemand dabei, 2\u00a0offen');

  await page.goto('/chat');
  const beiMerle = karte(page, 'Pizza essen');
  await expect(beiMerle).toContainText('Du planst ein Treffen');
  await beiMerle.getByRole('button', { name: 'Dabei', exact: true }).click();
  await expect(beiMerle).toContainText('Merle dabei, 1\u00a0offen');
  await expect(beiTarek).toContainText('Merle dabei, 1\u00a0offen');

  await beiTarek.getByRole('button', { name: 'Nicht dabei' }).click();
  await expect(beiTarek.getByRole('button', { name: 'Nicht dabei' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(beiMerle).toContainText('Merle dabei, Tarek nicht');
  await tarek!.reload();
  await expect(beiTarek).toContainText('Du bist nicht dabei');
  await expect(beiTarek.getByRole('button', { name: 'Dabei', exact: true })).toHaveCount(0);
  await tarek!.context().close();
});

test('Start zeigt den nächsten Termin mit allen Antworten und darunter die weiteren', async ({
  page,
  browser,
  server,
}) => {
  const [tarek, ida] = await gruppe(page, browser, server, 'Tarek', 'Ida');
  // Offen, bevor es etwas zu sehen gibt.
  await tarek!.goto('/');
  await expect(leer(tarek!)).toBeVisible();
  await legeAn(page, 'Grillen im Park', 'Dienstag, 17. Juni');
  await legeAn(page, 'Pizza essen', 'Samstag, 10. Mai');

  await expect(tarek!.getByRole('heading', { level: 1 })).toHaveText('Pizza essen');
  await expect(tarek!.getByText('Samstag um 18:00, noch 6 Tage')).toBeVisible();
  await expect(tarek!.getByText('Noch niemand dabei, 3\u00a0offen')).toBeVisible();
  await knopf(page, 'Dabei').click();
  await expect(tarek!.getByText('Merle dabei, 2\u00a0offen')).toBeVisible();
  await expect(tarek!.getByRole('heading', { name: 'Danach' })).toBeVisible();
  const weiterer = tarek!.getByRole('link', { name: /Grillen im Park/ });
  await expect(weiterer).toContainText('Dienstag, 18:00');
  await expect(weiterer).toContainText('Antworten');

  await ida!.goto('/');
  await knopf(ida!, 'Nicht dabei').click();
  await expect(tarek!.getByText('Merle dabei, Ida nicht, 1\u00a0offen')).toBeVisible();

  // Nach der Antwort sind die Knöpfe weg. Ändern geht auf der Terminseite.
  await knopf(tarek!, 'Dabei').click();
  await expect(tarek!.getByText('Du bist dabei.')).toBeVisible();
  await expect(tarek!.getByRole('group', { name: 'Antwort zu Pizza essen' })).toHaveCount(0);
  await tarek!.getByRole('link', { name: 'Antwort zu Pizza essen ändern' }).click();
  await expect(knopf(tarek!, 'Dabei')).toHaveAttribute('aria-pressed', 'true');
  await knopf(tarek!, 'Nicht dabei').click();
  await expect(tarek!.getByRole('heading', { name: 'Nicht dabei 2' })).toBeVisible();
  await expect(tarek!.getByRole('heading', { name: 'Antwort fehlt' })).toHaveCount(0);
  await page.goto('/');
  await expect(page.getByText('Merle dabei, Tarek und Ida nicht')).toBeVisible();
  for (const p of [tarek!, ida!]) await p.context().close();
});

test('kommt jemand dazu, fehlt überall sofort eine Antwort mehr', async ({
  page,
  browser,
  server,
}, { project }) => {
  const [tarek] = await gruppe(page, browser, server, 'Tarek');
  await legeAn(page, 'Pizza essen', 'Samstag, 10. Mai');
  await tarek!.goto('/');
  await expect(tarek!.getByText('Noch niemand dabei, 2\u00a0offen')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Antwort fehlt 2' })).toBeVisible();
  const ida = await neuesMitglied(page, browser, server, 'Ida');
  await expect(tarek!.getByText('Noch niemand dabei, 3\u00a0offen')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Antwort fehlt 3' })).toBeVisible();

  if (project.name !== 'handy') {
    await page.goto('/chat');
    const spalte = page.getByRole('complementary', { name: 'Termine' });
    await expect(spalte).toContainText('3\u00a0offen');
    const jonte = await neuesMitglied(page, browser, server, 'Jonte');
    await expect(spalte).toContainText('4\u00a0offen');
    await jonte.context().close();
  }
  for (const p of [tarek!, ida]) await p.context().close();
});

test('nur der Organisator kann absagen, und die Karte im Chat zeigt es an', async ({
  page,
  browser,
  server,
}) => {
  const [tarek] = await gruppe(page, browser, server, 'Tarek');
  await legeAn(page, 'Pizza essen', 'Samstag, 10. Mai');
  const adresse = page.url();
  await tarek!.goto(adresse);
  await expect(tarek!.getByText('Merle organisiert.')).toBeVisible();
  await expect(knopf(tarek!, 'Termin absagen')).toHaveCount(0);
  await tarek!.goto('/chat');
  await expect(karte(tarek!, 'Pizza essen')).toBeVisible();

  await knopf(page, 'Termin absagen').click();
  await knopf(page, 'Behalten').click();
  await knopf(page, 'Termin absagen').click();
  await expect(page.getByText('Für alle absagen?')).toBeVisible();
  await knopf(page, 'Termin absagen').click();
  await expect(page.getByText('Dieser Termin ist abgesagt.')).toBeVisible();
  await expect(knopf(page, 'Termin absagen')).toHaveCount(0);
  await expect(knopf(page, 'Dabei')).toHaveCount(0);

  await expect(karte(tarek!, 'Pizza essen')).toContainText('Abgesagt');
  await expect(knopf(tarek!, 'Dabei')).toHaveCount(0);
  await tarek!.goto('/');
  await expect(leer(tarek!)).toBeVisible();
  await tarek!.context().close();
});

test('am Computer stehen die Termine neben dem Chat', async ({ page, browser, server }, {
  project,
}) => {
  await gruppe(page, browser, server);
  await legeAn(page, 'Pizza essen', 'Samstag, 10. Mai');
  await legeAn(page, 'Grillen im Park', 'Dienstag, 17. Juni');
  await page.goto('/chat');
  await expect(verlauf(page)).toBeVisible();
  const spalte = page.getByRole('complementary', { name: 'Termine' });
  if (project.name === 'handy') return void (await expect(spalte).toHaveCount(0));
  await expect(spalte.getByRole('heading', { name: 'Pizza essen' })).toBeVisible();
  await expect(spalte.getByRole('link', { name: /Grillen im Park/ })).toBeVisible();
  const chat = (await verlauf(page).boundingBox())!;
  expect((await spalte.boundingBox())!.x).toBeGreaterThanOrEqual(chat.x + chat.width);
});

test('was nicht ankam, lässt sich wiederholen, ohne dass es doppelt entsteht', async ({
  page,
  browser,
  server,
}) => {
  await gruppe(page, browser, server);
  await fuelleAus(page, 'Pizza essen', 'Samstag, 10. Mai');
  // Der Server legt das Treffen an, seine Antwort geht aber verloren.
  const verloren = '**/api/termine';
  await page.route(verloren, async (r) => {
    if (r.request().method() !== 'POST') return r.fallback();
    await r.fetch();
    await r.abort();
  });
  await knopf(page, 'Treffen anlegen').click();
  await expect(page.getByRole('alert')).toContainText('nicht erreichbar');
  await page.unroute(verloren);
  await knopf(page, 'Treffen anlegen').click();
  await expect(page.getByRole('heading', { name: 'Pizza essen' })).toBeVisible();

  await knopf(page, 'Dabei').click();
  await expect(page.getByRole('heading', { name: 'Dabei 1', exact: true })).toBeVisible();
  await page.route('**/antwort', (r) => r.abort());
  await knopf(page, 'Nicht dabei').click();
  await expect(page.getByRole('alert')).toContainText('Deine Antwort ist nicht angekommen');
  await expect(knopf(page, 'Dabei')).toHaveAttribute('aria-pressed', 'true');
  await page.unroute('**/antwort');
  await knopf(page, 'Nicht dabei').click();
  await expect(page.getByRole('heading', { name: 'Nicht dabei 1' })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);

  await page.goto('/chat');
  await expect(karte(page, 'Pizza essen')).toHaveCount(1);
});

test('das neue Treffen öffnet sich, auch wenn die Termine langsam laden', async ({
  page,
  browser,
  server,
}) => {
  await gruppe(page, browser, server);
  // Die Meldung des Servers kommt an, während die App die Termine nach dem Anlegen lädt.
  await page.routeWebSocket('**/api/ws', (ws) => {
    const server = ws.connectToServer();
    server.onMessage((text) => void setTimeout(() => ws.send(text), 200));
  });
  await fuelleAus(page, 'Pizza essen', 'Samstag, 10. Mai');
  await page.route('**/api/termine', async (r) => {
    if (r.request().method() === 'GET') await new Promise((fertig) => setTimeout(fertig, 400));
    await r.continue().catch(() => {});
  });
  const gesehen: string[] = [];
  await page.exposeFunction('merke', (text: string) => void gesehen.push(text));
  await page.evaluate(() =>
    new MutationObserver(() =>
      (window as unknown as { merke: (t: string) => void }).merke(document.body.innerText),
    ).observe(document.body, { subtree: true, childList: true, characterData: true }),
  );
  await knopf(page, 'Treffen anlegen').click();
  await expect(page.getByRole('heading', { name: 'Pizza essen' })).toBeVisible();
  expect(gesehen.join('\n')).not.toMatch(/nicht erreichbar|gibt es nicht mehr/);
});

test('eine Terminkarte zählt als ungelesen, bis man sie sieht', async ({
  page,
  browser,
  server,
}) => {
  const [ida] = await gruppe(page, browser, server, 'Ida');
  // Sonst verdeckt der Code am Handy einen Teil des Chats.
  await knopf(page, 'Ich habe ihn aufbewahrt').click();
  await legeAn(ida!, 'Pizza essen', 'Samstag, 10. Mai');
  await expect(page).toHaveTitle('(1) Club der Poeten');

  // Die Karte ist da, ihr Termin aber noch nicht. Dann ist sie nicht zu sehen und nicht gelesen.
  await page.route('**/api/termine', (r) => r.fulfill({ json: [] }));
  await page.goto('/chat');
  await expect(verlauf(page)).toBeVisible();
  await page.waitForTimeout(500);
  await expect(karte(page, 'Pizza essen')).toHaveCount(0);
  await expect(page).toHaveTitle('(1) Club der Poeten');

  await page.unroute('**/api/termine');
  await server.stelleUhr(HEUTE);
  await expect(karte(page, 'Pizza essen')).toBeVisible();
  await expect(verlauf(page).getByText('1 neue Nachricht')).toBeVisible();
  await expect(page).toHaveTitle('Club der Poeten');
  await ida!.context().close();
});
