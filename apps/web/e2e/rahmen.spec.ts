import { expect, test } from './hilfe';

const leer = 'Nichts geplant. Leg das nächste Treffen an.';

test('die App erreicht den Server', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: leer })).toBeVisible();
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
  await expect(page.getByRole('link', { name: 'Geld' })).toHaveCount(0);
  for (const pfad of ['/geld', '/ausgabe']) {
    await page.goto(pfad);
    await expect(page, pfad).toHaveURL('/');
    await expect(page.getByRole('heading', { name: leer })).toBeVisible();
  }
});

test('Testleiste und Beispieldaten sind weg', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: leer })).toBeVisible();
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

test('beim Schreiben macht die Navigation am Handy der Tastatur Platz', async ({ page }, {
  project,
}) => {
  // Zehn Nachrichten brauchen auf einem ausgelasteten Rechner ihre Zeit.
  test.setTimeout(60_000);
  await page.goto('/');
  await page.getByRole('button', { name: 'Ich habe ihn aufbewahrt' }).click();
  await page.goto('/chat');
  const leiste = page.getByRole('navigation');
  const feld = page.getByRole('textbox', { name: 'Nachricht' });
  await expect(leiste).toBeVisible();
  await feld.click();
  if (project.name === 'desktop') return expect(leiste).toBeVisible();
  await expect(leiste).toHaveCount(0);

  const { width, height } = page.viewportSize()!;
  await page.setViewportSize({ width, height: height - 300 });
  for (let i = 1; i <= 10; i++) {
    await feld.fill(`Nachricht ${i}`);
    await page.getByRole('button', { name: 'Senden' }).tap();
    await expect(page.getByText(`Nachricht ${i}`, { exact: true })).toBeVisible();
  }
  // Die neueste bleibt zu sehen, egal was unten dazukommt oder verschwindet.
  const neueste = page.getByText('Nachricht 10', { exact: true });
  await expect(neueste).toBeInViewport({ ratio: 1 });
  await expect(feld).toBeFocused();
  await expect(leiste).toHaveCount(0);

  // Die Zurück-Taste schließt die Tastatur, das Textfeld behält den Fokus.
  await page.setViewportSize({ width, height });
  await expect(leiste).toBeVisible();
  await expect(neueste).toBeInViewport({ ratio: 1 });
  await feld.tap();
  await expect(leiste).toHaveCount(0);
  await page.setViewportSize({ width, height: height - 300 });
  await expect(neueste).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width, height });
  await feld.blur();
  await expect(leiste).toBeVisible();
  await expect(neueste).toBeInViewport({ ratio: 1 });
});
