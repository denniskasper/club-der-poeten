import type { Browser, Page, Response } from '@playwright/test';
import { bilddatei, waehleBild } from './bild';
import { neuesMitglied } from './gruppe';
import { expect, GAST, test } from './hilfe';

// Was nach einem neuen Schlüssel oder einem Austritt in den anderen Bereichen gilt. Merle und Tarek
// spielen mit, und dazwischen meldet sich ein weiteres Gerät an und ab.
test.describe.configure({ timeout: 120_000 });
test.use({
  // Was eine Seite über den Service Worker holt, sieht `page.route` nicht immer.
  serviceWorkers: 'block',
  launchOptions: {
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  },
});

type Server = Parameters<typeof neuesMitglied>[2];

const HEUTE = '2031-05-04T10:00:00+02:00';
const knopf = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const verlauf = (page: Page) => page.getByRole('log', { name: 'Chat' });
const textfeld = (page: Page) => page.getByRole('textbox', { name: 'Nachricht' });
const nichtGesendet = (page: Page) => verlauf(page).getByText('Nicht gesendet');
const foto = (page: Page) => verlauf(page).getByRole('img', { name: 'Foto von Merle' });
const fotoGeladen = (page: Page) =>
  expect
    .poll(() =>
      foto(page)
        .locator('img')
        .evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth),
    )
    .toBeTruthy();

/** Beide haben den Chat offen, und Tareks Gerät bekommt auch künftige Schlüssel. */
async function zuZweit(page: Page, browser: Browser, server: Server) {
  await page.goto('/chat');
  await expect(verlauf(page)).toBeVisible();
  await knopf(page, 'Ich habe ihn aufbewahrt').click();
  const tarek = await neuesMitglied(page, browser, server, 'Tarek');
  const dabei = tarek.waitForResponse('**/api/schluessel/ausweis');
  await tarek.goto('/chat');
  expect((await dabei).status()).toBe(204);
  await knopf(tarek, 'Ich habe ihn aufbewahrt').click();
  return tarek;
}

/** Ein weiteres Gerät von Merle meldet sich ab. Danach braucht alles Neue einen neuen Schlüssel. */
async function wechsle(page: Page, browser: Browser, server: Server) {
  const adresse = new URL(page.url()).origin;
  const kontext = await browser.newContext(GAST);
  const { request } = kontext;
  const email = 'merle@example.org';
  const { versuch } = await (
    await request.post(`${adresse}/api/anmeldung`, { data: { email } })
  ).json();
  const code = (await server.codeAn(email)).replace(' ', '');
  expect((await request.post(`${adresse}/api/sitzung`, { data: { versuch, code } })).ok()).toBe(
    true,
  );
  expect((await request.delete(`${adresse}/api/sitzung`)).ok()).toBe(true);
  await kontext.close();
}

const versionJetzt = async (page: Page) =>
  (await (await page.request.get(`${new URL(page.url()).origin}/api/schluessel`)).json()) as {
    version: number;
    gesperrt: boolean;
  };

/** Wechselt genau dann, wenn die App schon verschlüsselt hat und es gerade abschickt. */
async function wechsleBeim(page: Page, browser: Browser, server: Server, pfad: string) {
  const { version } = await versionJetzt(page);
  const gesendet: [version: number, status: number][] = [];
  const merke = async (r: Response) => {
    if (r.request().method() !== 'POST' || !r.url().endsWith(pfad)) return;
    gesendet.push([r.request().postDataJSON().inhalt.version, r.status()]);
  };
  page.on('response', (r) => void merke(r));
  let erstes = true;
  await page.route(`**${pfad}`, async (r) => {
    if (r.request().method() === 'POST' && erstes) {
      erstes = false;
      await wechsle(page, browser, server);
    }
    await r.fallback();
  });
  return async () => {
    await expect
      .poll(() => gesendet)
      .toEqual([
        [version, 409],
        [version + 1, 201],
      ]);
    await page.unroute(`**${pfad}`);
  };
}

