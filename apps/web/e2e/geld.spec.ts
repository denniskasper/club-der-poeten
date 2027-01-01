import type { Browser, Page } from '@playwright/test';
import { bilddatei, waehleBild } from './bild';
import { neuesMitglied } from './gruppe';
import { expect, test } from './hilfe';

// Hier spielen bis zu drei Mitglieder mit.
test.describe.configure({ timeout: 90_000 });
// Was eine Seite über den Service Worker holt, sieht `page.route` nicht immer.
test.use({ serviceWorkers: 'block' });

const verlauf = (page: Page) => page.getByRole('log', { name: 'Chat' });
const knopf = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const wer = (page: Page, name: string) =>
  page.getByRole('group', { name: 'Teilen unter' }).getByRole('button', { name, exact: true });
/** Eine Ausgabe im Verlauf oder auf der Terminseite. */
const ausgabe = (page: Page, titel: string) =>
  page.getByRole('group').filter({ has: page.locator('summary', { hasText: titel }) });

async function gruppe(
  page: Page,
  browser: Browser,
  server: Parameters<typeof neuesMitglied>[2],
  ...namen: string[]
) {
  await page.goto('/');
  await knopf(page, 'Ich habe ihn aufbewahrt').click();
  const andere: Page[] = [];
  for (const name of namen) andere.push(await neuesMitglied(page, browser, server, name));
  return andere;
}

/** Legt als `page` ein Treffen mit feststehendem Datum an und öffnet seine Seite. */
async function legeTreffenAn(page: Page, titel: string) {
  const id = crypto.randomUUID();
  const daten = { id, titel, tag: '2031-05-10', uhrzeit: '18:00' };
  expect((await page.request.post('/api/termine', { data: daten })).ok()).toBe(true);
  await page.goto(`/termin/${id}`);
  await expect(page.getByRole('heading', { name: titel, level: 1 })).toBeVisible();
  return id;
}

async function fuelleAus(page: Page, betrag: string, titel: string) {
  await page.getByRole('textbox', { name: 'Betrag' }).fill(betrag);
  await page.getByRole('textbox', { name: 'Wofür' }).fill(titel);
}

/** Geteilt wird unter allen außer `ohne`. */
async function trageEin(page: Page, betrag: string, titel: string, ...ohne: string[]) {
  await page.goto('/geld');
  await page.getByRole('link', { name: 'Ausgabe eintragen' }).click();
  await fuelleAus(page, betrag, titel);
  for (const name of ohne) await wer(page, name).click();
  await knopf(page, 'Eintragen').click();
  await expect(page).toHaveURL('/geld');
  await expect(ausgabe(page, titel)).toBeVisible();
}

