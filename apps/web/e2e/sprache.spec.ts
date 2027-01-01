import type { Page } from '@playwright/test';
import { neuesMitglied } from './gruppe';
import { expect, test } from './hilfe';

// Zwei Geräte spielen mit, und das zweite meldet sich erst an.
test.describe.configure({ timeout: 60_000 });
test.use({
  // Was eine Seite über den Service Worker holt, sieht `page.route` nicht immer.
  serviceWorkers: 'block',
  // Chromium erlaubt das Mikrofon ohne Frage und spielt darin jede Sekunde einen Ton.
  launchOptions: {
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  },
});

const verlauf = (page: Page) => page.getByRole('log', { name: 'Chat' });
const textfeld = (page: Page) => page.getByRole('textbox', { name: 'Nachricht' });
const mikrofon = (page: Page) => page.getByRole('button', { name: 'Sprachnachricht aufnehmen' });
const senden = (page: Page) => page.getByRole('button', { name: 'Sprachnachricht senden' });
const verwerfen = (page: Page) => page.getByRole('button', { name: 'Aufnahme löschen' });
const leiste = (page: Page) => page.getByRole('group', { name: 'Aufnahme' });
const abspielen = (page: Page) =>
  verlauf(page).getByRole('button', { name: 'Sprachnachricht abspielen' });
const pause = (page: Page) => verlauf(page).getByRole('button', { name: 'Pause' });
const angaben = (page: Page) =>
  verlauf(page).getByRole('button', { name: /^Sprachnachricht, \d+ Sekunden?$/ });

/** Merkt sich, was die App vom Mikrofon bekommt, damit sich prüfen lässt, ob es aus ist. */
const merkeMikrofon = (page: Page) =>
  page.addInitScript(() => {
    const echt = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    const spuren: MediaStreamTrack[] = [];
    Object.assign(window, { spuren });
    navigator.mediaDevices.getUserMedia = async (was) => {
      const strom = await echt(was);
      spuren.push(...strom.getTracks());
      return strom;
    };
  });
const mikrofonAn = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { spuren: MediaStreamTrack[] }).spuren.map(
      (s) => s.readyState === 'live',
    ),
  );

/** Zählt, wie oft die App den Bildschirm wach halten wollte und wie oft sie es gerade tut. */
const merkeBildschirm = (page: Page) =>
  page.addInitScript(() => {
    const bildschirm = { gefragt: 0, wach: 0 };
    const request = async () => {
      bildschirm.gefragt++;
      bildschirm.wach++;
      return { release: async () => void bildschirm.wach-- };
    };
    Object.assign(window, { bildschirm });
    Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true });
  });
const bildschirm = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { bildschirm: { gefragt: number; wach: number } }).bildschirm,
  );
const WACH = { gefragt: 1, wach: 1 };
const FREI = { gefragt: 1, wach: 0 };

const nichtGesendet = (page: Page) => verlauf(page).getByText('Nicht gesendet');
const sendeErneut = (page: Page) => page.getByRole('button', { name: 'Erneut senden' }).click();
/** Was auf dem Gerät noch auf das Senden wartet: Nachrichten und Aufnahmen. */
const abgelegt = (page: Page) =>
  page.evaluate(async () => {
    const dateien = await new Promise<Uint8Array[]>((fertig, fehler) => {
      const oeffnen = indexedDB.open('club-der-poeten-ungesendet', 1);
      oeffnen.onupgradeneeded = () => oeffnen.result.createObjectStore('fotos');
      oeffnen.onerror = () => fehler(oeffnen.error);
      oeffnen.onsuccess = () => {
        const anfrage = oeffnen.result.transaction('fotos').objectStore('fotos').getAll();
        anfrage.onsuccess = () => {
          oeffnen.result.close();
          fertig(anfrage.result);
        };
      };
    });
    return {
      nachrichten: Object.keys(localStorage).filter((n) => n.startsWith('ungesendet/')).length,
      dateien: dateien.map((d) => String.fromCharCode(...d.slice(0, 2000))),
    };
  });
const LEER = { nachrichten: 0, dateien: [] };

