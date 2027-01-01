import type { Browser, Page } from '@playwright/test';
import { neuesMitglied } from './gruppe';
import { expect, test } from './hilfe';

// Hier spielen bis zu drei Mitglieder mit.
test.describe.configure({ timeout: 90_000 });

/** Ein Sonntag. Der Kalender öffnet sich damit im Mai 2031. */
const HEUTE = '2031-05-04T10:00:00+02:00';
const knopf = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const feld = (page: Page, name: string) => page.getByRole('textbox', { name });
const titel = (page: Page) => page.getByRole('heading', { level: 1 });
const aendern = (page: Page) => page.getByRole('link', { name: 'Termin ändern' });
const gruppeAus = (page: Page, name: string) => page.getByRole('heading', { name, exact: true });
const karte = (page: Page, titel: string) =>
  page.getByRole('log', { name: 'Chat' }).locator('section').filter({ hasText: titel });
const stimme = (page: Page, zeitraum: string, text: string) =>
  page
    .getByRole('group', { name: zeitraum, exact: true })
    .getByRole('button', { name: text, exact: true });
const WARNUNG = 'Alle müssen neu antworten';

type Server = Parameters<typeof neuesMitglied>[2] & { stelleUhr: (zeit: string) => Promise<void> };

/** Alle Geräte und der Server glauben, es sei `HEUTE`. */
async function gruppe(page: Page, browser: Browser, server: Server, ...namen: string[]) {
  await server.stelleUhr(HEUTE);
  await page.clock.setFixedTime(HEUTE);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /^Nichts geplant/ })).toBeVisible();
  const andere: Page[] = [];
  for (const name of namen) {
    const neu = await neuesMitglied(page, browser, server, name);
    await neu.clock.setFixedTime(HEUTE);
    andere.push(neu);
  }
  return andere;
}

/** Merle plant ein Treffen am Samstag, 10. Mai um 18:00 und steht danach auf der Terminseite. */
async function planePizza(page: Page) {
  await page.goto('/neu');
  await feld(page, 'Titel').fill('Pizza essen');
  await feld(page, 'Ort').fill('Pizzeria am Eck');
  await feld(page, 'Notiz').fill('Bringt Hunger mit');
  await knopf(page, 'Samstag, 10. Mai').click();
  await knopf(page, 'Treffen anlegen').click();
  await expect(titel(page)).toHaveText('Pizza essen');
}

const ERSTES = 'Fr 9. bis So 11. Mai';
const ZWEITES = 'Fr 16. bis So 18. Mai';

/** Merle stellt zwei Wochenenden zur Wahl. */
async function planeAusflug(page: Page) {
  await page.goto('/neu');
  await knopf(page, 'Ausflug').click();
  await feld(page, 'Titel').fill('Wochenende am See');
  for (const tag of ['Freitag, 9.', 'Sonntag, 11.', 'Freitag, 16.', 'Sonntag, 18.'])
    await knopf(page, `${tag} Mai`).click();
  await knopf(page, 'Ausflug anlegen').click();
  await expect(page.getByRole('heading', { name: 'Wann kannst du?' })).toBeVisible();
}

