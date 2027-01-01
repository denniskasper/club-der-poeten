import type { Page } from '@playwright/test';

/** Ein hohes Bild wie ein Kassenzettel, als JPEG. */
export async function bilddatei(page: Page, breite = 1200, hoehe = 2400): Promise<Buffer> {
  const masse = { breite, hoehe };
  const base64 = await page.evaluate(({ breite, hoehe }) => {
    const leinwand = document.createElement('canvas');
    leinwand.width = breite;
    leinwand.height = hoehe;
    const stift = leinwand.getContext('2d')!;
    stift.fillStyle = '#fff';
    stift.fillRect(0, 0, breite, hoehe);
    stift.fillStyle = '#111';
    stift.font = '90px sans-serif';
    for (let i = 1; i < 20; i++) stift.fillText(`Posten ${i}: ${i},50 €`, 80, i * 120);
    return leinwand.toDataURL('image/jpeg').split(',')[1]!;
  }, masse);
  return Buffer.from(base64, 'base64');
}

/** Wählt es als Beleg oder Nachweis aus, am Handy über „Galerie“. */
export async function waehleBild(page: Page, buffer: Buffer, mimeType = 'image/jpeg') {
  const auswahl = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /^(Galerie|Bild auswählen)$/ }).click();
  await (await auswahl).setFiles({ name: 'bild.jpg', mimeType, buffer });
}
