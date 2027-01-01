import type { Page } from '@playwright/test';
import { neuesMitglied } from './gruppe';
import { expect, test } from './hilfe';

// Zwei Geräte spielen mit, und das zweite meldet sich erst an.
test.describe.configure({ timeout: 60_000 });
// Was eine Seite über den Service Worker holt, sieht `page.route` nicht immer.
test.use({ serviceWorkers: 'block' });

const verlauf = (page: Page) => page.getByRole('log', { name: 'Chat' });
const textfeld = (page: Page) => page.getByRole('textbox', { name: 'Nachricht' });
const vorschau = (page: Page) => page.getByRole('img', { name: 'Ausgewähltes Foto' });
const foto = (page: Page, von = 'Merle') =>
  verlauf(page).getByRole('img', { name: `Foto von ${von}` });
const geladen = (page: Page) => foto(page).locator('img');
const senden = (page: Page) => page.getByRole('button', { name: 'Senden', exact: true }).click();
const nichtGesendet = (page: Page) => verlauf(page).getByText('Nicht gesendet');
const wirdGesendet = (page: Page) =>
  page.getByRole('status').filter({ hasText: 'Foto wird gesendet' });
const sendeErneut = (page: Page) => page.getByRole('button', { name: 'Erneut senden' }).click();
/** Was auf dem Gerät noch auf das Senden wartet: Nachrichten und Fotos. */
const abgelegt = (page: Page) =>
  page.evaluate(async () => {
    const fotos = await new Promise<Uint8Array[]>((fertig, fehler) => {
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
      fotos: fotos.map((f) => String.fromCharCode(...f.slice(0, 2000))),
    };
  });
const LEER = { nachrichten: 0, fotos: [] };

async function oeffneChat(page: Page) {
  await page.goto('/chat');
  await expect(verlauf(page)).toBeVisible();
  const aufbewahrt = page.getByRole('button', { name: 'Ich habe ihn aufbewahrt' });
  await aufbewahrt.click();
  await expect(aufbewahrt).toHaveCount(0);
}

/** Ein Foto wie vom Handy: 2400 × 1200, liegend gespeichert, laut Exif hochkant, mit Aufnahmeort. */
async function handyfoto(page: Page): Promise<Buffer> {
  const jpeg = Buffer.from(
    await page.evaluate(() => {
      const leinwand = document.createElement('canvas');
      leinwand.width = 2400;
      leinwand.height = 1200;
      const stift = leinwand.getContext('2d')!;
      stift.fillStyle = '#2a7';
      stift.fillRect(0, 0, 2400, 1200);
      stift.fillStyle = '#c33';
      stift.fillRect(0, 0, 1200, 1200);
      return leinwand.toDataURL('image/jpeg').split(',')[1]!;
    }),
    'base64',
  );
  const ort = Buffer.from('Aufgenommen am Leuchtturm\0');
  // TIFF mit zwei Einträgen: Ausrichtung 6 und eine Beschreibung.
  const tiff = Buffer.alloc(38 + ort.length);
  tiff.write('II*\0', 0, 'latin1');
  tiff.writeUInt32LE(8, 4);
  tiff.writeUInt16LE(2, 8);
  const eintrag = (stelle: number, art: number, typ: number, anzahl: number, wert: number) => {
    tiff.writeUInt16LE(art, stelle);
    tiff.writeUInt16LE(typ, stelle + 2);
    tiff.writeUInt32LE(anzahl, stelle + 4);
    tiff.writeUInt32LE(wert, stelle + 8);
  };
  eintrag(10, 0x010e, 2, ort.length, 38);
  eintrag(22, 0x0112, 3, 1, 6);
  ort.copy(tiff, 38);
  const exif = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
  const kopf = Buffer.from([0xff, 0xe1, 0, 0]);
  kopf.writeUInt16BE(exif.length + 2, 2);
  return Buffer.concat([jpeg.subarray(0, 2), kopf, exif, jpeg.subarray(2)]);
}

/** Wählt über den Knopf eine Datei aus. */
async function waehle(page: Page, buffer: Buffer, name = 'foto.jpg', mimeType = 'image/jpeg') {
  const auswahl = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Foto auswählen' }).click();
  await (await auswahl).setFiles({ name, mimeType, buffer });
}

const istGeladen = (page: Page) =>
  expect
    .poll(() => geladen(page).evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth))
    .toBeTruthy();