test('der Organisator verbessert die Angaben, und alle Antworten bleiben', async ({
  page,
  browser,
  server,
}) => {
  const [tarek] = await gruppe(page, browser, server, 'Tarek');
  await planePizza(page);
  const adresse = page.url();
  await tarek!.goto(adresse);
  await knopf(tarek!, 'Dabei').click();
  await expect(gruppeAus(page, 'Dabei 1')).toBeVisible();
  // Nur der Organisator ändert, auch über die Adresse.
  await expect(aendern(tarek!)).toHaveCount(0);
  await expect(knopf(tarek!, 'Abstimmung öffnen')).toHaveCount(0);
  await tarek!.goto(`${adresse}/aendern`);
  await expect(tarek!).toHaveURL(adresse);

  await aendern(page).click();
  await expect(feld(page, 'Titel')).toHaveValue('Pizza essen');
  await expect(feld(page, 'Ort')).toHaveValue('Pizzeria am Eck');
  await expect(feld(page, 'Notiz')).toHaveValue('Bringt Hunger mit');
  await feld(page, 'Titel').fill(' ');
  await knopf(page, 'Änderungen speichern').click();
  await expect(page.getByRole('alert')).toHaveText('Gib dem Termin einen Titel.');
  await feld(page, 'Titel').fill('Nudeln essen');
  await feld(page, 'Ort').fill('Trattoria am Park');
  await feld(page, 'Google-Maps-Link').fill('maps.app.goo.gl/abc');
  await knopf(page, 'Änderungen speichern').click();
  await expect(page.getByRole('alert')).toContainText('https://');
  await feld(page, 'Google-Maps-Link').fill('https://maps.app.goo.gl/abc');
  await feld(page, 'Notiz').fill('');
  await expect(page.getByText(WARNUNG)).toHaveCount(0);
  await page.route('**/api/termine/*', (r) => r.abort());
  await knopf(page, 'Änderungen speichern').click();
  await expect(page.getByRole('alert')).toContainText('nicht erreichbar');
  await page.unroute('**/api/termine/*');
  await knopf(page, 'Änderungen speichern').click();

  await expect(page).toHaveURL(adresse);
  for (const p of [page, tarek!]) {
    await expect(titel(p)).toHaveText('Nudeln essen');
    await expect(p.getByRole('link', { name: 'Trattoria am Park' })).toHaveAttribute(
      'href',
      'https://maps.app.goo.gl/abc',
    );
    await expect(p.getByText('Bringt Hunger mit')).toHaveCount(0);
    await expect(gruppeAus(p, 'Dabei 1')).toBeVisible();
  }
  // Das Ändern ist erledigt. Zurück geht es nicht noch einmal dorthin.
  await knopf(page, 'Zurück').click();
  await expect(page).not.toHaveURL(/aendern/);
  await tarek!.context().close();
});

test('ein neues Datum sagt vorher, dass alle neu antworten müssen, und fragt dann alle', async ({
  page,
  browser,
  server,
}) => {
  const [tarek, ida] = await gruppe(page, browser, server, 'Tarek', 'Ida');
  await planePizza(page);
  const adresse = page.url();
  await knopf(page, 'Dabei').click();
  await tarek!.goto(adresse);
  await knopf(tarek!, 'Dabei').click();
  await expect(gruppeAus(tarek!, 'Dabei 2')).toBeVisible();
  // Auf Start, Terminseite und im Chat ist schon offen, was sich gleich ändert.
  await tarek!.goto('/');
  await expect(tarek!.getByText('Du bist dabei.')).toBeVisible();
  await ida!.goto('/chat');
  const beiIda = karte(ida!, 'Pizza essen');
  await expect(beiIda).toContainText('Merle und Tarek dabei');

  await aendern(page).click();
  await expect(knopf(page, 'Samstag, 10. Mai')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText(WARNUNG)).toHaveCount(0);
  await knopf(page, 'Sonntag, 11. Mai').click();
  await expect(page.getByText(WARNUNG)).toBeVisible();
  // Wieder das alte Datum: Dann ändert sich nichts.
  await knopf(page, 'Samstag, 10. Mai').click();
  await expect(page.getByText(WARNUNG)).toHaveCount(0);
  await expect(page.getByRole('combobox')).toHaveValue('18:00');
  await page.getByRole('combobox').selectOption('19:30');
  await expect(page.getByText(WARNUNG)).toBeVisible();
  await feld(page, 'Titel').fill('Pizza essen im Park');
  await knopf(page, 'Sonntag, 11. Mai').click();
  await knopf(page, 'Speichern und alle neu fragen').click();

  await expect(page).toHaveURL(adresse);
  await expect(page.getByText('Sonntag, 11. Mai um 19:30')).toBeVisible();
  await expect(gruppeAus(page, 'Antwort fehlt 3')).toBeVisible();
  await expect(knopf(page, 'Dabei')).toHaveAttribute('aria-pressed', 'false');
  await expect(tarek!.getByText('Noch niemand dabei, 3\u00a0offen')).toBeVisible();
  // Auch die Angaben sind auf Start und Terminkarte gleich neu.
  await expect(tarek!.getByText('Pizza essen im Park')).toBeVisible();
  await expect(beiIda).toContainText('Pizza essen im Park');
  await expect(beiIda).toContainText('um 19:30');
  await expect(beiIda).toContainText('Noch niemand dabei, 3\u00a0offen');
  await knopf(tarek!, 'Nicht dabei').click();
  await expect(gruppeAus(page, 'Nicht dabei 1')).toBeVisible();

  // Tarek hat die Terminseite offen, während sich das Datum noch einmal ändert.
  await tarek!.goto(adresse);
  await expect(gruppeAus(tarek!, 'Nicht dabei 1')).toBeVisible();
  await aendern(page).click();
  await knopf(page, 'Montag, 12. Mai').click();
  await knopf(page, 'Speichern und alle neu fragen').click();
  await expect(tarek!.getByText('Montag, 12. Mai um 19:30')).toBeVisible();
  await expect(gruppeAus(tarek!, 'Antwort fehlt 3')).toBeVisible();
  for (const p of [tarek!, ida!]) await p.context().close();
});