test('eine Ausgabe zum Termin erscheint bei allen mit dem eigenen Anteil', async ({
  page,
  browser,
  server,
}) => {
  const [tarek, ida] = await gruppe(page, browser, server, 'Tarek', 'Ida');
  const id = await legeTreffenAn(page, 'Pizza essen');
  for (const [p, antwort] of [
    [page, 'dabei'],
    [tarek!, 'dabei'],
    [ida!, 'nichtDabei'],
  ] as const) {
    const pfad = new URL(`/api/termine/${id}/antwort`, page.url()).href;
    expect((await p.request.put(pfad, { data: { antwort } })).ok()).toBe(true);
  }
  await expect(page.getByRole('heading', { name: 'Nicht dabei 1' })).toBeVisible();
  const adresse = new URL(page.url()).origin;
  await tarek!.goto(`${adresse}/chat`);
  await ida!.goto(`${adresse}/chat`);
  await expect(verlauf(tarek!)).toContainText('Pizza essen');
  await expect(verlauf(ida!)).toContainText('Pizza essen');

  // Von der Terminseite aus steht der Termin schon fest, und es teilt, wer dabei ist.
  await page.getByRole('link', { name: 'Ausgabe eintragen' }).click();
  await expect(page.getByRole('combobox', { name: 'Termin' })).toHaveValue(id);
  await expect(wer(page, 'Merle')).toHaveAttribute('aria-pressed', 'true');
  await expect(wer(page, 'Tarek')).toHaveAttribute('aria-pressed', 'true');
  await expect(wer(page, 'Ida')).toHaveAttribute('aria-pressed', 'false');
  // Ohne Termin sind es alle.
  await page.getByRole('combobox', { name: 'Termin' }).selectOption('Kein Termin');
  await expect(wer(page, 'Ida')).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('combobox', { name: 'Termin' }).selectOption('Pizza essen');
  await expect(wer(page, 'Ida')).toHaveAttribute('aria-pressed', 'false');
  await fuelleAus(page, '25,01', 'Vier Pizzen');
  await expect(page.getByText('Rund 12,50 € pro Person bei 2 Leuten')).toBeVisible();
  await knopf(page, 'Eintragen').click();

  // Danach geht es zurück zum Termin, der jetzt seine Ausgaben mit Summe zeigt.
  await expect(page.getByRole('heading', { name: 'Geld 25,01 €' })).toBeVisible();
  await expect(ausgabe(page, 'Vier Pizzen')).toBeVisible();
  await page.getByRole('link', { name: 'Ausgabe eintragen' }).click();
  await fuelleAus(page, '10', 'Getränke');
  await knopf(page, 'Eintragen').click();
  await expect(page.getByRole('heading', { name: 'Geld 35,01 €' })).toBeVisible();

  const beiTarek = verlauf(tarek!).getByRole('link', { name: /Vier Pizzen/ });
  await expect(beiTarek).toContainText('Merle hat 25,01 € bezahlt: Vier Pizzen');
  // Den übrigen Cent trägt Merle.
  await expect(beiTarek).toContainText('Dein Anteil: 12,50 €');
  const beiIda = verlauf(ida!).getByRole('link', { name: /Vier Pizzen/ });
  await expect(beiIda).toBeVisible();
  await expect(beiIda).not.toContainText('Dein Anteil');

  await beiTarek.click();
  await expect(tarek!).toHaveURL(/\/geld$/);
  await ausgabe(tarek!, 'Vier Pizzen').locator('summary').click();
  await expect(ausgabe(tarek!, 'Vier Pizzen')).toContainText('Merle (hat bezahlt)12,51 €');
  await ausgabe(tarek!, 'Vier Pizzen').getByRole('link', { name: 'Pizza essen' }).click();
  await expect(tarek!.getByRole('heading', { name: 'Geld 35,01 €' })).toBeVisible();
  for (const p of [tarek!, ida!]) await p.context().close();
});

test('hat noch niemand zugesagt, ist beim Termin niemand vorausgewählt', async ({
  page,
  browser,
  server,
}) => {
  const [tarek] = await gruppe(page, browser, server, 'Tarek');
  const id = await legeTreffenAn(page, 'Pizza essen');
  const pfad = new URL(`/api/termine/${id}/antwort`, page.url()).href;
  const antwort = await tarek!.request.put(pfad, { data: { antwort: 'nichtDabei' } });
  expect(antwort.ok()).toBe(true);
  await expect(page.getByRole('heading', { name: 'Nicht dabei 1' })).toBeVisible();

  await page.getByRole('link', { name: 'Ausgabe eintragen' }).click();
  await expect(page.getByRole('combobox', { name: 'Termin' })).toHaveValue(id);
  for (const name of ['Merle', 'Tarek'])
    await expect(wer(page, name)).toHaveAttribute('aria-pressed', 'false');
  await tarek!.context().close();
});

