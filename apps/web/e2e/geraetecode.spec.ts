import type { Browser, Page } from '@playwright/test';
import { neuesMitglied } from './gruppe';
import { expect, GAST, test } from './hilfe';
import { fotografiere, halteVor, kameraAn, liesQr, qrCode, simuliereKamera } from './kamera';

// Hier spielen bis zu drei Geräte mit.
test.describe.configure({ timeout: 90_000 });
// Was eine Seite über den Service Worker holt, sieht `page.route` nicht immer.
test.use({ serviceWorkers: 'block' });

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';

const verlauf = (page: Page) => page.getByRole('log', { name: 'Chat' });
const anmelden = (page: Page) => page.getByRole('heading', { name: 'Club der Poeten' });
const drin = (page: Page) => page.getByRole('link', { name: 'Chat' });
const geraete = (page: Page) =>
  page.getByRole('list', { name: 'Deine Geräte' }).getByRole('listitem');

async function schreibe(page: Page, text: string) {
  await page.getByRole('textbox', { name: 'Nachricht' }).fill(text);
  await page.getByRole('button', { name: 'Senden' }).click();
  await expect(verlauf(page).getByText(text)).toBeVisible();
  // Bis dahin liegt sie im Speicher des Geräts, und `neuesMitglied` nähme sie mit.
  await expect(verlauf(page).getByText('Wird gesendet')).toHaveCount(0);
}

/** Ein Gerät ohne Anmeldung, dessen Kamera schon läuft. */
async function scannendes(browser: Browser) {
  const neu = await (await browser.newContext({ ...GAST, userAgent: IPHONE })).newPage();
  await simuliereKamera(neu);
  await neu.goto('/');
  await neu.getByRole('button', { name: 'Mit QR-Code anmelden' }).click();
  await expect(neu.getByRole('heading', { name: 'Halte die Kamera auf den Code' })).toBeVisible();
  await expect(neu.getByLabel('Kamerabild')).toBeVisible();
  return neu;
}

async function zeigeCode(page: Page, fuer: 'Mein neues Gerät' | 'Anderes Mitglied') {
  await page.goto('/profil');
  await page.getByRole('link', { name: 'Gerät hinzufügen' }).click();
  await expect(page.getByRole('heading', { name: 'Wem gehört das neue Gerät?' })).toBeVisible();
  await expect(qrCode(page)).toHaveCount(0);
  await page.getByRole('link', { name: fuer }).click();
  await expect(qrCode(page)).toBeVisible();
  return fotografiere(qrCode(page));
}

test('ein eigenes Gerät ist nach dem Scannen angemeldet und liest alles, ohne E-Mail', async ({
  page,
  browser,
  server,
}) => {
  await page.goto('/chat');
  await schreibe(page, 'Von früher');
  const tarek = await neuesMitglied(page, browser, server, 'Tarek');

  const neu = await scannendes(browser);
  const verschickt: string[] = [];
  for (const p of [page, neu])
    p.on('request', (a) =>
      verschickt.push(a.url(), a.postData() ?? '', JSON.stringify(a.headers())),
    );
  const bild = await zeigeCode(page, 'Mein neues Gerät');
  await expect(page.getByText('Wer ihn scannt, ist als du angemeldet.')).toBeVisible();
  const ausweis = neu.waitForResponse('**/api/schluessel/ausweis');
  await halteVor(neu, bild);
  await expect(drin(neu)).toBeVisible();
  expect(await kameraAn(neu)).toBe(false);
  expect((await ausweis).status()).toBe(204);

  // Das zeigende Gerät erfährt es, ohne neu zu laden, und zeigt keinen Code mehr.
  await expect(
    page.getByRole('heading', { name: 'Dein neues Gerät ist angemeldet' }),
  ).toBeVisible();
  await expect(page.getByText('Safari auf iPhone')).toBeVisible();
  await expect(qrCode(page)).toHaveCount(0);

  await neu.getByRole('link', { name: 'Chat' }).click();
  await expect(verlauf(neu).getByText('Von früher')).toBeVisible();

  // Meldet sich jemand ab, bekommt auch dieses Gerät den nächsten Schlüssel von selbst.
  await tarek.request.delete(`${new URL(page.url()).origin}/api/sitzung`);
  await page.goto('/chat');
  const gesendet = page.waitForResponse(
    (r) => r.url().endsWith('/api/nachrichten') && r.status() === 201,
  );
  await schreibe(page, 'Ganz neu');
  expect((await gesendet).request().postDataJSON().inhalt.version).toBe(2);
  await expect(verlauf(neu).getByText('Ganz neu')).toBeVisible();
  await schreibe(neu, 'Vom neuen Handy');
  await expect(verlauf(page).getByText('Vom neuen Handy')).toBeVisible();

  // Der Schlüssel hat dabei kein Gerät lesbar verlassen, auch nicht in einer Adresse.
  const [, , schluessel, anmeldung] = (await liesQr(page, bild)).split('.');
  expect(schluessel).toHaveLength(43);
  const alles = verschickt.join('\n');
  expect(alles.includes(schluessel!)).toBe(false);
  expect(alles.includes(anmeldung!)).toBe(true);
  expect(
    verschickt
      .filter((v) => /^https?:/.test(v))
      .join()
      .includes(anmeldung!),
  ).toBe(false);

  await page.goto('/profil');
  await expect(geraete(page)).toHaveCount(2);
  await page.getByRole('button', { name: 'Safari auf iPhone abmelden' }).click();
  await page.getByRole('button', { name: 'Gerät abmelden' }).click();
  await expect(anmelden(neu)).toBeVisible();
  for (const p of [neu, tarek]) await p.context().close();
});

