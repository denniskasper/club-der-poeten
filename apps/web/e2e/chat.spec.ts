import type { Browser, Locator, Page } from '@playwright/test';
import jsQR from 'jsqr';
import { expect, GAST, test } from './hilfe';

// Hier spielen bis zu drei Geräte mit, und jedes meldet sich erst an.
test.describe.configure({ timeout: 90_000 });
// Was eine Seite über den Service Worker holt, sieht `page.route` nicht immer.
test.use({ serviceWorkers: 'block' });

const TITEL_OHNE = 'Dieses Gerät kann den Chat noch nicht lesen';
const verlauf = (page: Page) => page.getByRole('log', { name: 'Chat' });
const qrCode = (page: Page) => page.getByRole('img', { name: 'QR-Code' });

/** Zeigt dieser Seite statt der Kamera ein Bild, sobald `halteVor` eines setzt. */
const simuliereKamera = (page: Page) =>
  page.addInitScript(() => {
    const leinwand = document.createElement('canvas');
    leinwand.width = 640;
    leinwand.height = 480;
    const stift = leinwand.getContext('2d')!;
    let bild: HTMLImageElement | undefined;
    const zeichne = () => {
      stift.fillStyle = '#777';
      stift.fillRect(0, 0, 640, 480);
      if (bild) stift.drawImage(bild, 140, 60, 360, 360);
      if (w.kameras.some((k) => k.readyState === 'live')) setTimeout(zeichne, 100);
    };
    const w = window as unknown as Kamera;
    w.halteVor = async (src) => {
      const neu = new Image();
      neu.src = src;
      await neu.decode();
      bild = neu;
    };
    w.kameras = [];
    navigator.mediaDevices.getUserMedia = async () => {
      const strom = leinwand.captureStream(10);
      w.kameras.push(...strom.getTracks());
      zeichne();
      return strom;
    };
  });
interface Kamera {
  halteVor: (src: string) => Promise<void>;
  kameras: MediaStreamTrack[];
}

const fotografiere = async (was: Locator) =>
  `data:image/png;base64,${(await was.screenshot()).toString('base64')}`;
const halteVor = (page: Page, bild: string) =>
  page.evaluate((src) => (window as unknown as Kamera).halteVor(src), bild);
const kameraAn = (page: Page) =>
  page.evaluate(() => (window as unknown as Kamera).kameras.some((k) => k.readyState === 'live'));

/** Liest den QR-Code vom Bildschirm, so wie es jede fremde App könnte. */
async function liesQr(page: Page, bild: string) {
  const { daten, breite, hoehe } = await page.evaluate(async (src) => {
    const img = new Image();
    img.src = src;
    await img.decode();
    const leinwand = document.createElement('canvas');
    leinwand.width = img.width;
    leinwand.height = img.height;
    const stift = leinwand.getContext('2d')!;
    stift.drawImage(img, 0, 0);
    const { data } = stift.getImageData(0, 0, img.width, img.height);
    return { daten: [...data], breite: img.width, hoehe: img.height };
  }, bild);
  return jsQR(new Uint8ClampedArray(daten), breite, hoehe)!.data;
}

/** Merle lädt ein, und die Person tritt auf ihrem eigenen Gerät bei. */
async function tritBei(
  page: Page,
  browser: Browser,
  server: { codeAn: (email: string) => Promise<string> },
  name: string,
) {
  await page.goto('/einladen');
  await page.getByRole('button', { name: 'Einladungslink erstellen' }).click();
  const link = await page.getByRole('textbox', { name: 'Einladungslink' }).inputValue();
  const neu = await neuesGeraet(browser);
  await neu.goto(link);
  await neu.getByRole('textbox', { name: 'Dein Name' }).fill(name);
  await gibEmailUndCode(neu, server, `${name.toLowerCase()}@example.org`, 'Beitreten');
  await expect(neu.getByRole('link', { name: `Profil von ${name}` })).toBeVisible();
  return neu;
}