async function waehleFoto(page: Page) {
  const png = await page.evaluate(() => {
    const leinwand = Object.assign(document.createElement('canvas'), { width: 400, height: 300 });
    const stift = leinwand.getContext('2d')!;
    stift.fillStyle = '#2a7';
    stift.fillRect(0, 0, 400, 300);
    return leinwand.toDataURL('image/png').split(',')[1]!;
  });
  const auswahl = page.waitForEvent('filechooser');
  await knopf(page, 'Foto auswählen').click();
  const datei = { name: 'foto.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') };
  await (await auswahl).setFiles(datei);
  await expect(page.getByRole('img', { name: 'Ausgewähltes Foto' })).toBeVisible();
}

async function trageAusgabeEin(page: Page, titel: string, betrag = '30') {
  await page.goto('/ausgabe');
  await page.getByRole('textbox', { name: 'Betrag' }).fill(betrag);
  await page.getByRole('textbox', { name: 'Wofür' }).fill(titel);
  await knopf(page, 'Eintragen').click();
  await expect(page).not.toHaveURL(/ausgabe/);
}

async function verlasse(page: Page) {
  await page.goto('/profil');
  await knopf(page, 'Gruppe verlassen').click();
  await knopf(page, 'Ja, Gruppe verlassen').click();
  await expect(page.getByRole('heading', { name: 'Club der Poeten' })).toBeVisible();
}

test('wechselt der Schlüssel beim Absenden, gehen Kommentar, Ausgabe, Zahlungsweg, Foto und Sprachnachricht mit dem neuen hinaus', async ({
  page,
  browser,
  server,
}) => {
  await server.stelleUhr(HEUTE);
  await page.clock.setFixedTime(HEUTE);
  const tarek = await zuZweit(page, browser, server);
  await tarek.clock.setFixedTime(HEUTE);

  await page.goto('/neu');
  await page.getByRole('textbox', { name: 'Titel' }).fill('Pizza essen');
  await knopf(page, 'Samstag, 10. Mai').click();
  await knopf(page, 'Treffen anlegen').click();
  await expect(page.getByRole('heading', { name: 'Pizza essen' })).toBeVisible();
  await tarek.goto(page.url());
  const termin = new URL(page.url()).pathname.split('/').at(-1)!;
  let fertig = await wechsleBeim(page, browser, server, `/api/termine/${termin}/kommentare`);
  await page.getByRole('textbox', { name: 'Kommentar' }).fill('Ich reserviere');
  await knopf(page, 'Kommentar senden').click();
  await fertig();
  await expect(tarek.getByText('Ich reserviere')).toBeVisible();

  await tarek.goto('/geld');
  fertig = await wechsleBeim(page, browser, server, '/api/ausgaben');
  await trageAusgabeEin(page, 'Hotel');
  await fertig();
  await expect(tarek.getByText('Hotel')).toBeVisible();

  await page.goto('/geld');
  fertig = await wechsleBeim(tarek, browser, server, '/api/zahlungen');
  await tarek.getByRole('button', { name: /als beglichen markieren/ }).click();
  await knopf(tarek, 'Anders').click();
  await tarek.getByRole('textbox', { name: 'Wie genau? (freiwillig)' }).fill('Überweisung');
  await knopf(tarek, 'Als beglichen eintragen').click();
  await fertig();
  await expect(page.getByText('(Überweisung) gegeben')).toBeVisible();

  // Hier ist die Datei schon oben, wenn der Schlüssel wechselt.
  await page.goto('/chat');
  await tarek.goto('/chat');
  fertig = await wechsleBeim(page, browser, server, '/api/nachrichten');
  await waehleFoto(page);
  await knopf(page, 'Senden').click();
  await fertig();
  for (const p of [page, tarek]) await fotoGeladen(p);

  fertig = await wechsleBeim(page, browser, server, '/api/nachrichten');
  await knopf(page, 'Sprachnachricht aufnehmen').click();
  await expect(page.getByRole('group', { name: 'Aufnahme' })).toContainText('0:01');
  await knopf(page, 'Sprachnachricht senden').click();
  await fertig();
  await knopf(tarek, 'Sprachnachricht abspielen').click();
  await expect
    .poll(() => tarek.locator('audio').evaluate((a: HTMLAudioElement) => a.readyState))
    .toBeGreaterThan(0);
  await tarek.context().close();
});