async function oeffneChat(page: Page) {
  await merkeMikrofon(page);
  await merkeBildschirm(page);
  await page.goto('/chat');
  await expect(verlauf(page)).toBeVisible();
  const aufbewahrt = page.getByRole('button', { name: 'Ich habe ihn aufbewahrt' });
  await aufbewahrt.click();
  await expect(aufbewahrt).toHaveCount(0);
}

async function nimmAuf(page: Page, bis = '0:02') {
  await mikrofon(page).click();
  await expect(leiste(page)).toContainText(bis);
}

async function sendeAufnahme(page: Page, bis?: string) {
  const vorher = await angaben(page).count();
  await nimmAuf(page, bis);
  await senden(page).click();
  await expect(angaben(page)).toHaveCount(vorher + 1);
  // Erst wenn der Server sie hat, lässt sich das Menü öffnen.
  await expect(angaben(page).last()).toBeEnabled();
}

/** Zu jeder Sprachnachricht, ob sie gerade läuft. */
const laufende = (page: Page) =>
  verlauf(page)
    .locator('audio')
    .evaluateAll((alle) => alle.map((a) => !(a as HTMLAudioElement).paused));

/** Wie viele Balken der letzten Sprachnachricht schon blau sind. */
const gespielt = (page: Page) =>
  angaben(page)
    .last()
    .evaluate((el) => {
      const farben = [...el.querySelectorAll('[aria-hidden] > span')].map(
        (b) => getComputedStyle(b).backgroundColor,
      );
      return farben.filter((f) => f !== farben.at(-1)).length;
    });

test('eine Sprachnachricht kommt verschlüsselt an und lässt sich abspielen und pausieren', async ({
  page,
  browser,
  server,
}) => {
  await oeffneChat(page);
  const tarek = await neuesMitglied(page, browser, server, 'Tarek');
  await oeffneChat(tarek);

  const hochgeladen: { url: string; bytes: Buffer }[] = [];
  page.on('request', (a) => {
    if (a.method() === 'PUT' && a.url().includes('/api/dateien/'))
      hochgeladen.push({ url: a.url(), bytes: a.postDataBuffer()! });
  });
  const nachricht = page.waitForRequest(
    (a) => a.method() === 'POST' && a.url().endsWith('/api/nachrichten'),
  );
  await sendeAufnahme(page, '0:03');
  expect(await mikrofonAn(page)).toEqual([false]);
  await expect.poll(() => bildschirm(page)).toEqual(FREI);
  await expect(leiste(page)).toHaveCount(0);
  await expect(mikrofon(page)).toBeFocused();

  await expect(angaben(tarek)).toHaveAccessibleName(/, [34] Sekunden$/);
  // Der Ton ist zu sehen, und zwar nicht überall gleich laut.
  const hoehen = await angaben(tarek).evaluate((el) =>
    [...el.querySelectorAll<HTMLElement>('[aria-hidden] > span')].map((b) => b.style.height),
  );
  expect(new Set(hoehen).size).toBeGreaterThan(1);

  await abspielen(tarek).click();
  await expect(pause(tarek)).toBeVisible();
  await expect.poll(() => gespielt(tarek)).toBeGreaterThan(5);
  await pause(tarek).click();
  await expect(abspielen(tarek)).toBeVisible();
  const stelle = await gespielt(tarek);
  expect(stelle).toBeGreaterThan(5);
  await abspielen(tarek).click();
  await expect.poll(() => gespielt(tarek)).toBeGreaterThan(stelle);
  // Am Ende steht sie wieder am Anfang und lässt sich noch einmal hören.
  await expect(abspielen(tarek)).toBeVisible();
  await expect.poll(() => gespielt(tarek)).toBe(0);
  await abspielen(tarek).click();
  await expect(pause(tarek)).toBeVisible();

  // Der Server bekam dieselbe Aufnahme, aber nicht lesbar.
  const klar = Buffer.from(
    await tarek.evaluate(async () => {
      const { src } = document.querySelector('audio')!;
      return [...new Uint8Array(await (await fetch(src)).arrayBuffer())];
    }),
  );
  expect(hochgeladen).toHaveLength(1);
  const { url, bytes: geheim } = hochgeladen[0]!;
  expect(klar.length).toBeGreaterThan(1000);
  expect(geheim.length).toBe(klar.length + 28);
  for (const teil of ['webm', 'Opus', klar.subarray(0, 16), klar.subarray(500, 516)])
    expect(geheim.includes(teil)).toBe(false);
  expect(Object.keys((await nachricht).postDataJSON()).sort()).toEqual(['datei', 'id', 'inhalt']);

  // Mit der Nachricht verschwindet auch die Aufnahme.
  const datei = url.split('?')[0]!;
  expect((await tarek.request.get(datei)).status()).toBe(200);
  await angaben(page).click();
  const menue = page.getByRole('dialog', { name: 'Nachricht von Merle' });
  await menue.getByRole('button', { name: 'Löschen' }).click();
  await menue.getByRole('button', { name: 'Für alle löschen' }).click();
  await expect(tarek.getByText('Diese Nachricht wurde gelöscht')).toBeVisible();
  for (const p of [page, tarek]) await expect(angaben(p)).toHaveCount(0);
  expect((await tarek.request.get(datei)).status()).toBe(404);
  await tarek.context().close();
});

