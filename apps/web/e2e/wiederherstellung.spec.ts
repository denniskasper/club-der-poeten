import type { Browser, Page } from '@playwright/test';
import { expect, GAST, test } from './hilfe';

// Zwei Geräte, und jedes meldet sich erst an.
test.describe.configure({ timeout: 60_000 });

const CODE = /(?:[0-9A-Z]{4}-){5}[0-9A-Z]{4}/;
const karte = (page: Page) => page.getByRole('region', { name: 'Wiederherstellungscode' });
const verlauf = (page: Page) => page.getByRole('log', { name: 'Chat' });
const feld = (page: Page) => page.getByRole('textbox', { name: 'Wiederherstellungscode' });

async function liesCode(page: Page) {
  const code = karte(page).getByTestId('code');
  await expect(code).toHaveText(CODE);
  return (await code.textContent())!;
}

async function schreibe(page: Page, text: string) {
  await page.getByRole('textbox', { name: 'Nachricht' }).fill(text);
  await page.getByRole('button', { name: 'Senden' }).click();
  await expect(verlauf(page).getByText(text)).toBeVisible();
}

/** Merle meldet sich ohne ihr altes Gerät an. */
async function neuesGeraet(
  browser: Browser,
  server: { codeAn: (email: string) => Promise<string> },
) {
  const neu = await (await browser.newContext(GAST)).newPage();
  await neu.goto('/chat');
  await neu.getByRole('textbox', { name: 'E-Mail-Adresse' }).fill('merle@example.org');
  await neu.getByRole('button', { name: 'Code schicken' }).click();
  await expect(neu.getByRole('heading', { name: 'Gib den Code ein' })).toBeVisible();
  const code = await server.codeAn('merle@example.org');
  await neu.getByRole('textbox', { name: 'Code' }).fill(code);
  await neu.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await expect(neu.getByRole('heading', { name: 'noch nicht lesen' })).toBeVisible();
  return neu;
}

async function gibEin(page: Page, code: string) {
  await feld(page).fill(code);
  await page.getByRole('button', { name: 'Gerät freischalten' }).click();
}

test('mit Anmeldung und Code sind auf einem neuen Gerät alle Nachrichten lesbar', async ({
  page,
  browser,
  server,
}) => {
  const verschickt: string[] = [];
  const belausche = (p: Page) =>
    p.on('request', (a) =>
      verschickt.push(a.url(), a.postData() ?? '', JSON.stringify(a.headers())),
    );
  belausche(page);
  await page.goto('/chat');
  // Nach dem ersten Zugang steht der Code von selbst da, bis er aufbewahrt ist.
  await expect(karte(page)).toContainText('Bewahre deinen Wiederherstellungscode auf');
  const code = await liesCode(page);
  await page.reload();
  expect(await liesCode(page)).toBe(code);
  await schreibe(page, 'Die alte Nachricht');
  await karte(page).getByRole('button', { name: 'Ich habe ihn aufbewahrt' }).click();
  await expect(karte(page)).toHaveCount(0);
  await page.reload();
  await expect(verlauf(page).getByText('Die alte Nachricht')).toBeVisible();
  await expect(karte(page)).toHaveCount(0);

  const neu = await neuesGeraet(browser, server);
  belausche(neu);
  await neu.getByRole('link', { name: 'Wiederherstellungscode eingeben' }).click();
  await gibEin(neu, code.toLowerCase().replaceAll('-', ' '));
  await expect(neu).toHaveURL('/chat');
  await expect(verlauf(neu).getByText('Die alte Nachricht')).toBeVisible();
  await schreibe(neu, 'Wieder da');
  await expect(verlauf(page).getByText('Wieder da')).toBeVisible();
  // Merle hat ihren Code schon, das neue Gerät drängt ihr keinen weiteren auf.
  await neu.reload();
  await expect(verlauf(neu).getByText('Wieder da')).toBeVisible();
  await expect(karte(neu)).toHaveCount(0);

  const alles = verschickt.join('\n').toUpperCase();
  expect(alles).toContain('/API/WIEDERHERSTELLUNG');
  for (const wort of [code, code.replaceAll('-', ''), code.replaceAll('-', ' ')])
    expect(alles.includes(wort)).toBe(false);
  await neu.context().close();
});

