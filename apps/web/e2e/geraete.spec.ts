import type { Browser, Page } from '@playwright/test';
import { expect, GAST, test } from './hilfe';

// Hier spielen bis zu vier Geräte mit, und jedes meldet sich erst an.
test.describe.configure({ timeout: 120_000 });

type Server = { codeAn: (email: string) => Promise<string> };

const verlauf = (page: Page) => page.getByRole('log', { name: 'Chat' });
const geraete = (page: Page) =>
  page.getByRole('list', { name: 'Deine Geräte' }).getByRole('listitem');
const anmelden = (page: Page) => page.getByRole('heading', { name: 'Club der Poeten' });

async function schreibe(page: Page, text: string) {
  await page.getByRole('textbox', { name: 'Nachricht' }).fill(text);
  await page.getByRole('button', { name: 'Senden' }).click();
  await expect(page.getByRole('textbox', { name: 'Nachricht' })).toHaveValue('');
  await expect(verlauf(page).getByText(text)).toBeVisible();
}

async function reagiere(page: Page, text: string, emoji: string) {
  await verlauf(page).getByRole('button', { name: text, exact: true }).click();
  await page.getByRole('button', { name: `Mit ${emoji} reagieren` }).click();
}
const reaktion = (page: Page, name: string) => verlauf(page).getByRole('button', { name });