test('ohne Text steht beim Textfeld ein Mikrofon, und eine Aufnahme lässt sich verwerfen', async ({
  page,
}) => {
  await oeffneChat(page);
  const pfeil = page.getByRole('button', { name: 'Senden', exact: true });
  await expect(mikrofon(page)).toBeVisible();
  await expect(pfeil).toHaveCount(0);
  await textfeld(page).fill('Hallo');
  await expect(pfeil).toBeVisible();
  await expect(mikrofon(page)).toHaveCount(0);
  await textfeld(page).fill('');

  let uploads = 0;
  page.on('request', (a) => void (a.url().includes('/api/dateien/') && uploads++));
  await mikrofon(page).focus();
  await page.keyboard.press('Enter');
  await expect(leiste(page)).toBeFocused();
  await expect(textfeld(page)).toBeHidden();
  await expect(leiste(page)).toContainText('0:02');
  expect(await mikrofonAn(page)).toEqual([true]);
  expect(await bildschirm(page)).toEqual(WACH);
  // Solange etwas aufgenommen ist, lädt keine neue Version die Seite neu.
  await expect(page.locator('[data-entwurf]')).toHaveCount(1);
  // Der Ton des Mikrofons schlägt aus.
  const lautester = () =>
    leiste(page).evaluate((el) =>
      Math.max(
        ...[...el.querySelectorAll<HTMLElement>('[aria-hidden] > span')].map((b) =>
          parseFloat(b.style.height),
        ),
      ),
    );
  await expect.poll(lautester).toBeGreaterThan(12);

  await verwerfen(page).click();
  await expect(leiste(page)).toHaveCount(0);
  await expect(mikrofon(page)).toBeFocused();
  await expect(textfeld(page)).toBeVisible();
  expect(await mikrofonAn(page)).toEqual([false]);
  await expect.poll(() => bildschirm(page)).toEqual(FREI);
  await expect(angaben(page)).toHaveCount(0);
  expect(uploads).toBe(0);
});

test('nach zwei Minuten endet die Aufnahme und lässt sich noch senden', async ({ page }) => {
  await oeffneChat(page);
  await page.clock.install();
  await nimmAuf(page, '0:01');
  await page.clock.fastForward(110_000);
  await expect(leiste(page)).toContainText('1:5');
  expect(await mikrofonAn(page)).toEqual([true]);
  expect(await bildschirm(page)).toEqual(WACH);
  await page.clock.fastForward(10_000);
  await expect(page.getByText('Mehr als 2 Minuten gehen nicht.')).toBeVisible();
  await expect(leiste(page)).toContainText('2:0');
  expect(await mikrofonAn(page)).toEqual([false]);
  await expect.poll(() => bildschirm(page)).toEqual(FREI);
  await senden(page).click();
  await expect(angaben(page)).toHaveAccessibleName('Sprachnachricht, 120 Sekunden');
  await expect(leiste(page)).toHaveCount(0);
});