test('„Erneut senden“ nach einem Wechsel ergibt ein Foto, das alle öffnen können', async ({
  page,
  browser,
  server,
}) => {
  const tarek = await zuZweit(page, browser, server);
  for (const neuGeladen of [false, true]) {
    const { version } = await versionJetzt(page);
    // Das Foto kommt an, die Nachricht dazu nicht.
    await page.route('**/api/nachrichten', (r) =>
      r.request().method() === 'POST' ? r.abort() : r.fallback(),
    );
    const hochgeladen = page.waitForResponse('**/api/dateien/*');
    await waehleFoto(page);
    await knopf(page, 'Senden').click();
    expect((await hochgeladen).status()).toBe(204);
    await expect(nichtGesendet(page)).toBeVisible();

    await wechsle(page, browser, server);
    await expect.poll(async () => (await versionJetzt(page)).version).toBe(version + 1);
    await page.unroute('**/api/nachrichten');
    if (neuGeladen) await page.reload();
    // Hat Tareks Gerät gewechselt, erfährt Merles es vielleicht erst aus der Ablehnung.
    const nochEinmal = page.waitForResponse(
      (r) => r.url().includes('/api/dateien/') && r.request().method() === 'PUT' && r.ok(),
    );
    const angekommen = page.waitForResponse(
      (r) => r.url().endsWith('/api/nachrichten') && r.status() === 201,
    );
    await knopf(page, 'Erneut senden').click();
    expect((await nochEinmal).url()).toContain(`version=${version + 1}`);
    expect((await angekommen).request().postDataJSON().inhalt.version).toBe(version + 1);
    await expect(nichtGesendet(page)).toHaveCount(0);

    // Auch auf Merles Gerät kommt es jetzt vom Server.
    await page.reload();
    for (const p of [page, tarek]) {
      await expect(foto(p)).toHaveCount(1);
      await fotoGeladen(p);
    }
    await verlauf(page).getByRole('button', { name: /Foto/ }).last().click();
    await knopf(page, 'Löschen').click();
    await knopf(page, 'Für alle löschen').click();
    for (const p of [page, tarek]) await expect(foto(p)).toHaveCount(0);
  }
  await tarek.context().close();
});

