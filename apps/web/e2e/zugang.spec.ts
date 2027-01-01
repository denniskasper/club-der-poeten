import type { Page } from '@playwright/test';
import { expect, GAST, test } from './hilfe';

// Mehrere Leute melden sich nacheinander an. Auf einem ausgelasteten Rechner reichen 30 Sekunden nicht.
test.describe.configure({ timeout: 60_000 });

const drin = (page: Page) =>
  page.getByRole('heading', { name: 'Nichts geplant. Leg das nächste Treffen an.' });
const anmelden = (page: Page) => page.getByRole('heading', { name: 'Club der Poeten' });
const ohneScrollen = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

async function erstelleLink(page: Page) {
  await page.goto('/');
  await page.getByRole('link', { name: 'Profil von Merle' }).click();
  await page.getByRole('link', { name: 'Leute einladen' }).click();
  await page.getByRole('button', { name: 'Einladungslink erstellen' }).click();
  return page.getByRole('textbox', { name: 'Einladungslink' }).inputValue();
}

/** Danach ist der Code verschickt. */
async function fordereCode(page: Page, email: string) {
  await page.getByRole('textbox', { name: 'E-Mail-Adresse' }).fill(email);
  await page.getByRole('button', { name: 'Code schicken' }).click();
  await expect(page.getByRole('heading', { name: 'Gib den Code ein' })).toBeVisible();
}

async function gibCodeEin(page: Page, code: string, knopf: string) {
  await page.getByRole('textbox', { name: 'Code' }).fill(code);
  await page.getByRole('button', { name: knopf, exact: true }).click();
}

test('ein Mitglied lädt ein, die neue Person tritt bei und meldet sich später wieder an', async ({
  page,
  browser,
  server,
}) => {
  const link = await erstelleLink(page);
  await expect(page.getByRole('list', { name: 'Offene Einladungen' })).toContainText('Von dir');

  const kontext = await browser.newContext(GAST);
  const neu = await kontext.newPage();
  await neu.goto(link);
  await expect(neu.getByRole('heading', { name: 'Du bist eingeladen' })).toBeVisible();
  // Wer noch nicht beigetreten ist, erfährt nicht, wer dazugehört.
  await expect(neu.getByText('Merle')).toHaveCount(0);

  await neu.getByRole('textbox', { name: 'Dein Name' }).fill('Tarek');
  await fordereCode(neu, 'tarek@example.org');
  await expect(neu.getByText('tarek@example.org')).toBeVisible();
  // Beim Wechsel zur E-Mail lädt das Handy die Seite oft neu.
  await neu.reload();
  await gibCodeEin(neu, await server.codeAn('tarek@example.org'), 'Beitreten');
  await expect(drin(neu)).toBeVisible();
  await expect(neu).toHaveURL('/');

  // Bei Merle verschwindet die Einladung, ohne neu zu laden.
  await expect(page.getByRole('list', { name: 'Offene Einladungen' })).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Einladungslink' })).toHaveCount(0);

  // Angemeldet bleibt man auch nach dem Neuladen, bis man sich abmeldet.
  await neu.reload();
  await neu.getByRole('link', { name: 'Profil von Tarek' }).click();
  await expect(neu.getByText('tarek@example.org')).toBeVisible();
  await neu.getByRole('button', { name: 'Abmelden' }).click();
  // Vorher steht da, was das bedeutet.
  const frage = neu.getByRole('group', { name: 'Dieses Gerät abmelden' });
  await expect(frage).toContainText('einen QR-Code von einem anderen Gerät oder deinen');
  await frage.getByRole('button', { name: 'Abbrechen' }).click();
  await expect(frage).toHaveCount(0);
  await neu.getByRole('button', { name: 'Abmelden' }).click();
  await neu.getByRole('button', { name: 'Ja, abmelden' }).click();
  await expect(anmelden(neu)).toBeVisible();
  // Die App lädt danach von selbst neu. Ein Aufruf im selben Moment käme ihr in die Quere.
  await expect(neu).toHaveURL('/');
  await neu.goto('/profil');
  await expect(anmelden(neu)).toBeVisible();

  await fordereCode(neu, 'tarek@example.org');
  await gibCodeEin(neu, await server.codeAn('tarek@example.org'), 'Anmelden');
  // Man landet dort, wo man hinwollte.
  await expect(neu.getByRole('heading', { name: 'Tarek' })).toBeVisible();
  await kontext.close();
});