async function neuesGeraet(browser: Browser) {
  const neu = await (await browser.newContext(GAST)).newPage();
  await simuliereKamera(neu);
  return neu;
}

async function gibEmailUndCode(
  page: Page,
  server: { codeAn: (email: string) => Promise<string> },
  email: string,
  knopf: string,
) {
  await page.getByRole('textbox', { name: 'E-Mail-Adresse' }).fill(email);
  await page.getByRole('button', { name: 'Code schicken' }).click();
  await expect(page.getByRole('heading', { name: 'Gib den Code ein' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Code' }).fill(await server.codeAn(email));
  await page.getByRole('button', { name: knopf, exact: true }).click();
}

async function zeigeCode(page: Page) {
  await page.goto('/profil');
  await page.getByRole('link', { name: 'Gerät hinzufügen' }).click();
  await expect(qrCode(page)).toBeVisible();
  return fotografiere(qrCode(page));
}

/** Vom Hinweis im Chat über die Kamera bis zum lesbaren Verlauf. */
async function scanne(page: Page, bild: string) {
  await page.goto('/chat');
  await expect(page.getByRole('heading', { name: TITEL_OHNE })).toBeVisible();
  await page.getByRole('link', { name: 'Code scannen' }).click();
  await expect(page.getByLabel('Kamerabild')).toBeVisible();
  await halteVor(page, bild);
  await expect(verlauf(page)).toBeVisible();
  await expect(page).toHaveURL('/chat');
  expect(await kameraAn(page)).toBe(false);
}

async function schreibe(page: Page, text: string) {
  await page.getByRole('textbox', { name: 'Nachricht' }).fill(text);
  await page.getByRole('button', { name: 'Senden' }).click();
}

test('zwei Mitglieder schreiben sich live, und ein neues Gerät liest danach alles mit', async ({
  page,
  browser,
  server,
}) => {
  const verschickt: string[] = [];
  const gesehen: string[] = [];
  const belausche = (p: Page) => {
    p.on('request', (a) =>
      verschickt.push(a.url(), a.postData() ?? '', JSON.stringify(a.headers())),
    );
    p.on('websocket', (ws) => ws.on('framesent', (f) => verschickt.push(String(f.payload))));
  };
  const merke = async (p: Page) => gesehen.push(await p.locator('body').innerText());
  belausche(page);

  await page.goto('/');
  await page.getByRole('link', { name: 'Chat' }).click();
  await expect(verlauf(page)).toBeVisible();
  await schreibe(page, 'Ist hier schon jemand?');
  await expect(verlauf(page).getByText('Ist hier schon jemand?')).toBeVisible();

  const tarek = await tritBei(page, browser, server, 'Tarek');
  belausche(tarek);
  await tarek.goto('/chat');
  await expect(tarek.getByRole('heading', { name: TITEL_OHNE })).toBeVisible();
  await expect(tarek.getByRole('textbox')).toHaveCount(0);
  await merke(tarek);

  const code = await zeigeCode(page);
  await merke(page);
  await scanne(tarek, code);
  await expect(verlauf(tarek).getByText('Ist hier schon jemand?')).toBeVisible();

  // Beide haben den Chat offen. Nichts wird neu geladen.
  await page.goto('/chat');
  await expect(verlauf(page)).toBeVisible();
  await schreibe(tarek, 'Ja, ich!');
  await expect(verlauf(page).getByText('Ja, ich!')).toBeVisible();
  await schreibe(page, 'Schön, dass du da bist');
  await expect(verlauf(tarek).getByText('Schön, dass du da bist')).toBeVisible();

  // Tarek schaltet sein zweites Gerät mit dem ersten frei.
  const zweites = await neuesGeraet(browser);
  belausche(zweites);
  await zweites.goto('/');
  await gibEmailUndCode(zweites, server, 'tarek@example.org', 'Anmelden');
  await expect(zweites.getByRole('link', { name: 'Profil von Tarek' })).toBeVisible();
  await scanne(zweites, await zeigeCode(tarek));
  for (const text of ['Ist hier schon jemand?', 'Ja, ich!', 'Schön, dass du da bist'])
    await expect(verlauf(zweites).getByText(text)).toBeVisible();
  await schreibe(page, 'Und jetzt alle');
  await expect(verlauf(zweites).getByText('Und jetzt alle')).toBeVisible();
  await zweites.reload();
  await expect(verlauf(zweites).getByText('Und jetzt alle')).toBeVisible();
  await merke(zweites);

  // Nichts davon hat ein Gerät lesbar verlassen, auch nicht in einer Adresse.
  const geheimnis = (await liesQr(page, code)).split('.').at(-1)!;
  expect(geheimnis).toHaveLength(43);
  const alles = verschickt.join('\n');
  expect(alles).toContain('/api/nachrichten');
  expect(alles).toContain('"daten":');
  for (const wort of [geheimnis, 'schon jemand', 'Ja, ich', 'dass du da bist', 'jetzt alle']) {
    expect(alles.includes(wort), wort).toBe(false);
    expect(alles.includes(encodeURIComponent(wort)), wort).toBe(false);
  }
  expect(gesehen.join('\n')).not.toMatch(/gruppenschlüssel/i);
  await tarek.context().close();
  await zweites.context().close();
});

test('der QR-Code verschwindet nach 60 Sekunden und lässt sich neu anzeigen', async ({ page }) => {
  await page.clock.install();
  await page.goto('/geraet');
  await expect(qrCode(page)).toBeVisible();
  await expect(page.getByText(/Verschwindet in \d+ Sekunden/)).toBeVisible();
  await page.clock.runFor(55_000);
  await expect(qrCode(page)).toBeVisible();
  await page.clock.runFor(6_000);
  await expect(qrCode(page)).toHaveCount(0);
  await expect(page.getByText('Der Code ist ausgeblendet.')).toBeVisible();
  await page.getByRole('button', { name: 'Neuen Code zeigen' }).click();
  await expect(qrCode(page)).toBeVisible();
  await page.clock.runFor(61_000);
  await expect(qrCode(page)).toHaveCount(0);
});

test('der Verlauf zeigt Tage, Namen und Uhrzeiten und fasst Aufeinanderfolgendes zusammen', async ({
  page,
  browser,
  server,
}) => {
  const tarek = await tritBei(page, browser, server, 'Tarek');
  await scanne(tarek, await zeigeCode(page));
  await page.goto('/chat');
  await expect(verlauf(page)).toBeVisible();
  const um = (tage: number, zeit: string) => {
    const tag = new Date(Date.now() + tage * 86_400_000).toLocaleDateString('sv-SE', {
      timeZone: 'Europe/Berlin',
    });
    const versatz = new Date(`${tag}T${zeit}:00Z`)
      .toLocaleString('en', { timeZone: 'Europe/Berlin', timeZoneName: 'longOffset' })
      .match(/GMT([+-]\d\d:\d\d)/)![1];
    return server.stelleUhr(`${tag}T${zeit}:00${versatz}`);
  };
  const schreibeUndWarte = async (von: Page, text: string) => {
    await schreibe(von, text);
    await expect(verlauf(page).getByText(text, { exact: true })).toBeVisible();
  };

  await um(-1, '18:05');
  await schreibeUndWarte(tarek, 'Eins');
  await um(-1, '18:12');
  await schreibeUndWarte(tarek, 'Zwei');
  await um(-1, '18:30');
  await schreibeUndWarte(tarek, 'Drei');
  await um(0, '09:15');
  await schreibeUndWarte(page, 'Vier');

  // Name und Uhrzeit stehen nur am Anfang eines Blocks, der nach zehn Minuten endet.
  const zeilen = (await verlauf(page).innerText()).split('\n').filter((z) => z.trim());
  expect(zeilen).toEqual([
    'Gestern',
    ...['Ta', 'Tarek', '18:05', 'Eins', 'Zwei'],
    ...['Ta', 'Tarek', '18:30', 'Drei'],
    'Heute',
    ...['09:15', 'Vier'],
  ]);
  await tarek.context().close();
});

test('ein fremder Code und eine gesperrte Kamera erklären, was zu tun ist', async ({
  page,
  browser,
  server,
}) => {
  const tarek = await tritBei(page, browser, server, 'Tarek');
  await tarek.goto('/geraet');
  await expect(tarek.getByLabel('Kamerabild')).toBeVisible();
  // Der Code einer anderen Gruppe sieht richtig aus, passt aber nicht.
  const fremder = await neuesGeraet(browser);
  await fremder.route('**/api/ich', (r) =>
    r.fulfill({ json: { id: 'x', name: 'Ida', kuerzel: 'Id', email: 'ida@example.org' } }),
  );
  await fremder.route('**/api/mitglieder', (r) =>
    r.fulfill({ json: [{ id: 'x', name: 'Ida', kuerzel: 'Id' }] }),
  );
  let stand: unknown = null;
  await fremder.route('**/api/schluessel', async (r) => {
    if (r.request().method() === 'GET') return r.fulfill({ json: stand });
    stand = r.request().postDataJSON();
    await r.fulfill({ status: 204 });
  });
  await fremder.goto('/geraet');
  await expect(qrCode(fremder)).toBeVisible();
  await halteVor(tarek, await fotografiere(qrCode(fremder)));
  await expect(tarek.getByRole('alert')).toContainText('gehört nicht zu diesem Club');
  // Danach klappt es ohne Umweg mit dem richtigen.
  await halteVor(tarek, await zeigeCode(page));
  await expect(tarek).toHaveURL('/chat');

  const gesperrt = await (await browser.newContext(GAST)).newPage();
  await gesperrt.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      throw new DOMException('', 'NotAllowedError');
    };
  });
  await gesperrt.goto('/geraet');
  await gibEmailUndCode(gesperrt, server, 'tarek@example.org', 'Anmelden');
  await expect(gesperrt.getByRole('alert')).toContainText('Erlaube');
  await expect(gesperrt.getByRole('button', { name: 'Noch einmal versuchen' })).toBeVisible();
  for (const p of [tarek, fremder, gesperrt]) await p.context().close();
});