async function gibEmailUndCode(page: Page, server: Server, email: string, knopf: string) {
  await page.getByRole('textbox', { name: 'E-Mail-Adresse' }).fill(email);
  await page.getByRole('button', { name: 'Code schicken' }).click();
  await expect(page.getByRole('heading', { name: 'Gib den Code ein' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Code' }).fill(await server.codeAn(email));
  await page.getByRole('button', { name: knopf, exact: true }).click();
}

async function liesCode(page: Page) {
  await page.goto('/wiederherstellung');
  const code = page.getByTestId('code');
  await expect(code).toHaveText(/(\w{4}-){5}\w{4}/);
  return (await code.textContent())!;
}

/** Meldet sich auf einem neuen Gerät an und schaltet es mit dem Wiederherstellungscode frei. */
async function mitCode(browser: Browser, server: Server, email: string, code: string) {
  const neu = await (await browser.newContext(GAST)).newPage();
  await neu.goto('/wiederherstellung');
  await gibEmailUndCode(neu, server, email, 'Anmelden');
  await neu.getByRole('textbox', { name: 'Wiederherstellungscode' }).fill(code);
  await neu.getByRole('button', { name: 'Gerät freischalten' }).click();
  await expect(verlauf(neu)).toBeVisible();
  return neu;
}

/** Tarek tritt bei und scannt den Code von Merles Bildschirm. */
async function tarekTrittBei(page: Page, browser: Browser, server: Server) {
  await page.goto('/einladen');
  await page.getByRole('button', { name: 'Einladungslink erstellen' }).click();
  const link = await page.getByRole('textbox', { name: 'Einladungslink' }).inputValue();
  await page.goto('/geraet');
  const qr = page.getByRole('img', { name: 'QR-Code' });
  await expect(qr).toBeVisible();
  const bild = `data:image/png;base64,${(await qr.screenshot()).toString('base64')}`;

  const tarek = await (await browser.newContext(GAST)).newPage();
  await tarek.addInitScript((src) => {
    navigator.mediaDevices.getUserMedia = async () => {
      const leinwand = Object.assign(document.createElement('canvas'), { width: 640, height: 480 });
      const stift = leinwand.getContext('2d')!;
      const code = Object.assign(new Image(), { src });
      await code.decode();
      const strom = leinwand.captureStream(10);
      const zeichne = () => {
        stift.fillStyle = '#777';
        stift.fillRect(0, 0, 640, 480);
        stift.drawImage(code, 140, 60, 360, 360);
        if (strom.active) setTimeout(zeichne, 100);
      };
      zeichne();
      return strom;
    };
  }, bild);
  await tarek.goto(link);
  await tarek.getByRole('textbox', { name: 'Dein Name' }).fill('Tarek');
  await gibEmailUndCode(tarek, server, 'tarek@example.org', 'Beitreten');
  await expect(tarek.getByRole('link', { name: 'Profil von Tarek' })).toBeVisible();
  // Das Gerät ist erst dann ganz dabei, wenn es auch künftige Schlüssel bekommt.
  const dabei = tarek.waitForResponse('**/api/schluessel/ausweis');
  await tarek.goto('/geraet');
  await expect(tarek).toHaveURL('/chat');
  await expect(verlauf(tarek)).toBeVisible();
  expect((await dabei).status()).toBe(204);
  return tarek;
}

test('ein abgemeldetes Gerät ist sofort draußen, und alle anderen schreiben ohne neuen Code weiter', async ({
  page,
  browser,
  server,
}) => {
  const code = await liesCode(page);
  let tarek = await tarekTrittBei(page, browser, server);
  const verloren = await mitCode(browser, server, 'merle@example.org', code);
  await schreibe(verloren, 'Vom alten Handy');
  // Tarek ist nicht da, wenn es passiert.
  const beiTarek = tarek.context();
  await tarek.close();

  await page.goto('/profil');
  await expect(geraete(page)).toHaveCount(2);
  await expect(geraete(page).nth(0)).toContainText(/(Chrome auf \w+).*gerade eben.*Dieses Gerät/s);
  await expect(geraete(page).nth(1)).toContainText(/Zuletzt benutzt: Heute, \d\d:\d\d/);
  await expect(geraete(page).nth(1)).not.toContainText('Dieses Gerät');
  await geraete(page).nth(1).getByRole('button', { name: 'abmelden' }).click();
  const frage = page.getByRole('group', { name: /abmelden$/ });
  await expect(frage).toContainText('Einladungslinks werden ungültig');
  await expect(frage).toContainText('Wiederherstellungscode gilt dann nicht mehr');
  await page.getByRole('button', { name: 'Abbrechen' }).click();
  await expect(geraete(page)).toHaveCount(2);
  await geraete(page).nth(1).getByRole('button', { name: 'abmelden' }).click();
  await page.getByRole('button', { name: 'Gerät abmelden' }).click();
  await expect(geraete(page)).toHaveCount(1);
  await expect(page.getByText('Dein alter Wiederherstellungscode gilt nicht mehr')).toBeVisible();
  const karte = page.getByRole('region', { name: 'Wiederherstellungscode' });
  await expect(karte).toContainText('Der alte gilt nicht mehr.');
  const neuerCode = (await karte.getByTestId('code').textContent())!;
  expect(neuerCode).not.toBe(code);
  // Dort ist die App offen, und niemand lädt sie neu.
  await expect(anmelden(verloren)).toBeVisible();
  await expect(verloren.getByText('Vom alten Handy')).toHaveCount(0);

  await page.goto('/chat');
  await expect(verlauf(page).getByText('Vom alten Handy')).toBeVisible();
  const gesendet = page.waitForRequest(
    (r) => r.url().endsWith('/api/nachrichten') && r.method() === 'POST',
  );
  await schreibe(page, 'Handy ist weg');
  expect((await gesendet).postDataJSON().inhalt.version).toBe(2);

  tarek = await beiTarek.newPage();
  await tarek.goto('/chat');
  for (const text of ['Vom alten Handy', 'Handy ist weg'])
    await expect(verlauf(tarek).getByText(text)).toBeVisible();
  await schreibe(tarek, 'Oh nein');
  await expect(verlauf(page).getByText('Oh nein')).toBeVisible();

  // Wer das Handy findet und an die E-Mails kommt, liest mit dem alten Schlüssel trotzdem nichts.
  await verloren.goto('/chat');
  await gibEmailUndCode(verloren, server, 'merle@example.org', 'Anmelden');
  await expect(
    verloren.getByRole('heading', { name: 'Dieses Gerät kann den Chat noch nicht lesen' }),
  ).toBeVisible();
  // Auch der alte Wiederherstellungscode hilft dort nicht.
  await verloren.goto('/wiederherstellung');
  await verloren.getByRole('textbox', { name: 'Wiederherstellungscode' }).fill(code);
  await verloren.getByRole('button', { name: 'Gerät freischalten' }).click();
  await expect(verloren.getByRole('alert')).toContainText('Dieser Code gilt nicht');
  const ersatz = await mitCode(browser, server, 'merle@example.org', neuerCode);
  for (const text of ['Vom alten Handy', 'Handy ist weg', 'Oh nein'])
    await expect(verlauf(ersatz).getByText(text)).toBeVisible();
  await schreibe(ersatz, 'Neues Handy');
  await expect(verlauf(tarek).getByText('Neues Handy')).toBeVisible();
  for (const p of [verloren, tarek, ersatz]) await p.context().close();
});

test('ohne eigenen Zugang lässt das Abmelden den Wiederherstellungscode gültig', async ({
  page,
  browser,
  server,
}) => {
  const code = await liesCode(page);
  await page.goto('/einladen');
  await page.getByRole('button', { name: 'Einladungslink erstellen' }).click();
  const link = await page.getByRole('textbox', { name: 'Einladungslink' }).inputValue();

  const neu = await (await browser.newContext(GAST)).newPage();
  await neu.goto('/profil');
  await gibEmailUndCode(neu, server, 'merle@example.org', 'Anmelden');
  await geraete(neu).nth(1).getByRole('button', { name: 'abmelden' }).click();
  await expect(neu.getByText('Dein Wiederherstellungscode gilt weiter')).toBeVisible();
  await neu.getByRole('button', { name: 'Gerät abmelden' }).click();
  await expect(anmelden(page)).toBeVisible();
  await expect(neu.getByText('Das Gerät ist abgemeldet.')).toContainText('einen neuen');
  await expect(neu.getByRole('region', { name: 'Wiederherstellungscode' })).toHaveCount(0);

  await neu.goto('/wiederherstellung');
  await neu.getByRole('textbox', { name: 'Wiederherstellungscode' }).fill(code);
  await neu.getByRole('button', { name: 'Gerät freischalten' }).click();
  await expect(verlauf(neu)).toBeVisible();
  // Ein Link vom verlorenen Gerät lässt niemanden mehr herein.
  await page.goto(link);
  await expect(page.getByRole('textbox', { name: 'Dein Name' })).toHaveCount(0);
  await expect(page.getByText('zurückgezogen')).toBeVisible();
  await neu.context().close();
});

test('kommt beim Abmelden ein neues Gerät dazwischen, versucht die App es noch einmal', async ({
  page,
  browser,
  server,
}) => {
  const code = await liesCode(page);
  const verloren = await mitCode(browser, server, 'merle@example.org', code);
  await page.goto('/profil');
  await expect(geraete(page)).toHaveCount(2);
  await page.route(
    '**/api/geraete/*',
    (r) => r.fulfill({ status: 409, json: { fehler: 'Inzwischen hat sich etwas geändert' } }),
    { times: 1 },
  );
  await geraete(page).nth(1).getByRole('button', { name: 'abmelden' }).click();
  await page.getByRole('button', { name: 'Gerät abmelden' }).click();
  await expect(anmelden(verloren)).toBeVisible();
  const neuerCode = (await page.getByTestId('code').textContent())!;
  expect(neuerCode).not.toBe(code);

  // Geht nur die Antwort verloren, steht trotzdem der gültige Code da.
  const zweites = await mitCode(browser, server, 'merle@example.org', neuerCode);
  await expect(geraete(page)).toHaveCount(2);
  await page.route(
    '**/api/geraete/*',
    async (r) => {
      await r.fetch();
      await r.abort();
    },
    { times: 1 },
  );
  await geraete(page).nth(1).getByRole('button', { name: 'abmelden' }).click();
  await page.getByRole('button', { name: 'Gerät abmelden' }).click();
  await expect(geraete(page)).toHaveCount(1);
  await expect(anmelden(zweites)).toBeVisible();
  await expect(page.getByTestId('code')).not.toHaveText(neuerCode);
  const gueltig = (await page.getByTestId('code').textContent())!;
  const drittes = await mitCode(browser, server, 'merle@example.org', gueltig);
  for (const p of [verloren, zweites, drittes]) await p.context().close();
});

test('wer die Gruppe verlässt, wird vorher gefragt und bleibt für die anderen sichtbar', async ({
  page,
  browser,
  server,
}) => {
  const tarek = await tarekTrittBei(page, browser, server);
  await schreibe(tarek, 'Ich ziehe weg');
  await page.goto('/chat');
  await expect(verlauf(page).getByText('Ich ziehe weg')).toBeVisible();
  await reagiere(tarek, 'Ich ziehe weg', '👍');
  await expect(reaktion(page, '👍 von Tarek')).toBeVisible();
  await reagiere(page, 'Ich ziehe weg', '😮');
  await expect(reaktion(page, '😮 von Merle')).toBeVisible();

  await tarek.goto('/profil');
  await tarek.getByRole('button', { name: 'Gruppe verlassen' }).click();
  await expect(tarek.getByText('bleiben für die anderen sichtbar')).toBeVisible();
  await tarek.getByRole('button', { name: 'Abbrechen' }).click();
  await expect(tarek.getByText('bleiben für die anderen sichtbar')).toHaveCount(0);
  await tarek.getByRole('button', { name: 'Gruppe verlassen' }).click();
  await tarek.getByRole('button', { name: 'Ja, Gruppe verlassen' }).click();
  await expect(anmelden(tarek)).toBeVisible();
  // Die App lädt danach von selbst neu. Ein Aufruf im selben Moment käme ihr in die Quere.
  await expect(tarek).toHaveURL('/');
  await tarek.goto('/chat');
  await expect(anmelden(tarek)).toBeVisible();

  // Bei Merle ist nichts verloren, und Neues entsteht mit einem neuen Schlüssel.
  await expect(verlauf(page).getByText('Ich ziehe weg')).toBeVisible();
  const gesendet = page.waitForResponse(
    (r) => r.url().endsWith('/api/nachrichten') && r.status() === 201,
  );
  await schreibe(page, 'Schade');
  expect((await gesendet).request().postDataJSON().inhalt.version).toBe(2);
  // Die Reaktion von vorher geht dabei nicht verloren.
  const reagiert = page.waitForResponse((r) => r.url().endsWith('/reaktion') && r.ok());
  await reagiere(page, 'Ich ziehe weg', '❤️');
  expect((await reagiert).request().postDataJSON().inhalt.version).toBe(2);
  await page.reload();
  for (const name of ['👍 von Tarek', '😮 von Merle', '❤️ von Merle'])
    await expect(reaktion(page, name)).toBeVisible();
  await expect(verlauf(page).getByText('Tarek', { exact: true })).toBeVisible();
  await expect(verlauf(page).getByText('Schade')).toBeVisible();
  await tarek.context().close();
});

test('allein kann niemand die Gruppe verlassen', async ({ page }) => {
  await page.goto('/chat');
  await expect(verlauf(page)).toBeVisible();
  await page.goto('/profil');
  await page.getByRole('button', { name: 'Gruppe verlassen' }).click();
  await page.getByRole('button', { name: 'Ja, Gruppe verlassen' }).click();
  await expect(page.getByRole('alert')).toContainText('noch niemand den Chat lesen');
  await page.goto('/chat');
  await expect(verlauf(page)).toBeVisible();
});