test('steht das Datum inzwischen fest, ändert der Organisator trotzdem nur die Angaben', async ({
  page,
  browser,
  server,
}) => {
  const [tarek] = await gruppe(page, browser, server, 'Tarek');
  await planeAusflug(page);
  const adresse = page.url();
  await aendern(page).click();
  await feld(page, 'Titel').fill('Hütte am See');
  await expect(page.getByRole('group', { name: 'Kalender' })).toHaveCount(0);

  // Eine Woche später legt Tarek fest, während Merle das Formular noch offen hat.
  const spaeter = '2031-05-12T10:00:00+02:00';
  await server.stelleUhr(spaeter);
  await tarek!.clock.setFixedTime(spaeter);
  await tarek!.goto(adresse);
  await knopf(tarek!, `Zeitraum festlegen: ${ZWEITES}`).click();
  await expect(gruppeAus(tarek!, 'Dabei 1')).toBeVisible();

  await expect(knopf(page, 'Freitag, 16. Mai')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText(WARNUNG)).toHaveCount(0);
  await knopf(page, 'Änderungen speichern').click();
  await expect(page).toHaveURL(adresse);
  await expect(titel(tarek!)).toHaveText('Hütte am See');
  await expect(gruppeAus(tarek!, 'Dabei 1')).toBeVisible();
  await tarek!.context().close();
});