test('was nicht gesendet wurde, bleibt im Textfeld und kommt danach nur einmal an', async ({
  page,
}) => {
  await page.goto('/chat');
  await expect(verlauf(page)).toBeVisible();
  // Der Server speichert die Nachricht, seine Antwort geht aber verloren.
  await page.route('**/api/nachrichten', async (r) => {
    if (r.request().method() !== 'POST') return r.fallback();
    await r.fetch();
    await r.abort();
  });
  await schreibe(page, 'Kommt das an?');
  await expect(page.getByRole('alert')).toContainText('nicht gesendet');
  await expect(page.getByRole('textbox', { name: 'Nachricht' })).toHaveValue('Kommt das an?');
  await page.unroute('**/api/nachrichten');
  await page.getByRole('button', { name: 'Senden' }).click();
  await expect(page.getByRole('textbox', { name: 'Nachricht' })).toHaveValue('');
  await expect(verlauf(page).getByText('Kommt das an?')).toHaveCount(1);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('Neues holt niemanden weg, der weiter oben liest', async ({ page, browser, server }) => {
  const tarek = await tritBei(page, browser, server, 'Tarek');
  await scanne(tarek, await zeigeCode(page));
  await page.goto('/chat');
  await schreibe(page, `Lang${'\nnoch eine Zeile'.repeat(60)}`);
  await expect(verlauf(page).getByText('Lang')).toBeAttached();
  // Wer unten ist, sieht Neues sofort.
  await schreibe(tarek, 'Unten angekommen');
  await expect(verlauf(page).getByText('Unten angekommen')).toBeInViewport();
  await verlauf(page).evaluate((el) => el.scrollTo({ top: 0 }));
  await schreibe(tarek, 'Noch etwas');
  await expect(verlauf(page).getByText('Noch etwas')).toBeAttached();
  expect(await verlauf(page).evaluate((el) => el.scrollTop)).toBe(0);
  // Eigenes sieht man immer.
  await schreibe(page, 'Von mir');
  await expect(verlauf(page).getByText('Von mir')).toBeInViewport();
  await tarek.context().close();
});

test('was beim ersten Laden dazukommt, fehlt danach nicht', async ({ page, browser, server }) => {
  const tarek = await tritBei(page, browser, server, 'Tarek');
  await scanne(tarek, await zeigeCode(page));
  // Der Server hat den Verlauf schon gelesen, seine Antwort ist aber noch unterwegs.
  let gibFrei = () => {};
  const frei = new Promise<void>((fertig) => (gibFrei = fertig));
  let gelesen = false;
  await page.route(
    '**/api/nachrichten',
    async (r) => {
      const response = await r.fetch();
      gelesen = true;
      await frei;
      // Wer die Anfrage inzwischen abgebrochen hat, braucht die Antwort nicht mehr.
      await r.fulfill({ response }).catch(() => {});
    },
    { times: 1 },
  );
  const gemeldet = page.waitForEvent('websocket').then((ws) =>
    ws.waitForEvent('framereceived', {
      predicate: ({ payload }) => String(payload).includes('"chat"'),
    }),
  );
  await page.goto('/chat');
  await expect.poll(() => gelesen).toBe(true);
  await schreibe(tarek, 'Gerade dazwischen');
  await gemeldet;
  gibFrei();
  await expect(verlauf(page).getByText('Gerade dazwischen')).toBeVisible();
  await tarek.context().close();
});

test('kommt ein neues Mitglied erst nach seiner Nachricht an, steht trotzdem sein Name da', async ({
  page,
  browser,
  server,
}) => {
  const offen = await page.context().newPage();
  await offen.goto('/chat');
  await expect(verlauf(offen)).toBeVisible();
  await offen.waitForLoadState('networkidle');
  let gibFrei = () => {};
  const frei = new Promise<void>((fertig) => (gibFrei = fertig));
  await offen.route('**/api/mitglieder', async (r) => {
    await frei;
    await r.continue();
  });
  const tarek = await tritBei(page, browser, server, 'Tarek');
  await scanne(tarek, await zeigeCode(page));
  await schreibe(tarek, 'Hallo zusammen');
  await expect(verlauf(offen).getByText('Hallo zusammen')).toBeVisible();
  await expect(verlauf(offen).getByText('Tarek', { exact: true })).toHaveCount(0);
  gibFrei();
  await expect(verlauf(offen).getByText('Tarek', { exact: true })).toBeVisible();
  await tarek.context().close();
});

test('ließ sich der Zugang nicht speichern, klappt es mit demselben Code noch einmal', async ({
  page,
  browser,
  server,
}) => {
  const tarek = await tritBei(page, browser, server, 'Tarek');
  await tarek.goto('/geraet');
  await expect(tarek.getByLabel('Kamerabild')).toBeVisible();
  await tarek.evaluate(() => {
    const w = window as unknown as { voll: boolean };
    const { put } = IDBObjectStore.prototype;
    w.voll = true;
    IDBObjectStore.prototype.put = function (...wert) {
      if (w.voll) throw new DOMException('', 'QuotaExceededError');
      return put.apply(this, wert);
    };
  });
  await halteVor(tarek, await zeigeCode(page));
  await expect(tarek.getByRole('alert')).toContainText('nicht speichern');
  await tarek.evaluate(() => void ((window as unknown as { voll: boolean }).voll = false));
  await expect(tarek).toHaveURL('/chat');
  await expect(verlauf(tarek)).toBeVisible();
  await tarek.context().close();
});
