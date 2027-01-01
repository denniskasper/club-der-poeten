import type { Browser, Locator, Page } from '@playwright/test';
import { bilddatei, waehleBild } from './bild';
import { neuesMitglied } from './gruppe';
import { expect, test } from './hilfe';

// Merle bekommt das Geld, Tarek zahlt, jeder in seinem Browser.
test.describe.configure({ timeout: 90_000 });
// Was eine Seite über den Service Worker holt, sieht `page.route` nicht immer.
test.use({ serviceWorkers: 'block' });

const HEUTE = '2031-05-04T10:00:00Z';
type Server = Parameters<typeof neuesMitglied>[2] & { stelleUhr: (zeit: string) => Promise<void> };

const knopf = (wo: Page | Locator, name: string) => wo.getByRole('button', { name, exact: true });
const kasten = (page: Page) => page.getByRole('region', { name: /^Zahlung (an|von)/ });
/** Der Eintrag einer Zahlung im Verlauf. */
const eintrag = (page: Page, text: string) =>
  page.getByRole('region', { name: 'Verlauf' }).getByText(text);
/** Der Weg zu „Geld“ in der Navigation, mit der Zahl daran. */
const geld = (page: Page, name: string) =>
  page.getByRole('navigation').getByRole('link', { name, exact: true });

/** Merle hat 30 € bezahlt, Tarek schuldet ihr davon 15 €. Beide haben „Geld“ offen. */
async function zuZweit(page: Page, browser: Browser, server: Server) {
  await server.stelleUhr(HEUTE);
  await page.clock.setFixedTime(HEUTE);
  await page.goto('/');
  await knopf(page, 'Ich habe ihn aufbewahrt').click();
  const tarek = await neuesMitglied(page, browser, server, 'Tarek');
  await tarek.clock.setFixedTime(HEUTE);
  await page.goto('/ausgabe');
  await page.getByRole('textbox', { name: 'Betrag' }).fill('30');
  await page.getByRole('textbox', { name: 'Wofür' }).fill('Hotel');
  await expect(knopf(page, 'Tarek')).toHaveAttribute('aria-pressed', 'true');
  await knopf(page, 'Eintragen').click();
  await expect(page).not.toHaveURL(/ausgabe/);
  await page.goto('/geld');
  await tarek.goto(`${new URL(page.url()).origin}/geld`);
  await expect(tarek.getByText('Du schuldest Merle')).toContainText('15,00 €');
  return tarek;
}

async function begleiche(page: Page, art: 'Bar' | 'PayPal' | 'Anders', wie?: string) {
  await page.getByRole('button', { name: /als beglichen markieren/ }).click();
  await expect(knopf(page, 'Als beglichen eintragen')).toBeDisabled();
  await knopf(page, art).click();
  if (wie) await page.getByRole('textbox', { name: 'Wie genau? (freiwillig)' }).fill(wie);
  await knopf(page, 'Als beglichen eintragen').click();
}

/** Stellt beide Browser und den Server auf diese Zeit. */
async function spaeter(server: Server, zeit: string, ...seiten: Page[]) {
  await server.stelleUhr(zeit);
  for (const p of seiten) {
    await p.clock.setFixedTime(zeit);
    // Sonst merkt es die App erst bei der nächsten vollen Minute.
    await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  }
}

/** Wie `begleiche`, und es hat geklappt. */
async function trageEin(...[page, ...wie]: Parameters<typeof begleiche>) {
  await begleiche(page, ...wie);
  await expect(knopf(page, 'Als beglichen eintragen')).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
}

