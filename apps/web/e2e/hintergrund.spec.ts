import type { Page } from '@playwright/test';
import { expect, test } from './hilfe';

test.beforeEach(({}, { project }) => test.skip(project.name === 'handy', 'Hier zählt die Breite'));

/** Die Farbe eines Punkts, so wie man sie sieht, als Rot, Grün und Blau. */
async function farbe(page: Page, x: number, y = 700) {
  const bild = await page.screenshot({ clip: { x, y, width: 1, height: 1 } });
  return page.evaluate(async (daten) => {
    const bild = new Image();
    bild.src = `data:image/png;base64,${daten}`;
    await bild.decode();
    const flaeche = new OffscreenCanvas(1, 1).getContext('2d')!;
    flaeche.drawImage(bild, 0, 0);
    return [...flaeche.getImageData(0, 0, 1, 1).data.slice(0, 3)];
  }, bild.toString('base64'));
}
const summe = (rgb: number[]) => rgb.reduce((a, b) => a + b);

for (const [colorScheme, grund, linie] of [
  ['light', [255, 255, 255], [221, 228, 238]],
  ['dark', [8, 13, 24], [38, 49, 69]],
] as const) {
  test(`auf breiten Bildschirmen hebt sich die App ab, ${colorScheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto('/profil');
    await expect(page.getByRole('heading', { name: 'Merle' })).toBeVisible();

    // Die App reicht von 240 bis 1680, außen mit je einer Linie.
    const aussen = await farbe(page, 120);
    expect(await farbe(page, 239)).toEqual(aussen);
    expect(await farbe(page, 1680)).toEqual(aussen);
    expect(summe(aussen)).toBeLessThan(summe([...grund]));
    expect(aussen[2]).toBeGreaterThan(aussen[0]!);
    expect(await farbe(page, 240)).toEqual(linie);
    expect(await farbe(page, 1679)).toEqual(linie);

    // Seitenleiste und Inhalt haben dieselbe Farbe, dazwischen steht eine Linie.
    const leiste = (await page.getByRole('navigation').boundingBox())!;
    const kante = leiste.x + leiste.width - 1;
    expect(await farbe(page, kante - 1)).toEqual(grund);
    expect(await farbe(page, kante)).toEqual(linie);
    expect(await farbe(page, kante + 1)).toEqual(grund);
  });

  test(`in schmaleren Fenstern ändert sich nichts, ${colorScheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.goto('/profil');
    await expect(page.getByRole('heading', { name: 'Merle' })).toBeVisible();
    for (const width of [1440, 1280, 800, 390]) {
      await page.setViewportSize({ width, height: 800 });
      expect(await farbe(page, 0), `${width} links`).toEqual(grund);
      expect(await farbe(page, width - 1), `${width} rechts`).toEqual(grund);
      // Das sieht man beim Ziehen über den Rand hinaus.
      await expect(page.locator('html')).toHaveCSS('background-color', `rgb(${grund.join(', ')})`);
    }
  });
}