test('der Code für ein anderes Mitglied meldet niemanden an', async ({ page, browser }) => {
  const neu = await scannendes(browser);
  await halteVor(neu, await zeigeCode(page, 'Anderes Mitglied'));
  await expect(neu.getByRole('alert')).toContainText('Melde dich zuerst per E-Mail an');
  await neu.getByRole('button', { name: 'Mit E-Mail anmelden' }).click();
  await expect(neu.getByRole('textbox', { name: 'E-Mail-Adresse' })).toBeVisible();
  expect(await kameraAn(neu)).toBe(false);
  await neu.context().close();
});

test('ein schon angemeldetes Gerät schaltet sich damit frei und bleibt bei seinem Mitglied', async ({
  page,
  browser,
  server,
}) => {
  await page.goto('/chat');
  await schreibe(page, 'Von früher');
  await (await neuesMitglied(page, browser, server, 'Tarek')).context().close();

  for (const name of ['Merle', 'Tarek']) {
    const neu = await (await browser.newContext(GAST)).newPage();
    await simuliereKamera(neu);
    let anmeldungen = 0;
    neu.on('request', (r) => void (r.url().endsWith('/api/sitzung/geraetecode') && anmeldungen++));
    await neu.goto('/geraet');
    const email = `${name.toLowerCase()}@example.org`;
    await neu.getByRole('textbox', { name: 'E-Mail-Adresse' }).fill(email);
    await neu.getByRole('button', { name: 'Code schicken' }).click();
    await expect(neu.getByRole('heading', { name: 'Gib den Code ein' })).toBeVisible();
    await neu.getByRole('textbox', { name: 'Code' }).fill(await server.codeAn(email));
    await neu.getByRole('button', { name: 'Anmelden', exact: true }).click();
    await expect(neu.getByLabel('Kamerabild')).toBeVisible();

    await halteVor(neu, await zeigeCode(page, 'Mein neues Gerät'));
    await expect(verlauf(neu).getByText('Von früher')).toBeVisible();
    await neu.goto('/profil');
    await expect(neu.getByText(email)).toBeVisible();
    expect(anmeldungen).toBe(0);
    await neu.context().close();
  }
});

test('ohne Kamera nennt die Anmeldeseite den Weg per E-Mail', async ({ browser }) => {
  for (const [meldung, ohneKamera] of [
    [
      'Keine Kamera gefunden',
      () => {
        navigator.mediaDevices.getUserMedia = async () => {
          throw new DOMException('', 'NotFoundError');
        };
      },
    ],
    [
      'Dieser Browser kann nicht scannen',
      () => Object.defineProperty(navigator, 'mediaDevices', { value: undefined }),
    ],
  ] as const) {
    const neu = await (await browser.newContext(GAST)).newPage();
    await neu.addInitScript(ohneKamera);
    await neu.goto('/');
    await neu.getByRole('button', { name: 'Mit QR-Code anmelden' }).click();
    await expect(neu.getByRole('alert')).toContainText(meldung);
    await expect(neu.getByRole('alert')).toContainText('melde dich per E-Mail an');
    await neu.getByRole('button', { name: 'Mit E-Mail anmelden' }).click();
    await expect(neu.getByRole('textbox', { name: 'E-Mail-Adresse' })).toBeVisible();
    await neu.context().close();
  }
});