test('der Einladungslink lässt sich teilen und kopieren', async ({ page, context }) => {
  // Chromium kann hier nicht wirklich teilen. Wir merken uns, was es geteilt hätte.
  await page.addInitScript(() => {
    navigator.share = async (daten) => void (document.title = `Geteilt: ${daten?.url}`);
  });
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const link = await erstelleLink(page);
  await page.getByRole('button', { name: 'Teilen' }).click();
  await expect(page).toHaveTitle(`Geteilt: ${link}`);
  await page.getByRole('button', { name: 'Kopieren' }).click();
  await expect(page.getByRole('button', { name: 'Kopiert' })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(link);
});

test('ein zurückgezogener Link gilt nicht mehr', async ({ page, browser }) => {
  const link = await erstelleLink(page);
  await page.getByRole('button', { name: 'Zurückziehen' }).click();
  await expect(page.getByRole('list', { name: 'Offene Einladungen' })).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Einladungslink' })).toHaveCount(0);

  const kontext = await browser.newContext(GAST);
  const neu = await kontext.newPage();
  await neu.goto(link);
  await expect(neu.getByRole('heading', { name: 'Dieser Link wurde zurückgezogen' })).toBeVisible();
  await expect(neu.getByText('um einen neuen')).toBeVisible();
  await kontext.close();
});

test('ein Link, der beim Ausfüllen abläuft oder schon benutzt ist, erklärt, was hilft', async ({
  page,
  browser,
  server,
}) => {
  const link = await erstelleLink(page);
  const kontext = await browser.newContext(GAST);
  const neu = await kontext.newPage();
  await neu.goto(link);
  await neu.getByRole('textbox', { name: 'Dein Name' }).fill('Tarek');
  await neu.getByRole('textbox', { name: 'E-Mail-Adresse' }).fill('tarek@example.org');
  await server.stelleUhr(new Date(Date.now() + 8 * 86_400_000).toISOString());
  await neu.getByRole('button', { name: 'Code schicken' }).click();
  await expect(neu.getByRole('heading', { name: 'Dieser Link ist abgelaufen' })).toBeVisible();
  await expect(neu.getByText('um einen neuen')).toBeVisible();

  await server.stelleUhr(null);
  await neu.reload();
  await neu.getByRole('textbox', { name: 'Dein Name' }).fill('Tarek');
  await fordereCode(neu, 'tarek@example.org');
  await gibCodeEin(neu, await server.codeAn('tarek@example.org'), 'Beitreten');
  await expect(drin(neu)).toBeVisible();

  const andere = await (await browser.newContext(GAST)).newPage();
  await andere.goto(link);
  await expect(
    andere.getByRole('heading', { name: 'Dieser Link wurde schon benutzt' }),
  ).toBeVisible();
  await expect(andere.getByText('um einen neuen')).toBeVisible();
  await andere.context().close();
  await kontext.close();
});

test('wer schon dabei ist, verbraucht den eigenen Link nicht', async ({ page }) => {
  const link = await erstelleLink(page);
  await page.goto('about:blank');
  await page.goto(link);
  await expect(page.getByRole('heading', { name: 'Du bist schon dabei' })).toBeVisible();
  await page.getByRole('link', { name: 'Zum Start' }).click();
  await expect(drin(page)).toBeVisible();
});

test('meldet man sich in einem Tab ab, ist auch der andere abgemeldet', async ({
  page,
  context,
}) => {
  const zweiter = await context.newPage();
  await zweiter.goto('/');
  await expect(drin(zweiter)).toBeVisible();
  await page.goto('/profil');
  await page.getByRole('button', { name: 'Abmelden' }).click();
  await page.getByRole('button', { name: 'Ja, abmelden' }).click();
  await expect(anmelden(page)).toBeVisible();
  await expect(anmelden(zweiter)).toBeVisible();
});

test.describe('ohne Anmeldung', () => {
  test.use(GAST);

  test('zeigt jede Adresse nur die Anmeldung', async ({ page }) => {
    let verbindungen = 0;
    page.on('websocket', () => verbindungen++);
    for (const pfad of ['/', '/profil', '/einladen', '/chat']) {
      await page.goto(pfad);
      await expect(anmelden(page), pfad).toBeVisible();
      await expect(page.getByRole('navigation')).toHaveCount(0);
      await expect(page.getByText('Merle')).toHaveCount(0);
    }
    expect(verbindungen).toBe(0);
    expect(await ohneScrollen(page)).toBe(true);
  });

  test('sieht die Anmeldung für bekannte und fremde Adressen gleich aus', async ({
    page,
    server,
  }) => {
    const gesehen: string[] = [];
    for (const email of ['merle@example.org', 'fremd@example.org']) {
      await page.goto('/');
      await page.evaluate(() => sessionStorage.clear());
      await page.reload();
      await fordereCode(page, email);
      await expect(page.getByText('höchstens fünf Codes je Stunde')).toBeVisible();
      await gibCodeEin(page, '1234 5678', 'Anmelden');
      await expect(page.getByRole('alert')).toHaveText(
        'Der Code stimmt nicht. Schau noch einmal nach.',
      );
      gesehen.push((await page.locator('main').innerText()).replace(email, '<E-MAIL>'));
    }
    expect(gesehen[0]).toBe(gesehen[1]);

    // Nach fünf falschen Codes hilft nur ein neuer.
    for (let i = 0; i < 4; i++) {
      const antwort = page.waitForResponse('**/api/sitzung');
      await gibCodeEin(page, '1234 5678', 'Anmelden');
      await antwort;
    }
    await expect(page.getByRole('alert')).toHaveText(
      'Der Code gilt nicht mehr. Fordere einen neuen an.',
    );

    // Mit einer anderen Adresse geht es von vorn los.
    await page.getByRole('button', { name: 'Andere Adresse' }).click();
    await fordereCode(page, 'merle@example.org');
    await page.getByRole('button', { name: 'Neuen Code schicken' }).click();
    await expect(page.getByRole('status')).toHaveText('Neuer Code angefordert.');
    await gibCodeEin(page, await server.codeAn('merle@example.org'), 'Anmelden');
    await expect(drin(page)).toBeVisible();
  });

  test('sagt bei falschen Angaben und ohne Server, was zu tun ist', async ({ page, server }) => {
    await page.goto('/');
    await page.getByRole('textbox', { name: 'E-Mail-Adresse' }).fill('merle');
    await page.getByRole('button', { name: 'Code schicken' }).click();
    await expect(page.getByRole('alert')).toHaveText(/E-Mail-Adresse/);
    await server.stoppe();
    await page.getByRole('textbox', { name: 'E-Mail-Adresse' }).fill('merle@example.org');
    await page.getByRole('button', { name: 'Code schicken' }).click();
    await expect(page.getByRole('alert')).toHaveText(/nicht erreichbar/);
  });
});
