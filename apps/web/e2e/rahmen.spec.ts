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
  const navigation = page.getByRole('navigation');
  await expect(navigation.getByRole('link', { name: 'Start' })).toBeVisible();
  for (const name of ['Geld', 'Termin anlegen'])
    await expect(page.getByRole('link', { name })).toHaveCount(0);
  for (const pfad of ['/geld', '/ausgabe', '/neu', '/termin/x']) {
    await page.goto(pfad);
    await expect(page, pfad).toHaveURL('/');
    await expect(page.getByRole('heading', { name: erreichbar })).toBeVisible();
  }
});

test('Testleiste und Beispieldaten sind weg', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: erreichbar })).toBeVisible();
  // Der Wiederherstellungscode kommt zuerst und gehört nicht zu den Beispieldaten.
  await page.getByRole('button', { name: 'Ich habe ihn aufbewahrt' }).click();
  await expect(page.getByRole('button')).toHaveCount(0);
  await expect(page.getByRole('combobox')).toHaveCount(0);
  await expect(page.getByText(/Jonte|Tarek|Testleiste/)).toHaveCount(0);
});

test('hell und dunkel folgen dem Gerät, auch wenn es umschaltet', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');
  const grund = page.locator('html');
  await expect(grund).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(grund).toHaveCSS('background-color', 'rgb(8, 13, 24)');
});