test('der Organisator öffnet die Abstimmung wieder, und die Stimmen sind noch da', async ({
  page,
  browser,
  server,
}) => {
  const [tarek, ida] = await gruppe(page, browser, server, 'Tarek', 'Ida');
  await planeAusflug(page);
  const adresse = page.url();
  await tarek!.goto(adresse);
  await stimme(tarek!, ERSTES, 'Nein').click();
  await expect(page.getByText('Tarek kann nicht, offen: Ida')).toBeVisible();
  // Solange abgestimmt wird, ändern sich nur die Angaben.
  await aendern(page).click();
  await expect(feld(page, 'Titel')).toHaveValue('Wochenende am See');
  await expect(page.getByRole('group', { name: 'Kalender' })).toHaveCount(0);
  await knopf(page, 'Zurück').click();
  await knopf(page, `Zeitraum festlegen: ${ERSTES}`).click();
  await knopf(tarek!, 'Dabei').click();
  await expect(gruppeAus(page, 'Dabei 2')).toBeVisible();
  await tarek!.goto('/');
  await expect(tarek!.getByText('Du bist dabei.')).toBeVisible();
  await ida!.goto('/chat');
  const beiIda = karte(ida!, 'Wochenende am See');
  await expect(beiIda).toContainText('Merle und Tarek dabei');

  // Acht Tage später wäre die erste Woche um.
  const spaeter = '2031-05-12T10:00:00+02:00';
  await server.stelleUhr(spaeter);
  for (const p of [page, tarek!, ida!]) await p.clock.setFixedTime(spaeter);
  await knopf(page, 'Abstimmung wieder öffnen').click();
  await expect(page.getByText('Zu- und Absagen verfallen')).toBeVisible();
  await knopf(page, 'Abbrechen').click();
  await expect(gruppeAus(page, 'Dabei 2')).toBeVisible();
  await knopf(page, 'Abstimmung wieder öffnen').click();
  await knopf(page, 'Abstimmung wieder öffnen').click();

  await expect(page.getByRole('heading', { name: 'Wann kannst du?' })).toBeVisible();
  await expect(stimme(page, ERSTES, 'Ja')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('Tarek kann nicht, offen: Ida')).toBeVisible();
  await expect(tarek!.getByText('Wann kannst du?')).toBeVisible();
  await expect(tarek!.getByText('Deine Stimme: Nein')).toBeVisible();
  await expect(beiIda.getByRole('group', { name: ZWEITES, exact: true })).toBeVisible();

  // Die Woche zählt ab jetzt: Noch legt nur der Organisator fest.
  const festlegen = tarek!.getByRole('button', { name: /^Zeitraum festlegen/ });
  await tarek!.goto(adresse);
  await expect(stimme(tarek!, ERSTES, 'Nein')).toBeVisible();
  await expect(festlegen).toHaveCount(0);
  const nochEineWoche = '2031-05-19T10:05:00+02:00';
  await server.stelleUhr(nochEineWoche);
  await tarek!.clock.setFixedTime(nochEineWoche);
  await tarek!.reload();
  await expect(festlegen).toHaveCount(2);
  for (const p of [tarek!, ida!]) await p.context().close();
});

test('ein festgelegter Ausflug bekommt einen anderen Zeitraum', async ({
  page,
  browser,
  server,
}) => {
  await gruppe(page, browser, server);
  await planeAusflug(page);
  await knopf(page, `Zeitraum festlegen: ${ERSTES}`).click();
  await expect(gruppeAus(page, 'Dabei 1')).toBeVisible();
  await aendern(page).click();
  await knopf(page, 'Freitag, 23. Mai').click();
  await expect(knopf(page, 'Freitag, 9. Mai')).toHaveAttribute('aria-pressed', 'false');
  await knopf(page, 'Speichern und alle neu fragen').click();
  await expect(page.getByRole('alert')).toContainText('letzten Tag');
  await knopf(page, 'Sonntag, 25. Mai').click();
  await knopf(page, 'Speichern und alle neu fragen').click();
  await expect(page.getByText('Fr 23. bis So 25. Mai')).toBeVisible();
  await expect(gruppeAus(page, 'Antwort fehlt 1')).toBeVisible();
});

test('auch über ein feststehendes Datum lässt sich noch abstimmen', async ({
  page,
  browser,
  server,
}) => {
  await gruppe(page, browser, server);
  await planePizza(page);
  await knopf(page, 'Abstimmung öffnen').click();
  await page.route('**/oeffnung', (r) => r.abort());
  await knopf(page, 'Abstimmung öffnen').click();
  await expect(page.getByRole('alert')).toContainText('nicht erreichbar');
  await page.unroute('**/oeffnung');
  await knopf(page, 'Abstimmung öffnen').click();
  await expect(stimme(page, 'Sa 10. Mai um 18:00', 'Ja')).toHaveAttribute('aria-pressed', 'false');
  await expect(knopf(page, 'Andere Tage vorschlagen')).toBeVisible();
});