test('wer den Chat verlässt, verwirft die Aufnahme, und das Mikrofon geht aus', async ({
  page,
}) => {
  await oeffneChat(page);
  const zumStart = page.getByRole('navigation').getByRole('link', { name: 'Start' });
  const zuChat = page.getByRole('navigation').getByRole('link', { name: 'Chat' });
  await nimmAuf(page, '0:01');
  await zumStart.click();
  await expect(verlauf(page)).toHaveCount(0);
  await expect.poll(() => mikrofonAn(page)).toEqual([false]);
  await expect.poll(() => bildschirm(page)).toEqual(FREI);
  await zuChat.click();
  await expect(mikrofon(page)).toBeVisible();
  await expect(leiste(page)).toHaveCount(0);
  await expect(angaben(page)).toHaveCount(0);

  // Auch wenn die Erlaubnis erst kommt, wenn der Chat schon zu ist.
  await page.evaluate(() => {
    const bisher = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    const frei = new Promise((fertig) => window.addEventListener('erlaubt', fertig));
    navigator.mediaDevices.getUserMedia = async (was) => {
      await frei;
      return bisher(was);
    };
  });
  await mikrofon(page).click();
  await zumStart.click();
  await expect(verlauf(page)).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event('erlaubt')));
  await expect.poll(() => mikrofonAn(page)).toEqual([false, false]);
  expect(await bildschirm(page)).toEqual(FREI);
});

test('liegt die App im Hintergrund, geht das Mikrofon aus, und das Bisherige bleibt', async ({
  page,
}) => {
  await oeffneChat(page);
  await nimmAuf(page, '0:01');
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(page.getByText('Die Aufnahme wurde unterbrochen.')).toBeVisible();
  expect(await mikrofonAn(page)).toEqual([false]);
  await expect.poll(() => bildschirm(page)).toEqual(FREI);
  await senden(page).click();
  await expect(angaben(page)).toHaveCount(1);
});

test('hält der Browser den Bildschirm nicht wach, läuft die Aufnahme trotzdem', async ({
  page,
}) => {
  const fehler: Error[] = [];
  page.on('pageerror', (f) => fehler.push(f));
  await oeffneChat(page);
  for (const wie of ['fehlt', 'lehnt ab'] as const) {
    await page.evaluate((wie) => {
      const request = () => Promise.reject(new DOMException('', 'NotAllowedError'));
      const value = wie === 'fehlt' ? undefined : { request };
      Object.defineProperty(navigator, 'wakeLock', { value, configurable: true });
    }, wie);
    await sendeAufnahme(page, '0:01');
  }
  await expect(page.getByRole('alert')).toHaveCount(0);

  // Stimmt er erst zu, wenn die Aufnahme schon vorbei ist, bleibt der Bildschirm nicht an.
  await page.evaluate(() => {
    const frei = new Promise((fertig) => window.addEventListener('wach', fertig));
    const { bildschirm } = window as unknown as { bildschirm: { gefragt: number; wach: number } };
    const request = async () => {
      await frei;
      bildschirm.gefragt++;
      bildschirm.wach++;
      return { release: async () => void bildschirm.wach-- };
    };
    Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true });
  });
  await nimmAuf(page, '0:01');
  await verwerfen(page).click();
  await page.evaluate(() => window.dispatchEvent(new Event('wach')));
  await expect.poll(() => bildschirm(page)).toEqual(FREI);
  expect(fehler).toEqual([]);
});