test('die Schuld verschwindet bei beiden erst mit der Bestätigung', async ({
  page,
  browser,
  server,
}) => {
  const tarek = await zuZweit(page, browser, server);
  await trageEin(tarek, 'Anders', 'Überweisung');
  await expect(tarek.getByText('15,00 € (Überweisung) eingetragen.')).toContainText(
    'Merle muss noch bestätigen.',
  );
  // Solange sie wartet, geht keine zweite. Zu tun hat nur Merle etwas.
  for (const p of [page, tarek])
    await expect(p.getByRole('button', { name: /als beglichen markieren/ })).toHaveCount(0);
  await expect(geld(page, 'Geld, 1 zu klären')).toBeVisible();
  await expect(geld(tarek, 'Geld')).toBeVisible();
  await expect(page).toHaveTitle('(1) Club der Poeten');
  await expect(kasten(page)).toContainText(
    'Tarek hat dir laut Eintrag 15,00 € (Überweisung) gegeben. Ist das Geld da?',
  );
  await expect(page.getByText('Tarek schuldet dir')).toContainText('15,00 €');
  await expect(kasten(tarek)).toHaveCount(0);

  await knopf(kasten(page), 'Ja, bestätigen').click();
  for (const p of [page, tarek]) {
    await expect(p.getByText('Du bist mit allen quitt.')).toBeVisible();
    await expect(eintrag(p, 'Beglichen, bestätigt von Merle, Heute')).toBeVisible();
    await expect(geld(p, 'Geld')).toBeVisible();
  }

  // Rückgängig macht es nur, wer bestätigt hat.
  await expect(knopf(tarek, 'Rückgängig machen')).toHaveCount(0);
  await knopf(page, 'Rückgängig machen').click();
  await expect(tarek.getByText('Du schuldest Merle')).toContainText('15,00 €');
  await expect(eintrag(tarek, 'Tarek an Merle')).toHaveCount(0);

  // Trägt Merle selbst ein, gilt es sofort.
  await trageEin(page, 'PayPal');
  for (const p of [page, tarek]) {
    await expect(p.getByText('Du bist mit allen quitt.')).toBeVisible();
    await expect(eintrag(p, 'Tarek an Merle per PayPal')).toBeVisible();
  }
  await tarek.context().close();
});

test('nach „Noch nicht da“ fragt die App in zwei Tagen wieder', async ({
  page,
  browser,
  server,
}) => {
  const tarek = await zuZweit(page, browser, server);
  await trageEin(tarek, 'PayPal');
  await knopf(kasten(page), 'Nein').click();
  await knopf(kasten(page), 'Noch nicht da, frag in 2 Tagen').click();
  await expect(kasten(page)).toContainText('15,00 € von Tarek sind noch nicht da.');
  await expect(kasten(page)).toContainText('Nächste Nachfrage: Dienstag, 6. Mai, 12:00');
  await expect(geld(page, 'Geld')).toBeVisible();
  await expect(tarek.getByText('Bei Merle ist das Geld noch nicht da.')).toBeVisible();
  // Vorher geht trotzdem jede Antwort, auch noch einmal dieselbe.
  await knopf(kasten(page), 'Andere Antwort').click();
  await expect(kasten(page)).toContainText('Ist das Geld da?');
  await knopf(kasten(page), 'Nein').click();
  await knopf(kasten(page), 'Noch nicht da, frag in 2 Tagen').click();
  await expect(kasten(page)).toContainText('Nächste Nachfrage');

  await spaeter(server, '2031-05-06T09:00:00Z', page, tarek);
  await expect(kasten(page)).toContainText('Nächste Nachfrage: Heute, 12:00');
  await spaeter(server, '2031-05-06T10:01:00Z', page, tarek);
  await expect(kasten(page)).toContainText('Ist das Geld da?');
  await expect(geld(page, 'Geld, 1 zu klären')).toBeVisible();

  await knopf(kasten(page), 'Nein').click();
  await knopf(kasten(page), 'Noch nicht da, frag in 2 Tagen').click();
  await knopf(kasten(page), 'Jetzt angekommen').click();
  for (const p of [page, tarek])
    await expect(p.getByText('Du bist mit allen quitt.')).toBeVisible();
  await tarek.context().close();
});