/** Öffnet das Bild groß und wartet, bis es wirklich zu sehen ist. */
async function siehtBild(page: Page, art: 'Beleg' | 'Nachweis') {
  await knopf(page, `${art} groß ansehen`).click();
  const bild = page.getByRole('dialog', { name: art }).getByRole('img', { name: art });
  await expect.poll(() => bild.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(800);
  await page.keyboard.press('Escape');
  await expect(bild).toBeHidden();
}

test('wechselt der Schlüssel zwischen Hochladen und Absenden, bleiben Beleg und Nachweis lesbar', async ({
  page,
  browser,
  server,
}) => {
  await server.stelleUhr(HEUTE);
  await page.clock.setFixedTime(HEUTE);
  const tarek = await zuZweit(page, browser, server);
  await tarek.clock.setFixedTime(HEUTE);
  /** Das Bild kommt an, der Inhalt dazu nicht. Dann wechselt der Schlüssel. */
  const scheitert = async (p: Page, pfad: string, absenden: () => Promise<void>) => {
    const { version } = await versionJetzt(page);
    await p.route(pfad, (r) => (r.request().method() === 'POST' ? r.abort() : r.fallback()));
    const hochgeladen = p.waitForResponse('**/api/dateien/*');
    await absenden();
    expect((await hochgeladen).status()).toBe(204);
    await expect(p.getByRole('alert')).toBeVisible();
    await wechsle(page, browser, server);
    await expect.poll(async () => (await versionJetzt(page)).version).toBe(version + 1);
    await p.unroute(pfad);
  };

  await page.goto('/ausgabe');
  await page.getByRole('textbox', { name: 'Betrag' }).fill('30');
  await page.getByRole('textbox', { name: 'Wofür' }).fill('Hotel');
  await waehleBild(page, await bilddatei(page));
  await expect(knopf(page, 'Beleg groß ansehen')).toBeVisible();
  await scheitert(page, '**/api/ausgaben', () => knopf(page, 'Eintragen').click());
  await knopf(page, 'Eintragen').click();
  await expect(page).not.toHaveURL(/ausgabe/);
  // Auch auf Merles Gerät kommt das Bild nach dem Neuladen vom Server.
  for (const p of [page, tarek]) {
    await p.goto('/geld');
    await p.locator('details', { hasText: 'Hotel' }).locator('summary').click();
    await siehtBild(p, 'Beleg');
    await p.locator('details', { hasText: 'Hotel' }).locator('summary').click();
  }

  await tarek.getByRole('button', { name: /als beglichen markieren/ }).click();
  await knopf(tarek, 'Bar').click();
  await knopf(tarek, 'Als beglichen eintragen').click();
  await knopf(page, 'Nein').click();
  await knopf(page, 'Nichts bekommen').click();
  await knopf(tarek, 'Noch einmal fragen').click();
  await waehleBild(tarek, await bilddatei(tarek));
  await expect(knopf(tarek, 'Nachweis groß ansehen')).toBeVisible();
  await scheitert(tarek, '**/aktion', () => knopf(tarek, 'Merle fragen').click());
  await knopf(tarek, 'Merle fragen').click();
  await siehtBild(page, 'Nachweis');

  // Wechselt er erst beim Absenden, schickt die App beides von selbst noch einmal.
  await knopf(page, 'Nein').click();
  await knopf(page, 'Nichts bekommen').click();
  await knopf(tarek, 'Noch einmal fragen').click();
  await knopf(tarek, 'Nachweis entfernen').click();
  await waehleBild(tarek, await bilddatei(tarek));
  await expect(knopf(tarek, 'Nachweis groß ansehen')).toBeVisible();
  const { version } = await versionJetzt(page);
  const gesendet: [version: number, status: number][] = [];
  tarek.on('response', (r) => {
    if (r.url().endsWith('/aktion'))
      gesendet.push([r.request().postDataJSON().nachweis.inhalt.version, r.status()]);
  });
  let erstes = true;
  await tarek.route('**/aktion', async (r) => {
    if (erstes) {
      erstes = false;
      await wechsle(page, browser, server);
    }
    await r.fallback();
  });
  await knopf(tarek, 'Merle fragen').click();
  await expect
    .poll(() => gesendet)
    .toEqual([
      [version, 409],
      [version + 1, 204],
    ]);
  await siehtBild(page, 'Nachweis');
  await tarek.context().close();
});

test('einen Nachweis mit neuem Schlüssel liest auch, wer vom Wechsel nichts erfahren hat', async ({
  page,
  browser,
  server,
}) => {
  await server.stelleUhr(HEUTE);
  await page.clock.setFixedTime(HEUTE);
  const tarek = await zuZweit(page, browser, server);
  await tarek.clock.setFixedTime(HEUTE);
  await trageAusgabeEin(tarek, 'Hotel');
  await page.goto('/geld');
  await page.getByRole('button', { name: /als beglichen markieren/ }).click();
  await knopf(page, 'Bar').click();
  await knopf(page, 'Als beglichen eintragen').click();
  // Tareks Gerät erfährt nur von der Zahlung und muss sich den Schlüssel dafür selbst holen.
  await tarek.routeWebSocket('**/api/ws', (ws) => {
    const server = ws.connectToServer();
    server.onMessage((m) => {
      if (JSON.parse(String(m)).bereich !== 'schluessel') ws.send(m);
    });
  });
  await tarek.goto('/geld');
  await knopf(tarek, 'Nein').click();
  await knopf(tarek, 'Nichts bekommen').click();
  await expect(knopf(page, 'Noch einmal fragen')).toBeVisible();
  await wechsle(page, browser, server);
  await expect.poll(async () => (await versionJetzt(page)).version).toBe(2);
  await knopf(page, 'Noch einmal fragen').click();
  await waehleBild(page, await bilddatei(page));
  await expect(knopf(page, 'Nachweis groß ansehen')).toBeVisible();
  await knopf(page, 'Tarek fragen').click();
  await siehtBild(tarek, 'Nachweis');
  await tarek.context().close();
});

test('verlässt einer der beiden die Gruppe, bleibt die Karte mit dem Nachweis für alle', async ({
  page,
  browser,
  server,
}) => {
  await server.stelleUhr(HEUTE);
  await page.clock.setFixedTime(HEUTE);
  const tarek = await zuZweit(page, browser, server);
  await tarek.clock.setFixedTime(HEUTE);
  const ida = await neuesMitglied(page, browser, server, 'Ida');
  await ida.clock.setFixedTime(HEUTE);
  // Nur wer schon einmal da war, bekommt nach Tareks Austritt den neuen Schlüssel.
  const dabei = ida.waitForResponse('**/api/schluessel/ausweis');
  await ida.goto('/');
  expect((await dabei).status()).toBe(204);
  await trageAusgabeEin(tarek, 'Hotel', '45');
  for (const p of [page, tarek]) await p.goto('/geld');
  await page.getByRole('button', { name: /als beglichen markieren/ }).click();
  await knopf(page, 'Bar').click();
  await knopf(page, 'Als beglichen eintragen').click();
  const sagNein = async () => {
    await knopf(tarek, 'Nein').click();
    await knopf(tarek, 'Nichts bekommen').click();
  };
  await sagNein();
  await knopf(page, 'Noch einmal fragen').click();
  await waehleBild(page, await bilddatei(page));
  await expect(knopf(page, 'Nachweis groß ansehen')).toBeVisible();
  await knopf(page, 'Tarek fragen').click();
  await sagNein();
  await knopf(page, 'In den Chat stellen').click();
  await knopf(page, 'Für alle sichtbar machen').click();
  await expect(page.getByRole('link', { name: 'Steht im Chat' })).toBeVisible();
  // Merle fragt noch einmal, und Tarek geht, ohne zu antworten.
  await knopf(page, 'Noch einmal fragen').click();
  await knopf(page, 'Tarek fragen').click();
  await expect(knopf(tarek, 'Ja, bestätigen')).toBeVisible();
  await verlasse(tarek);

  await ida.goto('/chat');
  const karte = verlauf(ida).locator('section').filter({ hasText: 'um eure Hilfe' });
  await expect(karte).toContainText('Merle an Tarek, 15,00 €');
  await expect(karte).toContainText('Tarek ist nicht mehr dabei, noch nicht bestätigt.');
  await siehtBild(ida, 'Nachweis');

  // Merle entscheidet jetzt allein und sieht dabei den Nachweis.
  const kasten = page.getByRole('region', { name: 'Zahlung an Tarek' });
  await expect(kasten).toContainText('Tarek ist nicht mehr dabei.');
  await expect(kasten.getByRole('link', { name: 'Steht im Chat' })).toBeVisible();
  await siehtBild(page, 'Nachweis');
  await kasten.getByRole('button', { name: 'Ja, bestätigen' }).click();
  await expect(karte).toContainText('Geklärt: 15,00 € sind beglichen.');
  for (const p of [tarek, ida]) await p.context().close();
});

test('wer einen Wechsel verpasst hat, liest danach auch Kommentare und Geld', async ({
  page,
  browser,
  server,
}) => {
  await server.stelleUhr(HEUTE);
  await page.clock.setFixedTime(HEUTE);
  const tarek = await zuZweit(page, browser, server);
  const beiTarek = tarek.context();
  await tarek.close();
  await wechsle(page, browser, server);
  await expect.poll(async () => (await versionJetzt(page)).version).toBe(2);

  await page.goto('/neu');
  await page.getByRole('textbox', { name: 'Titel' }).fill('Pizza essen');
  await knopf(page, 'Samstag, 10. Mai').click();
  await knopf(page, 'Treffen anlegen').click();
  await expect(page.getByRole('heading', { name: 'Pizza essen' })).toBeVisible();
  const termin = page.url();
  await page.getByRole('textbox', { name: 'Kommentar' }).fill('Ich reserviere');
  await knopf(page, 'Kommentar senden').click();
  await expect(page.getByRole('textbox', { name: 'Kommentar' })).toHaveValue('');
  await trageAusgabeEin(page, 'Hotel');

  // Der neue Schlüssel kommt erst an, wenn der Inhalt schon geladen ist.
  for (const [pfad, text] of [
    ['/geld', 'Hotel'],
    [termin, 'Ich reserviere'],
  ] as const) {
    const zustand = await beiTarek.storageState();
    expect(zustand.cookies).toHaveLength(1);
    const neu = await beiTarek.newPage();
    await neu.clock.setFixedTime(HEUTE);
    await neu.route('**/api/schluessel', async (r) => {
      await new Promise((weiter) => setTimeout(weiter, 1000));
      await r.fallback();
    });
    await neu.goto(pfad);
    await expect(neu.getByText(text)).toBeVisible();
    await neu.close();
  }
  await beiTarek.close();
});

test('mit wem nicht mehr zu rechnen ist, sagt die App bei Geld und Terminen', async ({
  page,
  browser,
  server,
}) => {
  await server.stelleUhr(HEUTE);
  await page.clock.setFixedTime(HEUTE);
  const tarek = await zuZweit(page, browser, server);
  await tarek.clock.setFixedTime(HEUTE);
  const ida = await neuesMitglied(page, browser, server, 'Ida');
  await trageAusgabeEin(tarek, 'Hotel', '45');
  await page.goto('/geld');
  await expect(page.getByText('Du schuldest Tarek')).toContainText('15,00 €');
  await page.getByRole('button', { name: /als beglichen markieren/ }).click();
  await expect(page.getByText('sobald Tarek das bestätigt')).toBeVisible();
  await knopf(page, 'Bar').click();
  await knopf(page, 'Als beglichen eintragen').click();
  await expect(page.getByText('Tarek muss noch bestätigen.')).toBeVisible();
  await tarek.goto('/neu');
  await tarek.getByRole('textbox', { name: 'Titel' }).fill('Pizza essen');
  await knopf(tarek, 'Samstag, 10. Mai').click();
  await knopf(tarek, 'Treffen anlegen').click();
  await expect(tarek.getByRole('heading', { name: 'Pizza essen' })).toBeVisible();
  const termin = tarek.url();
  await verlasse(tarek);

  // Die offene Zahlung entscheidet Merle jetzt allein.
  const kasten = page.getByRole('region', { name: 'Zahlung an Tarek' });
  await expect(kasten).toContainText('Tarek ist nicht mehr dabei.');
  await expect(
    page.getByRole('navigation').getByRole('link', { name: 'Geld, 1 zu klären' }),
  ).toBeVisible();
  await kasten.getByRole('button', { name: 'Zurückziehen' }).click();
  await expect(kasten).toHaveCount(0);
  // Seine Schulden bleiben, und eine neue Zahlung gilt sofort.
  await expect(page.getByText('Du schuldest Tarek')).toContainText('15,00 €');
  await page.getByRole('button', { name: /als beglichen markieren/ }).click();
  await expect(page.getByText('Tarek ist nicht mehr dabei und kann das nicht')).toBeVisible();
  await knopf(page, 'Bar').click();
  await knopf(page, 'Als beglichen eintragen').click();
  await expect(page.getByText('Du bist mit allen quitt.')).toBeVisible();

  // Bei Neuem ist Tarek nicht mehr wählbar.
  await page.goto('/ausgabe');
  await expect(knopf(page, 'Ida')).toHaveAttribute('aria-pressed', 'true');
  await expect(knopf(page, 'Tarek')).toHaveCount(0);
  await expect(page.getByLabel('Bezahlt von').locator('option')).toHaveText(['Merle (du)', 'Ida']);

  // Seinen Termin dürfen alle ändern und absagen.
  await page.goto(termin);
  await expect(page.getByText('Tarek hat die Gruppe verlassen.')).toBeVisible();
  await page.getByRole('link', { name: 'Termin ändern' }).click();
  await page.getByRole('textbox', { name: 'Titel' }).fill('Nudeln essen');
  await knopf(page, 'Änderungen speichern').click();
  await expect(page.getByRole('heading', { name: 'Nudeln essen' })).toBeVisible();
  await knopf(page, 'Termin absagen').click();
  await knopf(page, 'Termin absagen').click();
  await expect(page.getByText('Dieser Termin ist abgesagt.')).toBeVisible();
  for (const p of [tarek, ida]) await p.context().close();
});

test('beim Abmelden und Verlassen verschwindet Ungesendetes, und die App sagt es vorher', async ({
  page,
  browser,
  server,
}) => {
  const tarek = await zuZweit(page, browser, server);
  const abgelegt = (p: Page) =>
    p.evaluate(async () => {
      const dateien = await new Promise<number>((fertig, fehler) => {
        const oeffnen = indexedDB.open('club-der-poeten-ungesendet', 1);
        oeffnen.onupgradeneeded = () => oeffnen.result.createObjectStore('fotos');
        oeffnen.onerror = () => fehler(oeffnen.error);
        oeffnen.onsuccess = () => {
          const anfrage = oeffnen.result.transaction('fotos').objectStore('fotos').count();
          anfrage.onsuccess = () => {
            oeffnen.result.close();
            fertig(anfrage.result);
          };
        };
      });
      const namen = Object.keys(localStorage).filter((n) => n.startsWith('ungesendet/'));
      return { nachrichten: namen.length, dateien };
    });

  for (const p of [page, tarek]) {
    // Ohne Ungesendetes ist davon keine Rede.
    await p.goto('/profil');
    await knopf(p, 'Abmelden').click();
    await expect(p.getByText('Hier ist dann nichts mehr zu lesen')).toBeVisible();
    await expect(p.getByText('noch nicht gesendet')).toHaveCount(0);

    await p.goto('/chat');
    await p.route('**/api/nachrichten', (r) =>
      r.request().method() === 'POST' ? r.abort() : r.fallback(),
    );
    await waehleFoto(p);
    await knopf(p, 'Senden').click();
    await expect(nichtGesendet(p)).toHaveCount(1);
    await textfeld(p).fill('Kommt nie an');
    await knopf(p, 'Senden').click();
    await expect(nichtGesendet(p)).toHaveCount(2);
    expect(await abgelegt(p)).toEqual({ nachrichten: 2, dateien: 1 });
    await p.goto('/profil');
  }

  const hinweis = '2 Nachrichten sind noch nicht gesendet und gehen dabei verloren.';
  await knopf(tarek, 'Gruppe verlassen').click();
  await expect(tarek.getByText(hinweis)).toBeVisible();
  await knopf(tarek, 'Ja, Gruppe verlassen').click();
  await knopf(page, 'Abmelden').click();
  await expect(page.getByText(hinweis)).toBeVisible();
  await knopf(page, 'Ja, abmelden').click();
  for (const p of [page, tarek]) {
    await expect(p.getByRole('heading', { name: 'Club der Poeten' })).toBeVisible();
    await expect(p).toHaveURL('/');
    expect(await abgelegt(p)).toEqual({ nachrichten: 0, dateien: 0 });
  }
  await tarek.context().close();
});