test('am Handy liegen Kamera und Galerie im Textfeld, mit Maus gibt es nur die Dateiauswahl', async ({
  page,
  isMobile,
}) => {
  await oeffneChat(page);
  const kamera = page.getByRole('button', { name: 'Foto aufnehmen' });
  const galerie = page.getByRole('button', { name: 'Foto auswählen' });
  await expect(galerie).toBeVisible();
  if (!isMobile) {
    await expect(kamera).toBeHidden();
    await textfeld(page).fill('Hallo');
    await expect(galerie).toBeVisible();
    return;
  }
  const hochkant = page.viewportSize()!;
  const quer = { width: 840, height: 400 };
  for (const groesse of [hochkant, quer]) {
    await page.setViewportSize(groesse);
    const feld = (await textfeld(page).boundingBox())!;
    for (const knopf of [kamera, galerie]) {
      const k = (await knopf.boundingBox())!;
      expect(k.x).toBeGreaterThan(feld.x);
      expect(k.x + k.width).toBeLessThanOrEqual(feld.x + feld.width);
      expect(k.y).toBeGreaterThanOrEqual(feld.y - 1);
    }
    await textfeld(page).fill('Hallo');
    await expect(kamera).toBeHidden();
    await expect(galerie).toBeHidden();
    await textfeld(page).fill('');
    await expect(kamera).toBeVisible();
    await expect(galerie).toBeVisible();
  }
  const auswahl = page.waitForEvent('filechooser');
  await kamera.click();
  // `capture` öffnet am Handy direkt die Kamera.
  expect(await (await auswahl).element().getAttribute('capture')).toBe('environment');
  // Solange die Kamera offen ist, lädt keine neue Version die Seite neu.
  await expect(page.locator('form[data-entwurf]')).toBeVisible();
});