test('eine Antwort auf das alte Datum zählt nicht für das neue', async ({
  page,
  browser,
  server,
}) => {
  const [tarek] = await gruppe(page, browser, server, 'Tarek');
  await planePizza(page);
  const adresse = page.url();
  // Tareks Gerät erfährt noch nichts von der Änderung.
  await tarek!.routeWebSocket('**/api/ws', () => {});
  await tarek!.goto(adresse);
  await expect(tarek!.getByText('Samstag um 18:00')).toBeVisible();
  await aendern(page).click();
  await knopf(page, 'Sonntag, 11. Mai').click();
  await knopf(page, 'Speichern und alle neu fragen').click();
  await expect(page.getByText('Sonntag, 11. Mai um 18:00')).toBeVisible();

  await knopf(tarek!, 'Dabei').click();
  await expect(tarek!.getByRole('alert')).toContainText('Hier hat sich gerade etwas geändert');
  await expect(tarek!.getByText('Sonntag, 11. Mai um 18:00')).toBeVisible();
  await expect(gruppeAus(tarek!, 'Antwort fehlt 2')).toBeVisible();
  await tarek!.context().close();
});

test('wer beim Speichern schon zurückgeht, landet nicht noch eine Seite weiter hinten', async ({
  page,
  browser,
  server,
}) => {
  await gruppe(page, browser, server);
  await planePizza(page);
  const adresse = page.url();
  // Erst vom Start aus gibt es in der App eine Seite, auf die sie zu weit zurückgehen könnte.
  await page.goto('/');
  await page.getByRole('link', { name: 'Pizza essen' }).first().click();
  await expect(page).toHaveURL(adresse);
  await aendern(page).click();
  await feld(page, 'Titel').fill('Nudeln essen');
  let weiter = () => {};
  const langsam = new Promise<void>((fertig) => (weiter = fertig));
  await page.route('**/api/termine/*', async (r) => {
    await langsam;
    await r.continue();
  });
  await knopf(page, 'Änderungen speichern').click();
  await expect(knopf(page, 'Änderungen speichern')).toBeDisabled();
  await knopf(page, 'Zurück').click();
  await expect(page).toHaveURL(adresse);
  await expect(titel(page)).toHaveText('Pizza essen');
  weiter();
  await expect(titel(page)).toHaveText('Nudeln essen');
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(adresse);
});

test('ein länger offenes Formular überschreibt keine neuere Notiz', async ({
  page,
  browser,
  server,
}) => {
  await gruppe(page, browser, server);
  await planePizza(page);
  const adresse = page.url();
  const api = adresse.replace('/termin/', '/api/termine/');
  /** Merle ändert etwas auf einem anderen Gerät. */
  const anderswo = async (data: object) =>
    expect((await page.request.put(api, { data })).status()).toBe(204);

  // Was sie hier nicht selbst ändert, folgt dem neuen Stand.
  await aendern(page).click();
  await feld(page, 'Ort').fill('Trattoria am Park');
  await knopf(page, 'Sonntag, 11. Mai').click();
  await knopf(page, 'Samstag, 10. Mai').click();
  const montag = { von: '2031-05-12', bis: '2031-05-12', uhrzeit: '19:30' };
  await anderswo({ notiz: 'Erst um acht', ort: 'Biergarten', datum: montag });
  await expect(feld(page, 'Notiz')).toHaveValue('Erst um acht');
  await expect(feld(page, 'Ort')).toHaveValue('Trattoria am Park');
  await expect(knopf(page, 'Montag, 12. Mai')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText(WARNUNG)).toHaveCount(0);

  // Ohne Verbindung erfährt das Formular nichts davon und schickt trotzdem nur den Titel.
  await page.routeWebSocket('**/api/ws', () => {});
  await page.goto(adresse);
  await aendern(page).click();
  await feld(page, 'Titel').fill('Nudeln essen');
  await anderswo({ notiz: 'Bringt Stühle mit' });
  await expect(feld(page, 'Notiz')).toHaveValue('Erst um acht');
  const anfrage = page.waitForRequest((a) => a.method() === 'PUT');
  await knopf(page, 'Änderungen speichern').click();
  expect((await anfrage).postDataJSON()).toEqual({ titel: 'Nudeln essen' });
  await expect(titel(page)).toHaveText('Nudeln essen');
  await expect(page.getByText('Bringt Stühle mit')).toBeVisible();
  await expect(page.getByText('Montag, 12. Mai um 19:30')).toBeVisible();
});