test('Geld verrechnet nur zwischen je zwei Mitgliedern', async ({ page, browser, server }) => {
  const [tarek, ida] = await gruppe(page, browser, server, 'Tarek', 'Ida');
  const adresse = new URL(page.url()).origin;
  await page.goto('/geld');
  await expect(page.getByText('Du bist mit allen quitt.')).toBeVisible();
  await expect(page.getByText('Noch keine Ausgaben.')).toBeVisible();

  // Je 10 € an Merle. Dann 4 € von Merle an Tarek und 6 € von Ida an Tarek.
  await trageEin(page, '30', 'Hotel');
  await expect(page.getByText('Merle hat für alle bezahlt')).toBeVisible();
  await tarek!.goto(`${adresse}/geld`);
  await expect(tarek!.getByText('Du schuldest Merle')).toContainText('10,00 €');
  await trageEin(tarek!, '8', 'Eis', 'Ida');
  await trageEin(tarek!, '6', 'Kaffee', 'Merle', 'Tarek');

  await expect(page.getByText('Du bekommst')).toBeVisible();
  await expect(page.getByText('16,00 €')).toBeVisible();
  await expect(page.getByText('Tarek schuldet dir')).toContainText('6,00 €');
  await expect(page.getByText('Ida schuldet dir')).toContainText('10,00 €');
  // Ida schuldet beiden. Das über Merle zu verrechnen, wäre kürzer, aber niemand blickt durch.
  const andere = page.getByRole('listitem').filter({ hasText: 'Ida schuldet Tarek' });
  await expect(andere).toContainText('6,00 €');
  await expect(tarek!.getByText('Du schuldest Merle')).toContainText('6,00 €');
  await expect(tarek!.getByText('Ida schuldet dir')).toContainText('6,00 €');
  await ida!.goto(`${adresse}/geld`);
  await expect(ida!.getByText('Du schuldest Merle')).toContainText('10,00 €');
  await expect(ida!.getByText('Du schuldest Tarek')).toContainText('6,00 €');

  // Das Neueste steht oben.
  await expect(ida!.locator('summary')).toHaveText([/Kaffee/, /Eis/, /Hotel/]);
  await expect(ausgabe(ida!, 'Kaffee')).toContainText('Tarek hat für Ida bezahlt');
  await expect(ausgabe(ida!, 'Eis')).toContainText('Tarek hat bezahlt, geteilt mit Merle');
  // Begleichen kann nur, wer beteiligt ist: Ida ihre zwei Schulden, aber nicht die von Tarek.
  await expect(ida!.getByRole('button', { name: /beglichen/ })).toHaveCount(2);
  for (const p of [tarek!, ida!]) await p.context().close();
});

test('löschen kann nur, wer eingetragen hat, auch wenn jemand anderes bezahlt hat', async ({
  page,
  browser,
  server,
}) => {
  const [tarek] = await gruppe(page, browser, server, 'Tarek');
  await tarek!.goto(`${new URL(page.url()).origin}/geld`);
  await page.goto('/ausgabe');
  await fuelleAus(page, '20', 'Kinokarten');
  await page.getByRole('combobox', { name: 'Bezahlt von' }).selectOption('Tarek');
  await knopf(page, 'Eintragen').click();

  await ausgabe(tarek!, 'Kinokarten').locator('summary').click();
  await expect(tarek!.getByText('Eingetragen von Merle, Heute')).toBeVisible();
  await expect(knopf(tarek!, 'Löschen')).toHaveCount(0);

  await page.goto('/geld');
  await ausgabe(page, 'Kinokarten').locator('summary').click();
  await page.route('**/api/ausgaben/*', (r) => r.abort());
  await knopf(page, 'Löschen').click();
  await knopf(page, 'Wirklich löschen').click();
  await expect(page.getByRole('alert')).toContainText('Die Ausgabe ist nicht gelöscht.');
  await expect(page.getByText('Du schuldest Tarek')).toContainText('10,00 €');
  await page.unroute('**/api/ausgaben/*');
  await tarek!.goto(`${new URL(page.url()).origin}/chat`);
  await expect(verlauf(tarek!)).toContainText('Du hast 20,00 € bezahlt: Kinokarten');
  // Auch wer bezahlt hat, sieht seinen Anteil.
  await expect(verlauf(tarek!)).toContainText('Dein Anteil: 10,00 €');
  await knopf(page, 'Wirklich löschen').click();

  await expect(page.getByText('Du bist mit allen quitt.')).toBeVisible();
  await expect(ausgabe(page, 'Kinokarten')).toHaveCount(0);
  await expect(verlauf(tarek!)).toContainText('Ausgabe gelöscht');
  await expect(verlauf(tarek!)).not.toContainText('Kinokarten');
  await tarek!.context().close();
});