test('eine Ungeklärte Zahlung bleibt bei beiden stehen, bis sie geklärt ist', async ({
  page,
  browser,
  server,
}) => {
  const tarek = await zuZweit(page, browser, server);
  await trageEin(tarek, 'Bar');
  await knopf(kasten(page), 'Nein').click();
  await knopf(kasten(page), 'Nichts bekommen').click();

  await expect(kasten(tarek)).toContainText('Merle hat die 15,00 € in bar nicht bekommen.');
  await expect(kasten(page)).toContainText('Du hast die 15,00 € von Tarek nicht bekommen.');
  await expect(kasten(page)).toContainText('Jetzt muss Tarek antworten.');
  for (const p of [page, tarek]) {
    await expect(geld(p, 'Geld, 1 zu klären')).toBeVisible();
    await expect(eintrag(p, 'Ungeklärt, laut Merle nichts angekommen')).toBeVisible();
    await expect(p.getByRole('button', { name: /als beglichen markieren/ })).toHaveCount(0);
  }
  await knopf(kasten(tarek), 'Noch einmal fragen').click();
  await knopf(kasten(tarek), 'Merle fragen').click();
  await expect(kasten(page)).toContainText('Schau bitte noch einmal nach: Ist das Geld da?');
  await knopf(kasten(page), 'Nein').click();
  await knopf(kasten(page), 'Nichts bekommen').click();
  await expect(kasten(tarek)).toContainText('weiterhin nicht bekommen');

  await knopf(kasten(tarek), 'Zahlung zurückziehen').click();
  await knopf(kasten(tarek), 'Wirklich zurückziehen').click();
  for (const p of [page, tarek]) {
    await expect(kasten(p)).toHaveCount(0);
    await expect(eintrag(p, 'Tarek an Merle')).toHaveCount(0);
    await expect(p.getByText(/Du schuldest Merle|Tarek schuldet dir/)).toContainText('15,00 €');
  }

  // Auch ohne Widerspruch zieht Tarek zurück, und Merle überlegt es sich anders.
  await trageEin(tarek, 'Bar');
  await expect(kasten(page)).toBeVisible();
  await knopf(tarek, 'Zurückziehen').click();
  await expect(kasten(page)).toHaveCount(0);
  await trageEin(tarek, 'Bar');
  await knopf(kasten(page), 'Nein').click();
  await knopf(kasten(page), 'Nichts bekommen').click();
  await knopf(kasten(page), 'Doch alles angekommen').click();
  for (const p of [page, tarek])
    await expect(p.getByText('Du bist mit allen quitt.')).toBeVisible();
  await tarek.context().close();
});

test('stimmt der Zahler einem Teilbetrag zu, bleibt der Rest als Schuld', async ({
  page,
  browser,
  server,
}) => {
  const tarek = await zuZweit(page, browser, server);
  await trageEin(tarek, 'Bar');
  const melde = async (betrag: string) => {
    await knopf(kasten(page), 'Nein').click();
    await knopf(kasten(page), 'Betrag stimmt nicht').click();
    await kasten(page).getByRole('textbox').fill(betrag);
    await knopf(kasten(page), 'Tarek fragen').click();
  };
  await melde('0');
  await expect(page.getByRole('alert')).toContainText('Gib einen Betrag ein');
  for (const zuViel of ['15', '20']) {
    await kasten(page).getByRole('textbox').fill(zuViel);
    await knopf(kasten(page), 'Tarek fragen').click();
    await expect(page.getByRole('alert')).toContainText('Eingetragen sind 15,00 €.');
  }
  await kasten(page).getByRole('textbox').fill('5');
  await knopf(kasten(page), 'Tarek fragen').click();
  await expect(kasten(tarek)).toContainText('Laut Merle sind von deinen 15,00 € nur 5,00 €');
  await expect(geld(tarek, 'Geld, 1 zu klären')).toBeVisible();
  await knopf(kasten(tarek), 'Nein, widersprechen').click();
  await knopf(kasten(tarek), 'Merle fragen').click();

  await expect(kasten(page)).toContainText('Schau bitte noch einmal nach');
  await melde('12,50');
  await expect(kasten(page)).toContainText('sind bei dir nur 12,50 € angekommen');
  await knopf(kasten(tarek), 'Ja, zustimmen').click();
  for (const p of [page, tarek]) {
    await expect(p.getByText(/Du schuldest Merle|Tarek schuldet dir/)).toContainText('2,50 €');
    await expect(eintrag(p, 'Beglichen, eingetragen waren 15,00 €')).toBeVisible();
    await expect(kasten(p)).toHaveCount(0);
    await expect(geld(p, 'Geld')).toBeVisible();
  }
  await tarek.context().close();
});

test('kommt etwas nicht an oder zu spät, erklärt es die App', async ({ page, browser, server }) => {
  const tarek = await zuZweit(page, browser, server);
  // Der Server trägt die Zahlung ein, seine Antwort und alles Weitere gehen verloren.
  await tarek.route('**/api/zahlungen', async (r) => {
    if (r.request().method() === 'POST') await r.fetch();
    await r.abort();
  });
  await begleiche(tarek, 'Bar');
  await expect(tarek.getByRole('alert')).toContainText('Die Zahlung ist nicht eingetragen.');
  await tarek.unroute('**/api/zahlungen');
  await knopf(tarek, 'Als beglichen eintragen').click();
  await expect(tarek.getByText('Merle muss noch bestätigen.')).toBeVisible();
  await expect(eintrag(page, 'Tarek an Merle in bar')).toHaveCount(1);

  // Tarek erfährt nichts von Merles Bestätigung und will noch zurückziehen.
  await tarek.route('**/api/zahlungen', (r) => r.abort());
  await knopf(kasten(page), 'Ja, bestätigen').click();
  await expect(page.getByText('Du bist mit allen quitt.')).toBeVisible();
  await knopf(tarek, 'Zurückziehen').click();
  await expect(tarek.getByRole('alert')).toContainText('Hier hat sich gerade etwas geändert.');
  await expect(eintrag(page, 'Beglichen, bestätigt von Merle')).toBeVisible();
  await tarek.context().close();
});