test('es läuft immer nur eine Sprachnachricht, und beim Aufnehmen keine', async ({ page }) => {
  await oeffneChat(page);
  await sendeAufnahme(page, '0:04');
  await sendeAufnahme(page, '0:04');
  await abspielen(page).first().click();
  await expect.poll(() => laufende(page)).toEqual([true, false]);
  await abspielen(page).click();
  await expect.poll(() => laufende(page)).toEqual([false, true]);
  await mikrofon(page).click();
  await expect.poll(() => laufende(page)).toEqual([false, false]);
  // Solange das Mikrofon an ist, lässt sich auch nichts starten.
  await expect(leiste(page)).toBeVisible();
  for (const knopf of await abspielen(page).all()) await expect(knopf).toBeDisabled();
  await verwerfen(page).click();
  for (const knopf of await abspielen(page).all()) await expect(knopf).toBeEnabled();

  // Was während der Frage nach dem Mikrofon startet, hört mit der Aufnahme auf.
  await page.evaluate(() => {
    const bisher = navigator.mediaDevices.getUserMedia;
    const frei = new Promise((fertig) => window.addEventListener('erlaubt', fertig));
    navigator.mediaDevices.getUserMedia = async (was) => {
      await frei;
      return bisher(was);
    };
  });
  await mikrofon(page).click();
  await abspielen(page).first().click();
  await expect.poll(() => laufende(page)).toEqual([true, false]);
  await page.evaluate(() => window.dispatchEvent(new Event('erlaubt')));
  await expect(leiste(page)).toBeVisible();
  await expect.poll(() => laufende(page)).toEqual([false, false]);
  await verwerfen(page).click();

  // Lädt die erste noch, und inzwischen läuft die zweite, bleibt es dabei.
  const freigaben = new Map<string, () => void>();
  await page.route('**/api/dateien/*', async (r) => {
    await new Promise<void>((frei) => freigaben.set(r.request().url(), frei));
    await r.continue();
  });
  const reihenfolge: string[] = [];
  page.on('request', (a) => {
    if (a.url().includes('/api/dateien/')) reihenfolge.push(a.url());
  });
  await page.reload();
  await expect(abspielen(page)).toHaveCount(2);
  await expect.poll(() => freigaben.size).toBe(2);
  await abspielen(page).first().click();
  await expect(abspielen(page).first()).toHaveAttribute('aria-busy', 'true');
  await abspielen(page).last().click();
  freigaben.get(reihenfolge[1]!)!();
  await expect.poll(() => laufende(page)).toEqual([false, true]);
  freigaben.get(reihenfolge[0]!)!();
  await expect(abspielen(page)).toHaveAttribute('aria-busy', 'false');
  expect(await laufende(page)).toEqual([false, true]);

  // Wer es sich beim Laden anders überlegt und wieder die erste antippt, hört die erste.
  freigaben.clear();
  reihenfolge.length = 0;
  await page.reload();
  await expect.poll(() => freigaben.size).toBe(2);
  await abspielen(page).first().click();
  await abspielen(page).last().click();
  await abspielen(page).first().click();
  for (const url of reihenfolge) freigaben.get(url)!();
  await expect.poll(() => laufende(page)).toEqual([true, false]);
});

test('eine nicht gesendete Sprachnachricht bleibt erhalten, kommt nur einmal an und zählt als ungelesen', async ({
  page,
  browser,
  server,
}) => {
  await oeffneChat(page);
  const tarek = await neuesMitglied(page, browser, server, 'Tarek');
  await tarek.goto('/');
  const navigation = (p: Page, name: RegExp) =>
    p.getByRole('navigation').getByRole('link', { name });

  // Das Senden scheitert erst, wenn der Chat schon verlassen ist.
  let brichAb = () => {};
  const abbruch = new Promise<void>((fertig) => (brichAb = fertig));
  await page.route('**/api/dateien/*', async (r) => {
    await abbruch;
    await r.abort();
  });
  await nimmAuf(page);
  // Zweimal getippt ist trotzdem nur eine Nachricht.
  await senden(page).dblclick();
  await expect(leiste(page)).toHaveCount(0);
  await expect(page.getByRole('status').getByText('Sprachnachricht wird gesendet')).toBeVisible();
  await expect(angaben(page)).toHaveCount(1);
  await expect(angaben(page)).toBeDisabled();
  await navigation(page, /^Start/).click();
  await expect(verlauf(page)).toHaveCount(0);
  brichAb();
  await navigation(page, /^Chat/).click();
  await expect(nichtGesendet(page)).toBeVisible();

  // Auf dem Gerät liegt sie nicht lesbar.
  const liegt = await abgelegt(page);
  expect(liegt.nachrichten).toBe(1);
  expect(liegt.dateien).toHaveLength(1);
  expect(liegt.dateien[0]!.length).toBeGreaterThan(1000);
  for (const wort of ['webm', 'Opus']) expect(liegt.dateien[0]).not.toContain(wort);

  // Auch nach dem Neuladen ist sie da und lässt sich anhören.
  await page.reload();
  await expect(nichtGesendet(page)).toBeVisible();
  await expect(angaben(page)).toHaveAccessibleName(/, [23] Sekunden$/);
  await abspielen(page).click();
  await expect.poll(() => gespielt(page)).toBeGreaterThan(5);
  await page.unroute('**/api/dateien/*');

  // Jetzt kommt alles an, nur die Antwort des Servers geht verloren.
  let gespeichert = 0;
  await page.routeWebSocket('**/api/ws', () => {});
  await page.reload();
  await expect(nichtGesendet(page)).toBeVisible();
  await page.route('**/api/nachrichten', async (r) => {
    if (r.request().method() !== 'POST') return r.fulfill({ json: [] });
    gespeichert = (await r.fetch()).status();
    await r.abort();
  });
  await sendeErneut(page);
  await expect.poll(() => gespeichert).toBe(201);
  await expect(nichtGesendet(page)).toBeVisible();
  await page.unroute('**/api/nachrichten');
  await sendeErneut(page);
  await expect.poll(() => abgelegt(page)).toEqual(LEER);
  await expect(nichtGesendet(page)).toHaveCount(0);
  await page.reload();
  await expect(angaben(page)).toHaveCount(1);
  await expect(angaben(page)).toBeEnabled();

  await expect(navigation(tarek, /^Chat/)).toHaveAccessibleName('Chat, 1 ungelesen');
  await navigation(tarek, /^Chat/).click();
  await expect(verlauf(tarek).getByText('1 neue Nachricht')).toBeVisible();
  await abspielen(tarek).click();
  await expect.poll(() => gespielt(tarek)).toBeGreaterThan(5);
  await tarek.context().close();
});