test('ein Foto kommt verkleinert, verschlüsselt und ohne Aufnahmeort an, bis man es für alle löscht', async ({
  page,
  browser,
  server,
}) => {
  await oeffneChat(page);
  const tarek = await neuesMitglied(page, browser, server, 'Tarek');
  await oeffneChat(tarek);
  const original = await handyfoto(page);
  expect(original.includes('Leuchtturm')).toBe(true);

  const hochgeladen: { url: string; bytes: Buffer }[] = [];
  page.on('request', (a) => {
    if (a.method() === 'PUT' && a.url().includes('/api/dateien/'))
      hochgeladen.push({ url: a.url(), bytes: a.postDataBuffer()! });
  });

  await waehle(page, original);
  await expect(vorschau(page)).toBeVisible();
  await page.getByRole('button', { name: 'Foto entfernen' }).click();
  await expect(vorschau(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Senden', exact: true })).toHaveCount(0);
  expect(hochgeladen).toEqual([]);

  await waehle(page, original);
  await expect(vorschau(page)).toBeVisible();
  await textfeld(page).fill('Schau mal');
  await senden(page);
  await expect(vorschau(page)).toHaveCount(0);
  for (const p of [page, tarek]) {
    await expect(verlauf(p).getByText('Schau mal')).toBeVisible();
    await istGeladen(p);
  }

  // Hochkant wie aufgenommen, längste Seite 1600, oben rot und unten grün.
  const angekommen = await geladen(tarek).evaluate(async (i: HTMLImageElement) => {
    const bytes = new Uint8Array(await (await fetch(i.src)).arrayBuffer());
    const leinwand = document.createElement('canvas');
    leinwand.width = i.naturalWidth;
    leinwand.height = i.naturalHeight;
    const stift = leinwand.getContext('2d')!;
    stift.drawImage(i, 0, 0);
    const rotBei = (y: number) => stift.getImageData(400, y, 1, 1).data[0]! > 120;
    return {
      masse: [i.naturalWidth, i.naturalHeight],
      farben: [rotBei(100), rotBei(1500)],
      inhalt: [...bytes],
    };
  });
  expect(angekommen.masse).toEqual([800, 1600]);
  expect(angekommen.farben).toEqual([true, false]);
  const bytes = Buffer.from(angekommen.inhalt);
  expect(bytes.subarray(0, 2).toString('hex')).toBe('ffd8');
  for (const wort of ['Exif', 'Leuchtturm']) expect(bytes.includes(wort), wort).toBe(false);

  // Der Server bekam dasselbe Foto, aber nicht lesbar.
  expect(hochgeladen).toHaveLength(1);
  const [{ url, bytes: geheim }] = hochgeladen as [(typeof hochgeladen)[0]];
  expect(geheim.length).toBe(bytes.length + 28);
  for (const teil of ['JFIF', 'Exif', bytes.subarray(200, 216)])
    expect(geheim.includes(teil)).toBe(false);

  const datei = url.split('?')[0]!;
  expect((await tarek.request.get(datei)).status()).toBe(200);
  await foto(page).click();
  const menue = page.getByRole('dialog', { name: 'Nachricht von Merle' });
  await menue.getByRole('button', { name: 'Löschen' }).click();
  await menue.getByRole('button', { name: 'Für alle löschen' }).click();
  for (const p of [page, tarek]) await expect(foto(p)).toHaveCount(0);
  await expect(tarek.getByText('Diese Nachricht wurde gelöscht')).toBeVisible();
  expect((await tarek.request.get(datei)).status()).toBe(404);
  await tarek.context().close();
});

test('beim Laden verschiebt sich der Verlauf nicht', async ({ page }) => {
  await oeffneChat(page);
  await waehle(page, await handyfoto(page));
  await senden(page);
  await istGeladen(page);
  await textfeld(page).fill('Darunter');
  await senden(page);
  await expect(verlauf(page).getByText('Darunter')).toBeVisible();

  let gibFrei = () => {};
  const frei = new Promise<void>((fertig) => (gibFrei = fertig));
  await page.route('**/api/dateien/*', async (r) => {
    await frei;
    await r.continue();
  });
  await page.reload();
  await expect(verlauf(page).getByText('Darunter')).toBeVisible();
  // Das Foto fehlt noch, aber sein Platz und sein Name sind schon da.
  await expect(foto(page)).toBeVisible();
  await expect(geladen(page)).toHaveCount(0);
  const masse = () =>
    verlauf(page).evaluate((el) => ({
      verlauf: [el.scrollTop, el.scrollHeight],
      nachrichten: [...el.querySelectorAll('[data-nachricht]')].map((n) => {
        const { top, left, width, height } = n.getBoundingClientRect();
        return [top, left, width, height];
      }),
      foto: el.querySelector('[role=img]')!.getBoundingClientRect().toJSON(),
    }));
  // Erst wenn die Schrift da ist, steht der Rest fest.
  await page.evaluate(() => document.fonts.ready);
  const vorher = await masse();
  expect(vorher.foto.height).toBeGreaterThan(200);
  expect(vorher.foto.height / vorher.foto.width).toBeCloseTo(2, 1);
  gibFrei();
  await istGeladen(page);
  expect(await masse()).toEqual(vorher);
});

test('ein nicht gesendetes Foto übersteht ein Neuladen und kommt beim zweiten Mal nur einmal an', async ({
  page,
}) => {
  await oeffneChat(page);
  await page.route('**/api/dateien/*', (r) => r.abort());
  await waehle(page, await handyfoto(page));
  await textfeld(page).fill('Vom See');
  await senden(page);
  await expect(vorschau(page)).toHaveCount(0);
  await expect(nichtGesendet(page)).toBeVisible();
  await istGeladen(page);

  // Auf dem Gerät liegt es nicht lesbar.
  const liegt = await abgelegt(page);
  expect(liegt.nachrichten).toBe(1);
  expect(liegt.fotos).toHaveLength(1);
  expect(liegt.fotos[0]).not.toContain('JFIF');

  await page.reload();
  await expect(nichtGesendet(page)).toBeVisible();
  await expect(verlauf(page).getByText('Vom See')).toHaveCount(1);
  await istGeladen(page);
  await page.unroute('**/api/dateien/*');

  // Jetzt kommt alles an, nur die Antwort des Servers geht verloren.
  let gespeichert = 0;
  await page.routeWebSocket('**/api/ws', () => {});
  await page.reload();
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
  await expect(foto(page)).toHaveCount(1);
  await expect(verlauf(page).getByText('Vom See')).toHaveCount(1);
  await istGeladen(page);
});

test('ein verworfenes Foto bleibt nicht auf dem Gerät liegen', async ({ page }) => {
  await oeffneChat(page);
  await page.route('**/api/dateien/*', (r) => r.abort());
  await waehle(page, await handyfoto(page));
  await senden(page);
  await expect(nichtGesendet(page)).toBeVisible();
  await page.getByRole('button', { name: 'Verwerfen' }).click();
  await expect(foto(page)).toHaveCount(0);
  await expect.poll(() => abgelegt(page)).toEqual(LEER);
});

test('während des Hochladens steht das Foto schon im Verlauf, und man kann weiterschreiben', async ({
  page,
}) => {
  await oeffneChat(page);
  let gibFrei = () => {};
  const frei = new Promise<void>((fertig) => (gibFrei = fertig));
  let uploads = 0;
  await page.route('**/api/dateien/*', async (r) => {
    uploads++;
    await frei;
    await r.continue();
  });
  await waehle(page, await handyfoto(page));
  await senden(page);
  await expect(wirdGesendet(page)).toBeVisible();
  await istGeladen(page);
  await expect(vorschau(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Senden', exact: true })).toHaveCount(0);
  await expect.poll(() => uploads).toBe(1);
  const bild = (await geladen(page).elementHandle())!;
  const adresse = await bild.getAttribute('src');
  // Was man währenddessen schickt, kommt danach an.
  await textfeld(page).fill('Und noch was');
  await senden(page);
  gibFrei();
  await expect.poll(() => abgelegt(page)).toEqual(LEER);
  await expect(wirdGesendet(page)).toHaveCount(0);
  expect(uploads).toBe(1);
  // Es bleibt dasselbe Bild und verschwindet nicht kurz.
  expect(await bild.evaluate((el) => el.isConnected)).toBe(true);
  expect(await bild.getAttribute('src')).toBe(adresse);
  await page.reload();
  await expect(foto(page)).toHaveCount(1);
  await istGeladen(page);
  const text = (await verlauf(page).getByText('Und noch was').boundingBox())!;
  expect(text.y).toBeGreaterThan((await foto(page).boundingBox())!.y);
});

test('ein großes Foto darf bei langsamem Netz länger brauchen als ein Text', async ({ page }) => {
  // Alle Zeitgrenzen laufen zehnmal so schnell ab, für einen Text also nach zwei Sekunden.
  await page.addInitScript(() => {
    const echt = AbortSignal.timeout.bind(AbortSignal);
    AbortSignal.timeout = (ms) => echt(ms / 10);
  });
  await oeffneChat(page);
  // Rauschen lässt sich kaum verkleinern.
  const rauschen = await page.evaluate(() => {
    const leinwand = document.createElement('canvas');
    leinwand.width = leinwand.height = 1000;
    const stift = leinwand.getContext('2d')!;
    const bild = stift.createImageData(1000, 1000);
    for (let i = 0; i < bild.data.length; i++)
      bild.data[i] = i % 4 === 3 ? 255 : Math.random() * 256;
    stift.putImageData(bild, 0, 0);
    return leinwand.toDataURL('image/jpeg', 0.9).split(',')[1]!;
  });
  await page.route('**/api/dateien/*', async (r) => {
    await new Promise((fertig) => setTimeout(fertig, 4000));
    await r.continue();
  });
  await waehle(page, Buffer.from(rauschen, 'base64'));
  await senden(page);
  await expect(wirdGesendet(page)).toBeVisible();
  await expect(wirdGesendet(page)).toHaveCount(0, { timeout: 15_000 });
  await expect(nichtGesendet(page)).toHaveCount(0);
  await expect.poll(() => abgelegt(page)).toEqual(LEER);
});

test('wird das Foto noch verkleinert, geht der Text nicht ohne es hinaus', async ({ page }) => {
  await oeffneChat(page);
  const bild = await handyfoto(page);
  await page.evaluate(() => {
    const echt = window.createImageBitmap.bind(window);
    const frei = new Promise((fertig) => window.addEventListener('gibfrei', fertig));
    window.createImageBitmap = (async (datei: Blob) => {
      await frei;
      return echt(datei);
    }) as typeof window.createImageBitmap;
  });
  await textfeld(page).fill('Mit Foto');
  // Am Handy machen die Knöpfe beim Schreiben Platz, die Auswahl kann aber schon offen sein.
  await page
    .locator('input[type=file]:not([capture])')
    .setInputFiles({ name: 'foto.jpg', mimeType: 'image/jpeg', buffer: bild });
  await expect(page.getByRole('button', { name: 'Senden', exact: true })).toBeDisabled();
  await textfeld(page).evaluate((el: HTMLTextAreaElement) => el.form!.requestSubmit());
  await expect(textfeld(page)).toHaveValue('Mit Foto');
  await page.evaluate(() => window.dispatchEvent(new Event('gibfrei')));
  await expect(vorschau(page)).toBeVisible();
  await senden(page);
  await expect(vorschau(page)).toHaveCount(0);
  await expect(verlauf(page).getByText('Mit Foto')).toHaveCount(1);
  await expect(foto(page)).toHaveCount(1);
});

test('sehr hohe und sehr breite Bilder sind ganz zu sehen', async ({ page }) => {
  await oeffneChat(page);
  for (const [breite, hoehe] of [
    [200, 1600],
    [1600, 200],
  ] as const) {
    const png = await page.evaluate(
      ([b, h]) => {
        const leinwand = document.createElement('canvas');
        [leinwand.width, leinwand.height] = [b, h];
        return leinwand.toDataURL('image/png').split(',')[1]!;
      },
      [breite, hoehe] as const,
    );
    await waehle(page, Buffer.from(png, 'base64'), 'bild.png', 'image/png');
    await senden(page);
    await expect(vorschau(page)).toHaveCount(0);
    const neues = geladen(page).last();
    await expect
      .poll(() => neues.evaluate((i: HTMLImageElement) => [i.naturalWidth, i.naturalHeight]))
      .toEqual([breite, hoehe]);
    const bild = (await neues.boundingBox())!;
    const platz = (await foto(page).last().boundingBox())!;
    expect(bild.height).toBeLessThanOrEqual(platz.height + 1);
    expect(bild.width).toBeLessThanOrEqual(platz.width + 1);
  }
});

test('was kein Bild ist, wird erklärt und nicht gesendet', async ({ page }) => {
  await oeffneChat(page);
  await waehle(page, Buffer.from('kein Bild'), 'notiz.jpg');
  await expect(page.getByRole('alert')).toContainText('lässt sich nicht öffnen');
  await expect(vorschau(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Senden', exact: true })).toHaveCount(0);
});