test('unvollständige Angaben werden erklärt, und Wiederholtes entsteht nicht doppelt', async ({
  page,
  browser,
  server,
}) => {
  const [tarek] = await gruppe(page, browser, server, 'Tarek');
  await page.goto('/ausgabe');
  const fehler = page.getByRole('alert');
  await knopf(page, 'Eintragen').click();
  await expect(fehler).toHaveText('Gib einen Betrag ein, zum Beispiel 48,50.');
  await page.getByRole('textbox', { name: 'Betrag' }).fill('100.000,01');
  await knopf(page, 'Eintragen').click();
  await expect(fehler).toContainText('Mehr als 100.000,00');
  await page.getByRole('textbox', { name: 'Betrag' }).fill('48,50');
  await knopf(page, 'Eintragen').click();
  await expect(fehler).toHaveText('Schreib dazu, wofür das Geld war.');
  await page.getByRole('textbox', { name: 'Wofür' }).fill('Hotel');
  await wer(page, 'Tarek').click();
  await knopf(page, 'Eintragen').click();
  await expect(fehler).toContainText('Wähle noch jemanden aus');
  await wer(page, 'Merle').click();
  await knopf(page, 'Eintragen').click();
  await expect(fehler).toHaveText('Wähle mindestens eine Person aus.');
  await wer(page, 'Merle').click();
  await wer(page, 'Tarek').click();

  // Der Server trägt die Ausgabe ein, seine Antwort geht aber verloren.
  await page.route('**/api/ausgaben', async (r) => {
    if (r.request().method() !== 'POST') return r.fallback();
    await r.fetch();
    await r.abort();
  });
  await knopf(page, 'Eintragen').click();
  await expect(fehler).toContainText('nicht erreichbar');
  await page.unroute('**/api/ausgaben');
  // Danach stehen dieselben Mitglieder in anderer Reihenfolge da. Es bleibt dieselbe Ausgabe.
  await wer(page, 'Merle').click();
  await wer(page, 'Merle').click();
  await knopf(page, 'Eintragen').click();
  await expect(page).not.toHaveURL(/ausgabe/);
  await page.goto('/geld');
  await expect(ausgabe(page, 'Hotel')).toHaveCount(1);
  await expect(page.getByText('Tarek schuldet dir')).toContainText('24,25 €');
  await tarek!.context().close();
});

test('lassen sich die Ausgaben nicht laden, fehlen im Chat nur ihre Zeilen', async ({
  page,
  browser,
  server,
}) => {
  const [tarek] = await gruppe(page, browser, server, 'Tarek');
  await trageEin(page, '20', 'Kinokarten');
  const adresse = new URL(page.url()).origin;
  await tarek!.route('**/api/ausgaben', (r) => r.abort());
  await tarek!.goto(`${adresse}/chat`);
  const eingabe = tarek!.getByRole('textbox', { name: 'Nachricht' });
  await eingabe.fill('Wer kommt mit ins Kino?');
  await tarek!.getByRole('button', { name: 'Senden' }).click();
  await expect(verlauf(tarek!)).toContainText('Wer kommt mit ins Kino?');
  await expect(verlauf(tarek!)).not.toContainText('bezahlt');

  // Lädt es später doch, ist die Zeile da, und ein Entwurf bleibt stehen.
  await eingabe.fill('Ich bringe');
  await tarek!.unroute('**/api/ausgaben');
  await server.stoppe();
  await server.starte();
  await expect(verlauf(tarek!)).toContainText('Merle hat 20,00 € bezahlt: Kinokarten');
  await expect(verlauf(tarek!)).toContainText('Dein Anteil: 10,00 €');
  await expect(eingabe).toHaveValue('Ich bringe');
  await tarek!.context().close();
});