test('ein neuer Code aus dem Profil macht den alten ungültig', async ({
  page,
  browser,
  server,
}) => {
  await page.goto('/');
  const alt = await liesCode(page);
  await karte(page).getByRole('button', { name: 'Ich habe ihn aufbewahrt' }).click();
  await page.goto('/profil');
  await page.getByRole('link', { name: 'Wiederherstellungscode' }).click();
  await expect(page.getByText('Der bisherige gilt dann nicht mehr')).toBeVisible();
  await expect(karte(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Neuen Code erstellen' }).click();
  const frisch = await liesCode(page);
  expect(frisch).not.toBe(alt);

  const neu = await neuesGeraet(browser, server);
  await neu.goto('/wiederherstellung');
  await gibEin(neu, alt);
  await expect(neu.getByRole('alert')).toContainText('Dieser Code gilt nicht');
  await gibEin(neu, frisch);
  await expect(verlauf(neu)).toBeVisible();
  await neu.context().close();
});

test('einen veralteten Code ersetzt die App von selbst und zeigt den neuen', async ({ page }) => {
  await page.goto('/');
  const alt = await liesCode(page);
  await karte(page).getByRole('button', { name: 'Ich habe ihn aufbewahrt' }).click();
  await expect(karte(page)).toHaveCount(0);
  // So antwortet der Server bei einem Code aus der Zeit, als es nur einen Schlüssel gab.
  await page.route(
    '**/api/wiederherstellung',
    async (r) => {
      const antwort = await r.fetch();
      await r.fulfill({ json: { ...(await antwort.json()), veraltet: true } });
    },
    { times: 1 },
  );
  await page.reload();
  expect(await liesCode(page)).not.toBe(alt);
});

test('Tippfehler werden erkannt, bevor der Code geprüft wird', async ({
  page,
  browser,
  server,
}) => {
  await page.goto('/');
  const code = await liesCode(page);
  const neu = await neuesGeraet(browser, server);
  await neu.goto('/wiederherstellung');
  await gibEin(neu, code.slice(0, -1));
  await expect(neu.getByRole('alert')).toContainText('24 Zeichen, hier sind es 23');
  const falsch = code.slice(0, 10) + (code[10] === 'A' ? 'B' : 'A') + code.slice(11);
  await gibEin(neu, falsch);
  await expect(neu.getByRole('alert')).toContainText('Im dritten Block stimmt etwas nicht');
  await expect(feld(neu)).toHaveValue(falsch);
  // Ohne Server liegt es nicht am Code.
  await neu.route('**/api/wiederherstellung', (r) => r.abort());
  await gibEin(neu, code);
  await expect(neu.getByRole('alert')).toContainText('Der Server ist nicht erreichbar');
  await neu.unroute('**/api/wiederherstellung');
  await gibEin(neu, code);
  await expect(verlauf(neu)).toBeVisible();
  await neu.context().close();
});

test('geht beim Erstellen die Antwort verloren, steht trotzdem der gültige Code da', async ({
  page,
  browser,
  server,
}) => {
  await page.route(
    '**/api/wiederherstellung',
    async (r) => {
      if (r.request().method() !== 'PUT') return r.fallback();
      await r.fetch();
      await r.abort();
    },
    { times: 3 },
  );
  await page.goto('/');
  const code = await liesCode(page);
  const neu = await neuesGeraet(browser, server);
  await neu.goto('/wiederherstellung');
  await gibEin(neu, code);
  await expect(verlauf(neu)).toBeVisible();
  await neu.context().close();
});

test('wer den alten Code abhakt, während der neue entsteht, bekommt den neuen noch zu sehen', async ({
  page,
}) => {
  await page.goto('/wiederherstellung');
  const alt = await liesCode(page);
  let weiter = () => {};
  const angehalten = new Promise<void>((fertig) => (weiter = fertig));
  let angekommen = () => {};
  const gespeichert = new Promise<void>((fertig) => (angekommen = fertig));
  await page.route('**/api/wiederherstellung', async (r) => {
    if (r.request().method() !== 'PUT') return r.fallback();
    const antwort = await r.fetch();
    angekommen();
    await angehalten;
    await r.fulfill({ response: antwort });
  });
  await page.getByRole('button', { name: 'Neuen Code erstellen' }).click();
  await gespeichert;
  await karte(page).getByRole('button', { name: 'Ich habe ihn aufbewahrt' }).click();
  // Sonst liest der Test vielleicht noch den alten.
  await expect(karte(page)).toHaveCount(0);
  weiter();
  await expect(karte(page)).toBeVisible();
  expect(await liesCode(page)).not.toBe(alt);
});

test('geht beim neuen Code nur die Antwort verloren, meldet die App keinen Fehler', async ({
  page,
}) => {
  await page.goto('/wiederherstellung');
  const alt = await liesCode(page);
  await page.route('**/api/wiederherstellung', async (r) => {
    if (r.request().method() !== 'PUT') return r.fallback();
    await r.fetch();
    await r.abort();
  });
  const knopf = page.getByRole('button', { name: 'Neuen Code erstellen' });
  await knopf.click();
  await expect(karte(page).getByTestId('code')).not.toHaveText(alt);
  await expect(knopf).toBeEnabled();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('der Code lässt sich kopieren', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  const code = await liesCode(page);
  await karte(page).getByRole('button', { name: 'Kopieren' }).click();
  await expect(karte(page).getByRole('button', { name: 'Kopiert' })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(code);
});