test('eine verworfene Sprachnachricht bleibt nicht auf dem Gerät liegen', async ({ page }) => {
  await oeffneChat(page);
  await page.route('**/api/dateien/*', (r) => r.abort());
  await nimmAuf(page, '0:01');
  await senden(page).click();
  await expect(nichtGesendet(page)).toBeVisible();
  await page.getByRole('button', { name: 'Verwerfen' }).click();
  await expect(angaben(page)).toHaveCount(0);
  await expect.poll(() => abgelegt(page)).toEqual(LEER);
});

test('auf eine Sprachnachricht lässt sich antworten, auch mit einer', async ({ page }) => {
  await oeffneChat(page);
  await sendeAufnahme(page, '0:01');
  await angaben(page).click();
  await page
    .getByRole('dialog', { name: 'Nachricht von Merle' })
    .getByRole('button', { name: 'Antworten' })
    .click();
  await expect(page.getByText('Antwort an Merle: Sprachnachricht')).toBeVisible();
  await sendeAufnahme(page, '0:01');
  await expect(page.getByText('Antwort an Merle')).toHaveCount(0);
  await page.getByRole('button', { name: 'Antwort auf Merle: Sprachnachricht' }).click();
  await expect(angaben(page).first()).toBeFocused();
});

for (const [name, text] of [
  ['NotAllowedError', 'Das Mikrofon ist gesperrt. Erlaube es'],
  ['NotFoundError', 'Kein Mikrofon gefunden. Schließ eins an.'],
  ['NotReadableError', 'Prüfe, ob eine andere App das Mikrofon benutzt.'],
] as const)
  test(`geht das Mikrofon nicht (${name}), steht da, was zu tun ist`, async ({ page }) => {
    await oeffneChat(page);
    await page.evaluate((name) => {
      navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('', name));
    }, name);
    await mikrofon(page).click();
    await expect(page.getByRole('alert')).toContainText(text);
    await expect(leiste(page)).toHaveCount(0);
    // Schreiben geht weiter, und danach ist der Hinweis weg.
    await textfeld(page).fill('Dann eben so');
    await page.getByRole('button', { name: 'Senden', exact: true }).click();
    await expect(verlauf(page).getByText('Dann eben so')).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
  });

test('kann der Browser gar nicht aufnehmen, steht da, welcher es kann', async ({ page }) => {
  await oeffneChat(page);
  await page.evaluate(() =>
    Object.defineProperty(navigator, 'mediaDevices', { value: undefined, configurable: true }),
  );
  await mikrofon(page).click();
  await expect(page.getByRole('alert')).toContainText('Öffne die App in Safari oder Chrome.');
});