test('eine neue Ausgabe zählt als ungelesen, bis man ihre Zeile im Chat sieht', async ({
  page,
  browser,
  server,
}) => {
  const [tarek] = await gruppe(page, browser, server, 'Tarek');
  const adresse = new URL(page.url()).origin;
  await tarek!.goto(adresse);
  await page.goto('/chat');
  await page.getByRole('textbox', { name: 'Nachricht' }).fill('Ich hole die Karten');
  await knopf(page, 'Senden').click();
  await expect(tarek!).toHaveTitle('(1) Club der Poeten');
  await trageEin(page, '20', 'Kinokarten');
  await expect(tarek!).toHaveTitle('(2) Club der Poeten');

  // Die Zeile fehlt noch, also hat Tarek sie nicht gelesen.
  let gibFrei = () => {};
  const frei = new Promise<void>((fertig) => (gibFrei = fertig));
  await tarek!.route('**/api/ausgaben', async (r) => {
    await frei;
    await r.continue();
  });
  await tarek!.goto(`${adresse}/chat`);
  await expect(verlauf(tarek!)).toContainText('Ich hole die Karten');
  await tarek!.waitForTimeout(500);
  await expect(tarek!).toHaveTitle('(2) Club der Poeten');
  gibFrei();
  await expect(verlauf(tarek!)).toContainText('Kinokarten');
  await expect(verlauf(tarek!).getByText('2 neue Nachrichten')).toBeVisible();
  await expect(tarek!).toHaveTitle('Club der Poeten');
  await tarek!.context().close();
});

test('ohne Schlüssel bleiben Titel verborgen, Beträge und Schulden aber sichtbar', async ({
  page,
  browser,
  server,
}) => {
  const [tarek] = await gruppe(page, browser, server, 'Tarek');
  await trageEin(page, '20', 'Überraschung');
  // Dieselbe Anmeldung auf einem Gerät, das den Schlüssel noch nicht hat.
  const { cookies } = await tarek!.context().storageState();
  const kontext = await browser.newContext({ storageState: { cookies, origins: [] } });
  const neu = await kontext.newPage();
  await neu.goto(`${new URL(page.url()).origin}/geld`);
  await expect(neu.getByText('Du schuldest Merle')).toContainText('10,00 €');
  await expect(neu.getByText('Titel nicht lesbar')).toBeVisible();
  await expect(neu.getByText('Überraschung')).toHaveCount(0);
  await neu.getByRole('link', { name: 'Ausgabe eintragen' }).click();
  await expect(neu.getByText('Dieses Gerät kann noch nichts eintragen.')).toBeVisible();
  await expect(neu.getByRole('link', { name: 'Code scannen' })).toBeVisible();
  for (const p of [neu, tarek!]) await p.context().close();
});

