import type { Browser, Page } from '@playwright/test';
import { neuesMitglied } from './gruppe';
import { expect, test } from './hilfe';

// Hier spielen bis zu drei Mitglieder mit.
test.describe.configure({ timeout: 90_000 });

/** Ein Sonntag. Der Kalender öffnet sich damit im Mai 2031. */
const HEUTE = '2031-05-04T10:00:00+02:00';
const knopf = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const karte = (page: Page, titel: string) =>
  page.getByRole('log', { name: 'Chat' }).locator('section').filter({ hasText: titel });
/** Die Knöpfe zu einem Zeitraum. */
const wahl = (ort: Pick<Page, 'getByRole'>, name: string) =>
  ort.getByRole('group', { name, exact: true });
const stimme = (ort: Pick<Page, 'getByRole'>, name: string, text: string) =>
  wahl(ort, name).getByRole('button', { name: text, exact: true });
const festlegen = (page: Page) => page.getByRole('button', { name: /^(Zeitraum|Datum) festlegen/ });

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

/** Tippt Tage im Mai an, etwa „Freitag, 9.“. */
async function tippeAn(page: Page, ...tage: string[]) {
  for (const tag of tage) await knopf(page, `${tag} Mai`).click();
}

const WOCHENENDEN = [
  { tage: ['Freitag, 9.', 'Sonntag, 11.'], text: 'Fr 9. bis So 11. Mai' },
  { tage: ['Freitag, 16.', 'Sonntag, 18.'], text: 'Fr 16. bis So 18. Mai' },
  { tage: ['Freitag, 23.', 'Sonntag, 25.'], text: 'Fr 23. bis So 25. Mai' },
];
const [ERSTES, ZWEITES, DRITTES] = WOCHENENDEN.map((w) => w.text) as [string, string, string];

async function legeAusflugAn(page: Page, wieViele: number) {
  await page.goto('/neu');
  await knopf(page, 'Ausflug').click();
  await page.getByRole('textbox', { name: 'Titel' }).fill('Wochenende am See');
  for (const { tage } of WOCHENENDEN.slice(0, wieViele)) await tippeAn(page, ...tage);
  await knopf(page, 'Ausflug anlegen').click();
  await expect(page.getByRole('heading', { name: 'Wann kannst du?' })).toBeVisible();
}

test('alle stimmen über Zeiträume ab und sehen, was am besten passt und woran es hängt', async ({
  page,
  browser,
  server,
}) => {
  const [tarek, ida] = await gruppe(page, browser, server, 'Tarek', 'Ida');
  await tarek!.goto('/');
  await legeAusflugAn(page, 2);
  // Wer etwas vorschlägt, kann dann auch.
  await expect(stimme(page, ERSTES, 'Ja')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('Offen: Tarek und Ida')).toHaveCount(2);

  // Auf Start erscheint die Abstimmung sofort, und man antwortet gleich dort.
  await expect(tarek!.getByText('Wann kannst du?')).toBeVisible();
  await stimme(tarek!, ERSTES, 'Nein').click();
  await expect(tarek!.getByText('Deine Stimme: Nein')).toBeVisible();
  await expect(page.getByText('Tarek kann nicht, offen: Ida')).toBeVisible();
  await stimme(tarek!, ZWEITES, 'Zur Not').click();
  // Beantwortetes verschwindet dort. Ändern geht auf der Terminseite.
  await expect(tarek!.getByText('Du hast abgestimmt. Stand ansehen')).toBeVisible();
  await expect(wahl(tarek!, ERSTES)).toHaveCount(0);

  await ida!.goto('/chat');
  const beiIda = karte(ida!, 'Wochenende am See');
  await expect(beiIda).toContainText('Merle plant einen Ausflug');
  await stimme(beiIda, ERSTES, 'Ja').click();
  await stimme(beiIda, ZWEITES, 'Ja').click();
  await expect(page.getByText('Alle können.')).toBeVisible();
  const bester = page.getByText('Passt am besten').locator('..');
  await expect(bester).toContainText(ZWEITES);

  await tarek!.getByRole('link', { name: /Wochenende am See/ }).click();
  await stimme(tarek!, ERSTES, 'Ja').click();
  await stimme(tarek!, ZWEITES, 'Nein').click();
  await expect(bester).toContainText(ERSTES);
  await tarek!.reload();
  await expect(stimme(tarek!, ERSTES, 'Ja')).toHaveAttribute('aria-pressed', 'true');
  await expect(stimme(tarek!, ZWEITES, 'Nein')).toHaveAttribute('aria-pressed', 'true');
  for (const p of [tarek!, ida!]) await p.context().close();
});

