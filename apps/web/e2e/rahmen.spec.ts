import { expect, test } from './hilfe';

const erreichbar = 'Der Server ist erreichbar.';

test('die App erreicht den Server', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: erreichbar })).toBeVisible();
});

test('die Navigation steht am Handy unten und am Computer links', async ({ page }, { project }) => {
  await page.goto('/');
  const leiste = (await page.getByRole('navigation').boundingBox())!;
  const fenster = page.viewportSize()!;
  if (project.name === 'handy') {
    expect(leiste.width).toBe(fenster.width);
    expect(leiste.y + leiste.height).toBe(fenster.height);
  } else {
    expect(leiste.x).toBe(0);
    expect(leiste.height).toBe(fenster.height);
    expect(leiste.width).toBeLessThan(fenster.width / 3);
  }
});

test('Bereiche ohne Verbindung zum Server sind nicht sichtbar', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('link')).toHaveText(['Start']);
  for (const pfad of ['/chat', '/geld', '/ausgabe', '/neu', '/termin/x', '/profil', '/geraet']) {
    await page.goto(pfad);
    await expect(page, pfad).toHaveURL('/');
    await expect(page.getByRole('heading', { name: erreichbar })).toBeVisible();
  }
});

test('Testleiste und Beispieldaten sind weg', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: erreichbar })).toBeVisible();
  await expect(page.getByRole('button')).toHaveCount(0);
  await expect(page.getByRole('combobox')).toHaveCount(0);
  await expect(page.getByText(/Jonte|Merle|Testleiste/)).toHaveCount(0);
});

test('hell und dunkel folgen dem Gerät, auch wenn es umschaltet', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');
  const grund = page.locator('html');
  await expect(grund).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(grund).toHaveCSS('background-color', 'rgb(8, 13, 24)');
});