const karte = (page: Page) =>
  page.getByRole('log', { name: 'Chat' }).locator('section').filter({ hasText: 'um eure Hilfe' });
const nachweis = (wo: Page | Locator) => knopf(wo, 'Nachweis groß ansehen');

test('ein Nachweis bleibt unter den beiden, bis einer die Gruppe um Hilfe bittet', async ({
  page,
  browser,
  server,
}) => {
  const tarek = await zuZweit(page, browser, server);
  const ida = await neuesMitglied(page, browser, server, 'Ida');
  await ida.clock.setFixedTime(HEUTE);
  const adresse = new URL(page.url()).origin;
  await ida.goto(`${adresse}/geld`);
  const sagNein = async () => {
    await knopf(kasten(page), 'Nein').click();
    await knopf(kasten(page), 'Nichts bekommen').click();
  };
  await trageEin(tarek, 'PayPal');
  await sagNein();
  // Nach dem ersten Widerspruch klären es die beiden noch unter sich.
  await expect(kasten(tarek)).toBeVisible();
  for (const p of [page, tarek]) await expect(knopf(p, 'In den Chat stellen')).toHaveCount(0);

  await knopf(kasten(tarek), 'Noch einmal fragen').click();
  await waehleBild(tarek, await bilddatei(tarek));
  await expect(nachweis(tarek)).toBeVisible();
  const hochgeladen = tarek.waitForRequest(/\/api\/dateien\//);
  const gefragt = tarek.waitForRequest(/\/aktion$/);
  await knopf(kasten(tarek), 'Merle fragen').click();
  // Verschlüsselt: weder ein JPEG noch seine Maße.
  expect((await hochgeladen).postDataBuffer()!.subarray(0, 2).toString('hex')).not.toBe('ffd8');
  expect((await gefragt).postData()).not.toMatch(/breite|image/);
  const datei = new URL((await hochgeladen).url()).pathname;

  await expect(kasten(page)).toContainText('Schau bitte noch einmal nach');
  await nachweis(kasten(page)).click();
  const gross = page.getByRole('dialog', { name: 'Nachweis' });
  await expect(gross.getByRole('img', { name: 'Nachweis' })).toBeVisible();
  await knopf(gross, 'Schließen').click();
  await expect(gross).toBeHidden();
  const darf = async (p: Page) => (await p.request.get(adresse + datei)).status();
  expect(await darf(page)).toBe(200);
  expect(await darf(ida)).toBe(404);

  await sagNein();
  await expect(kasten(tarek)).toContainText('weiterhin nicht bekommen');
  await expect(eintrag(ida, 'Ungeklärt, laut Merle nichts angekommen')).toBeVisible();
  await expect(knopf(ida, 'In den Chat stellen')).toHaveCount(0);
  await ida.goto(`${adresse}/chat`);
  await expect(ida.getByRole('log', { name: 'Chat' })).toContainText('Hotel');

  // Erst die Rückfrage, dann sehen es alle.
  await knopf(tarek, 'In den Chat stellen').click();
  await expect(kasten(tarek)).toContainText(
    'Alle sehen dann Betrag und Datum und das Bild vom Nachweis.',
  );
  await knopf(tarek, 'Abbrechen').click();
  await expect(knopf(page, 'In den Chat stellen')).toBeVisible();
  await expect(karte(ida)).toHaveCount(0);
  expect(await darf(ida)).toBe(404);
  await knopf(tarek, 'In den Chat stellen').click();
  await knopf(tarek, 'Für alle sichtbar machen').click();
  for (const p of [page, tarek])
    await expect(p.getByRole('link', { name: 'Steht im Chat' })).toBeVisible();
  await expect(karte(ida)).toContainText('Tarek bittet um eure Hilfe');
  await expect(karte(ida)).toContainText('Tarek an Merle, 15,00 €');
  await expect(karte(ida)).toContainText('Laut Merle ist nichts angekommen.');
  await expect(ida.getByRole('link', { name: 'Unter Geld klären' })).toHaveCount(0);
  await nachweis(karte(ida)).click();
  await expect(ida.getByRole('img', { name: 'Nachweis' })).toBeVisible();
  await ida.keyboard.press('Escape');

  // Die Karte folgt jedem Schritt. Der frühere Nachweis liegt beim nächsten Fragen schon bereit.
  await knopf(kasten(tarek), 'Noch einmal fragen').click();
  await expect(nachweis(tarek)).toBeVisible();
  await expect(kasten(tarek)).toContainText('Einen Nachweis sehen dort alle.');
  await knopf(kasten(tarek), 'Nachweis entfernen').click();
  await knopf(kasten(tarek), 'Merle fragen').click();
  await expect(karte(ida)).toContainText('Merle schaut noch einmal nach.');
  await expect(nachweis(ida)).toHaveCount(0);
  expect(await darf(tarek)).toBe(404);

  await knopf(kasten(page), 'Ja, bestätigen').click();
  await expect(karte(ida)).toContainText('Geklärt: 15,00 € sind angekommen.');
  await knopf(page, 'Rückgängig machen').click();
  await expect(ida.getByText('Zahlung zurückgezogen')).toBeVisible();
  await expect(karte(ida)).toHaveCount(0);
  await tarek.context().close();
  await ida.context().close();
});

test('auch ohne Schlüssel sagt die App, dass alle den Nachweis sehen werden', async ({
  page,
  browser,
  server,
}) => {
  const tarek = await zuZweit(page, browser, server);
  const sagNein = async () => {
    await knopf(kasten(page), 'Nein').click();
    await knopf(kasten(page), 'Nichts bekommen').click();
  };
  await trageEin(tarek, 'Bar');
  await sagNein();
  await expect(kasten(tarek)).toBeVisible();

  // Ob sein Gerät den Schlüssel hat, ist noch offen. Trotzdem fragt die App erst nach dem Nachweis.
  await tarek.route('**/api/schluessel', (r) => r.abort());
  await tarek.reload();
  await knopf(kasten(tarek), 'Noch einmal fragen').click();
  await expect(knopf(kasten(tarek), 'Merle fragen')).toBeVisible();
  await expect(tarek.getByText('Nachweis (freiwillig)')).toBeVisible();
  await tarek.unroute('**/api/schluessel');
  await tarek.reload();
  await knopf(kasten(tarek), 'Noch einmal fragen').click();
  await waehleBild(tarek, await bilddatei(tarek));
  await expect(nachweis(tarek)).toBeVisible();
  await knopf(kasten(tarek), 'Merle fragen').click();
  await expect(nachweis(kasten(page))).toBeVisible();

  // Merles zweites Gerät ist angemeldet, hat den Schlüssel aber noch nicht.
  const { cookies } = await page.context().storageState();
  const kontext = await browser.newContext({ storageState: { cookies, origins: [] } });
  const neu = await kontext.newPage();
  await neu.clock.setFixedTime(HEUTE);
  await neu.goto(`${new URL(page.url()).origin}/geld`);
  await expect(kasten(neu)).toContainText('Dieses Gerät kann den Nachweis nicht lesen');
  await sagNein();
  await knopf(neu, 'In den Chat stellen').click();
  await expect(kasten(neu)).toContainText(
    'Alle sehen dann Betrag und Datum und das Bild vom Nachweis.',
  );
  await knopf(neu, 'Für alle sichtbar machen').click();
  await expect(neu.getByRole('link', { name: 'Steht im Chat' })).toBeVisible();

  // Die Karte kennt auch „Noch nicht da“ und das Zurückziehen.
  await knopf(kasten(tarek), 'Noch einmal fragen').click();
  await knopf(kasten(tarek), 'Merle fragen').click();
  await knopf(kasten(neu), 'Nein').click();
  await knopf(kasten(neu), 'Noch nicht da, frag in 2 Tagen').click();
  await page.goto('/chat');
  await expect(karte(page)).toContainText('Bei Merle ist das Geld noch nicht da.');
  await knopf(tarek, 'Zurückziehen').click();
  await expect(page.getByText('Zahlung zurückgezogen')).toBeVisible();
  await expect(karte(page)).toHaveCount(0);
  for (const p of [neu, tarek]) await p.context().close();
});