test('ein Treffen kann mehrere Tage mit Uhrzeit zur Wahl stellen', async ({
  page,
  browser,
  server,
}) => {
  await gruppe(page, browser, server);
  await page.goto('/neu');
  await page.getByRole('textbox', { name: 'Titel' }).fill('Pizza essen');
  await knopf(page, 'Datum abstimmen').click();
  await tippeAn(page, 'Freitag, 9.');
  await knopf(page, 'Treffen anlegen').click();
  await expect(page.getByRole('alert')).toContainText('mindestens zwei Tage');
  await tippeAn(page, 'Samstag, 10.');
  await page.getByRole('combobox', { name: 'Uhrzeit am Fr 9. Mai' }).selectOption('19:30');
  await page.getByRole('combobox', { name: 'Uhrzeit am Sa 10. Mai' }).selectOption('');
  await knopf(page, 'Treffen anlegen').click();
  await expect(wahl(page, 'Fr 9. Mai um 19:30')).toBeVisible();
  await expect(wahl(page, 'Sa 10. Mai')).toBeVisible();
  await knopf(page, 'Datum festlegen: Fr 9. Mai um 19:30').click();
  await expect(page.getByText('Freitag um 19:30, noch 5 Tage')).toBeVisible();
});

test('alle schlagen weitere Zeiträume vor, und die Terminkarte zeigt höchstens drei', async ({
  page,
  browser,
  server,
}) => {
  const [tarek] = await gruppe(page, browser, server, 'Tarek');
  await legeAusflugAn(page, 3);
  const adresse = page.url();
  await tarek!.goto('/chat');
  const beiTarek = karte(tarek!, 'Wochenende am See');
  await expect(wahl(beiTarek, DRITTES)).toBeVisible();
  await expect(beiTarek.getByRole('link', { name: 'Alle ansehen' })).toHaveCount(0);

  await tarek!.goto(adresse);
  await knopf(tarek!, 'Anderen Zeitraum vorschlagen').click();
  await tippeAn(tarek!, ...WOCHENENDEN[0]!.tage);
  await knopf(tarek!, 'Vorschlagen').click();
  await expect(tarek!.getByRole('alert')).toHaveText(`${ERSTES} steht schon zur Wahl.`);
  await knopf(tarek!, `${ERSTES} entfernen`).click();
  await tippeAn(tarek!, 'Dienstag, 27.', 'Donnerstag, 29.');
  await knopf(tarek!, 'Vorschlagen').click();
  const viertes = 'Di 27. bis Do 29. Mai';
  await expect(stimme(tarek!, viertes, 'Ja')).toHaveAttribute('aria-pressed', 'true');
  await expect(wahl(page, viertes)).toBeVisible();
  await expect(stimme(page, viertes, 'Ja')).toHaveAttribute('aria-pressed', 'false');

  await tarek!.goto('/chat');
  await expect(beiTarek.getByRole('group')).toHaveCount(3);
  await expect(wahl(beiTarek, viertes)).toHaveCount(0);
  await beiTarek.getByRole('link', { name: 'Alle ansehen' }).click();
  await expect(wahl(tarek!, viertes)).toBeVisible();
  await tarek!.context().close();
});

