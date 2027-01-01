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
const senden = (page: Page) => page.getByRole('button', { name: 'Senden' }).click();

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
  await expect(page.getByRole('button', { name: 'Senden' })).toBeDisabled();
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

test('scheitert das Hochladen, bleibt das Foto da und kommt beim zweiten Mal nur einmal an', async ({
  page,
}) => {
  await oeffneChat(page);
  await page.route('**/api/dateien/*', (r) => r.abort());
  await waehle(page, await handyfoto(page));
  await textfeld(page).fill('Vom See');
  await senden(page);
  await expect(page.getByRole('alert')).toContainText('Foto wurde nicht gesendet');
  await expect(vorschau(page)).toBeVisible();
  await expect(textfeld(page)).toHaveValue('Vom See');
  await page.unroute('**/api/dateien/*');

  // Jetzt kommt alles an, nur die Antwort des Servers geht verloren.
  await page.route('**/api/nachrichten', async (r) => {
    if (r.request().method() !== 'POST') return r.fallback();
    await r.fetch();
    await r.abort();
  });
  await senden(page);
  await expect(page.getByRole('alert')).toContainText('Foto wurde nicht gesendet');
  await expect(vorschau(page)).toBeVisible();
  await page.unroute('**/api/nachrichten');
  await senden(page);
  await expect(vorschau(page)).toHaveCount(0);
  await expect(textfeld(page)).toHaveValue('');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(foto(page)).toHaveCount(1);
  await istGeladen(page);
});

test('während des Hochladens bleibt das Foto stehen und lässt sich nicht doppelt senden', async ({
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
  await expect(page.getByRole('status').filter({ hasText: 'Foto wird gesendet' })).toBeVisible();
  await expect(vorschau(page)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Foto entfernen' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Senden' })).toBeDisabled();
  await expect.poll(() => uploads).toBe(1);
  // Währenddessen Getipptes bleibt für die nächste Nachricht stehen.
  await textfeld(page).fill('Und noch was');
  gibFrei();
  await expect(vorschau(page)).toHaveCount(0);
  await istGeladen(page);
  await expect(textfeld(page)).toHaveValue('Und noch was');
  expect(uploads).toBe(1);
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
  await expect(page.getByRole('button', { name: 'Senden' })).toBeDisabled();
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
  await expect(page.getByRole('button', { name: 'Senden' })).toBeDisabled();
});
