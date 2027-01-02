import type { Locator, Page } from '@playwright/test';
import jsQR from 'jsqr';

// Spielt Kamera und QR-Code nach, damit ein Gerät den Bildschirm eines anderen scannt.

export const qrCode = (page: Page) => page.getByRole('img', { name: 'QR-Code' });

/** Zeigt dieser Seite statt der Kamera ein Bild, sobald `halteVor` eines setzt. */
export const simuliereKamera = (page: Page) =>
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

export const fotografiere = async (was: Locator) =>
  `data:image/png;base64,${(await was.screenshot()).toString('base64')}`;
export const halteVor = (page: Page, bild: string) =>
  page.evaluate((src) => (window as unknown as Kamera).halteVor(src), bild);
export const kameraAn = (page: Page) =>
  page.evaluate(() => (window as unknown as Kamera).kameras.some((k) => k.readyState === 'live'));

/** Liest den QR-Code vom Bildschirm, so wie es jede fremde App könnte. */
export async function liesQr(page: Page, bild: string) {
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