test('nach einer Woche dürfen alle festlegen, und die Stimme gilt als Antwort', async ({
  page,
  browser,
  server,
}) => {
  const [tarek, ida] = await gruppe(page, browser, server, 'Tarek', 'Ida');
  await legeAusflugAn(page, 3);
  await expect(festlegen(page)).toHaveCount(3);
  for (const p of [tarek!, ida!]) await p.goto(page.url());
  await stimme(tarek!, DRITTES, 'Nein').click();
  await expect(page.getByText('Tarek kann nicht, offen: Ida')).toBeVisible();
  await expect(festlegen(tarek!)).toHaveCount(0);

  const nachEinerWoche = '2031-05-11T10:05:00+02:00';
  await server.stelleUhr(nachEinerWoche);
  for (const p of [page, tarek!, ida!]) await p.clock.setFixedTime(nachEinerWoche);
  await tarek!.reload();
  await knopf(tarek!, `Zeitraum festlegen: ${DRITTES}`).click();

  await expect(page.getByText(DRITTES)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Dabei 1', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Nicht dabei 1' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Antwort fehlt 1' })).toBeVisible();
  await expect(festlegen(page)).toHaveCount(0);
  await expect(knopf(tarek!, 'Nicht dabei')).toHaveAttribute('aria-pressed', 'true');
  await knopf(tarek!, 'Dabei').click();
  await expect(page.getByRole('heading', { name: 'Dabei 2', exact: true })).toBeVisible();

  await ida!.goto('/');
  await expect(ida!.getByRole('heading', { level: 1 })).toHaveText('Wochenende am See');
  await expect(ida!.getByText('Merle und Tarek dabei, 1\u00a0offen')).toBeVisible();
  for (const p of [tarek!, ida!]) await p.context().close();
});

test('haben alle abgestimmt, dürfen drei Tage nach der Erinnerung alle festlegen', async ({
  page,
  browser,
  server,
}) => {
  const [tarek] = await gruppe(page, browser, server, 'Tarek');
  await legeAusflugAn(page, 1);
  await tarek!.goto(page.url());
  await stimme(tarek!, ERSTES, 'Ja').click();
  await expect(page.getByText('Alle können.')).toBeVisible();
  // Jetzt erinnert der Server Merle.
  await server.stelleUhr('2031-05-04T11:00:00+02:00');

  const kurzVorher = '2031-05-07T10:59:00+02:00';
  await server.stelleUhr(kurzVorher);
  await tarek!.clock.setFixedTime(kurzVorher);
  await tarek!.reload();
  await expect(stimme(tarek!, ERSTES, 'Ja')).toHaveAttribute('aria-pressed', 'true');
  await expect(festlegen(tarek!)).toHaveCount(0);

  const danach = '2031-05-07T11:01:00+02:00';
  await server.stelleUhr(danach);
  await tarek!.clock.setFixedTime(danach);
  await tarek!.reload();
  await knopf(tarek!, `Zeitraum festlegen: ${ERSTES}`).click();
  await expect(page.getByRole('heading', { name: 'Dabei 2', exact: true })).toBeVisible();
  await tarek!.context().close();
});

test('kommt eine Stimme nicht an, gilt weiter die alte', async ({ page, browser, server }) => {
  await gruppe(page, browser, server);
  await legeAusflugAn(page, 1);
  await page.route('**/stimme', (r) => r.abort());
  await stimme(page, ERSTES, 'Nein').click();
  await expect(page.getByRole('alert')).toContainText('nicht erreichbar');
  await expect(stimme(page, ERSTES, 'Ja')).toHaveAttribute('aria-pressed', 'true');
  await page.unroute('**/stimme');
  await stimme(page, ERSTES, 'Nein').click();
  await expect(page.getByText('Merle kann nicht')).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('wer die Gruppe verlassen hat, zählt in keiner Abstimmung mehr', async ({
  page,
  browser,
  server,
}) => {
  const [tarek, ida] = await gruppe(page, browser, server, 'Tarek', 'Ida');
  await legeAusflugAn(page, 2);
  await tarek!.goto(page.url());
  await stimme(tarek!, ERSTES, 'Nein').click();
  await expect(page.getByText('Tarek kann nicht, offen: Ida')).toBeVisible();
  for (const p of [tarek!, ida!]) {
    await p.goto('/profil');
    await knopf(p, 'Gruppe verlassen').click();
    await knopf(p, 'Ja, Gruppe verlassen').click();
    await expect(p.getByRole('heading', { name: 'Club der Poeten' })).toBeVisible();
  }
  await expect(page.getByText('Alle können.')).toHaveCount(2);
  await expect(page.getByText('Passt am besten').locator('..')).toContainText(ERSTES);
  for (const p of [tarek!, ida!]) await p.context().close();
});