test('ein Beleg kommt verschlüsselt an, öffnet sich groß und verschwindet mit der Ausgabe', async ({
  page,
  browser,
  server,
  isMobile,
}) => {
  const [tarek] = await gruppe(page, browser, server, 'Tarek');
  await tarek!.goto(`${new URL(page.url()).origin}/geld`);
  await trageEin(page, '8', 'Eis');
  await page.goto('/ausgabe');
  await fuelleAus(page, '48,50', 'Kaiserschmarrn');
  const kamera = knopf(page, 'Kamera');
  if (isMobile) {
    const auswahl = page.waitForEvent('filechooser');
    await kamera.click();
    // `capture` öffnet am Handy direkt die Kamera.
    expect(await (await auswahl).element().getAttribute('capture')).toBe('environment');
  } else await expect(kamera).toBeHidden();

  await waehleBild(page, Buffer.from('kein Bild'));
  await expect(page.getByRole('alert')).toContainText('Dieses Bild lässt sich nicht öffnen.');
  await waehleBild(page, await bilddatei(page));
  await expect(page.getByRole('alert')).toHaveCount(0);
  await knopf(page, 'Beleg entfernen').click();
  await expect(knopf(page, 'Beleg groß ansehen')).toHaveCount(0);
  await waehleBild(page, await bilddatei(page));
  await expect(knopf(page, 'Beleg groß ansehen')).toBeVisible();

  // Der Server trägt die Ausgabe ein, aber seine Antwort geht verloren.
  const hochgeladen = page.waitForRequest(/\/api\/dateien\//);
  const gesendet = page.waitForRequest(
    (r) => r.url().endsWith('/api/ausgaben') && r.method() === 'POST',
  );
  await page.route('**/api/ausgaben', async (r) => {
    if (r.request().method() === 'POST') await r.fetch();
    await r.abort();
  });
  await knopf(page, 'Eintragen').click();
  await expect(page.getByRole('alert')).toContainText('Die Ausgabe ist nicht eingetragen.');
  expect((await hochgeladen).postDataBuffer()!.subarray(0, 2).toString('hex')).not.toBe('ffd8');
  expect((await gesendet).postData()).not.toMatch(/Kaiserschmarrn|breite|image/);
  await page.unroute('**/api/ausgaben');
  await knopf(page, 'Eintragen').click();
  await expect(page).not.toHaveURL(/ausgabe/);

  // Erkennbar ist er schon im Verlauf, geladen wird er erst beim Aufklappen.
  const zeile = ausgabe(tarek!, 'Kaiserschmarrn');
  await expect(zeile).toHaveCount(1);
  await expect(zeile.getByLabel('mit Beleg')).toBeVisible();
  await expect(ausgabe(tarek!, 'Eis').getByLabel('mit Beleg')).toHaveCount(0);
  const geholt: string[] = [];
  tarek!.on('request', (r) => void (r.url().includes('/api/dateien/') && geholt.push(r.url())));
  await zeile.locator('summary').click();
  await zeile.getByRole('button', { name: 'Beleg groß ansehen' }).click();
  expect(geholt).toHaveLength(1);
  const bild = tarek!.getByRole('dialog', { name: 'Beleg' }).getByRole('img', { name: 'Beleg' });
  await expect(bild).toBeVisible();
  // 1200 × 2400 wird auf 800 × 1600 verkleinert und füllt am Handy die ganze Breite.
  expect(await bild.evaluate((i: HTMLImageElement) => [i.naturalWidth, i.naturalHeight])).toEqual([
    800, 1600,
  ]);
  const breite = Math.min(672, tarek!.viewportSize()!.width);
  expect((await bild.boundingBox())!.width).toBeGreaterThan(breite * 0.95);
  await tarek!.keyboard.press('Escape');
  await expect(bild).toBeHidden();

  await page.goto('/geld');
  await ausgabe(page, 'Kaiserschmarrn').locator('summary').click();
  await ausgabe(page, 'Kaiserschmarrn').getByRole('button', { name: 'Löschen' }).click();
  await ausgabe(page, 'Kaiserschmarrn').getByRole('button', { name: 'Wirklich löschen' }).click();
  await expect(zeile).toHaveCount(0);
  expect((await tarek!.request.get(geholt[0]!)).status()).toBe(404);
  await tarek!.context().close();
});

test('ein langer Beleg bleibt lesbar, und wer beim Hochladen weitergeht, bleibt dort', async ({
  page,
  browser,
  server,
}) => {
  const [tarek] = await gruppe(page, browser, server, 'Tarek');
  await page.goto('/');
  await page.getByRole('navigation').getByRole('link', { name: 'Geld' }).click();
  await page.getByRole('link', { name: 'Ausgabe eintragen' }).click();
  await fuelleAus(page, '48,50', 'Großeinkauf');
  await waehleBild(page, await bilddatei(page, 1000, 5000));
  await knopf(page, 'Beleg groß ansehen').click();
  const bild = page.getByRole('dialog', { name: 'Beleg' }).getByRole('img', { name: 'Beleg' });
  await expect(bild).toBeVisible();
  expect(await bild.evaluate((i: HTMLImageElement) => [i.naturalWidth, i.naturalHeight])).toEqual([
    800, 4000,
  ]);
  await page.keyboard.press('Escape');

  let gibFrei = () => {};
  const frei = new Promise<void>((fertig) => (gibFrei = fertig));
  await page.route('**/api/dateien/**', async (r) => {
    await frei;
    await r.continue();
  });
  await knopf(page, 'Eintragen').click();
  await knopf(page, 'Zurück').click();
  await expect(page).toHaveURL(/\/geld$/);
  gibFrei();
  await expect(ausgabe(page, 'Großeinkauf').getByLabel('mit Beleg')).toBeVisible();
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(/\/geld$/);
  await tarek!.context().close();
});
