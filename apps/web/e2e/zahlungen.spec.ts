import type { Browser, Locator, Page } from '@playwright/test';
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
  await expect(kasten(page)).toContainText('Schau bitte noch einmal nach: Ist das Geld da?');
  await knopf(kasten(page), 'Nein').click();
  await knopf(kasten(page), 'Nichts bekommen').click();
  await expect(kasten(tarek)).toContainText('weiterhin nicht bekommen');
  // In den Chat stellen kommt noch.
  await expect(knopf(tarek, 'In den Chat stellen')).toHaveCount(0);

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