test('ein neuer Code und das Schließen der Seite machen den bisherigen ungültig', async ({
  page,
  browser,
}) => {
  const neu = await scannendes(browser);
  let versuche = 0;
  neu.on('request', (r) => void (r.url().endsWith('/api/sitzung/geraetecode') && versuche++));
  const ungueltig = neu.getByRole('alert').filter({ hasText: 'gilt nicht mehr' });

  const geschlossen = page.waitForResponse((r) => r.request().method() === 'DELETE');
  const erster = await zeigeCode(page, 'Mein neues Gerät');
  await page.getByRole('button', { name: 'Zurück' }).click();
  expect((await geschlossen).status()).toBe(204);
  await halteVor(neu, erster);
  await expect(ungueltig).toBeVisible();
  // Die Kamera sieht denselben Code weiter, aber der Server hört nur einmal davon.
  await neu.waitForTimeout(2500);
  expect(versuche).toBe(1);

  // Auch wenn das Fenster zugeht. Ein zweites eigenes Fenster ist noch da.
  const fenster = await page.context().newPage();
  const zweiter = await zeigeCode(fenster, 'Mein neues Gerät');
  await fenster.close({ runBeforeUnload: true });
  await expect.poll(() => fenster.isClosed()).toBe(true);
  // Die Meldung zum ersten steht noch da, deshalb zählt die Antwort des Servers.
  const antwort = neu.waitForResponse('**/api/sitzung/geraetecode');
  await halteVor(neu, zweiter);
  expect((await antwort).status()).toBe(410);
  await expect(ungueltig).toBeVisible();

  // Mit dem nächsten klappt es ohne Umweg.
  await halteVor(neu, await zeigeCode(page, 'Mein neues Gerät'));
  await expect(drin(neu)).toBeVisible();
  await neu.context().close();
});

test('zeigt ein anderes eigenes Gerät einen Code, verschwindet der bisherige', async ({ page }) => {
  await zeigeCode(page, 'Mein neues Gerät');
  const zweites = await page.context().newPage();
  await zeigeCode(zweites, 'Mein neues Gerät');
  await expect(qrCode(page)).toHaveCount(0);
  await expect(page.getByText('Der Code ist ausgeblendet.')).toBeVisible();
  await page.getByRole('button', { name: 'Neuen Code zeigen' }).click();
  await expect(qrCode(page)).toBeVisible();
  await expect(qrCode(zweites)).toHaveCount(0);
});

test('der Code für das eigene Gerät verschwindet nach 60 Sekunden', async ({ page }) => {
  await page.clock.install();
  await page.goto('/geraet?fuer=mich');
  await expect(qrCode(page)).toBeVisible();
  await page.clock.runFor(55_000);
  await expect(qrCode(page)).toBeVisible();
  await page.clock.runFor(6_000);
  await expect(qrCode(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Neuen Code zeigen' }).click();
  await expect(qrCode(page)).toBeVisible();
});

test('ohne Server sagen beide Geräte, was los ist', async ({ page, browser, server }) => {
  const neu = await scannendes(browser);
  const bild = await zeigeCode(page, 'Mein neues Gerät');
  await page.getByRole('button', { name: 'Zurück' }).click();
  await expect(page.getByRole('link', { name: 'Mein neues Gerät' })).toBeVisible();
  await server.stoppe();
  await page.getByRole('link', { name: 'Mein neues Gerät' }).click();
  await expect(page.getByRole('alert')).toContainText('nicht erreichbar');
  await expect(page.getByRole('button', { name: 'Noch einmal versuchen' })).toBeVisible();
  await halteVor(neu, bild);
  await expect(neu.getByRole('alert')).toContainText('nicht erreichbar');
  await neu.context().close();
});
