import { devices, type Page } from '@playwright/test';
import { expect, GAST, test } from './hilfe';

const drin = (page: Page) =>
  page.getByRole('heading', { name: 'Nichts geplant. Leg das nächste Treffen an.' });

/** Danach öffnet der Service Worker die App auch ohne Netz. */
async function oeffne(page: Page, pfad = '/') {
  await page.goto(pfad);
  await page.waitForFunction(() => navigator.serviceWorker.controller?.state === 'activated');
}

test('der Browser hält die App für installierbar, mit Namen, Icon und ohne Browserleiste', async ({
  page,
  baseURL,
}) => {
  await oeffne(page);
  const cdp = await page.context().newCDPSession(page);
  // Private Fenster installieren nie etwas. Sonst darf nichts dagegen sprechen.
  const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors');
  expect(installabilityErrors.map((f) => f.errorId).filter((f) => f !== 'in-incognito')).toEqual(
    [],
  );
  const { data, errors, url } = await cdp.send('Page.getAppManifest');
  expect(errors).toEqual([]);
  const manifest = JSON.parse(data!);
  expect(manifest).toMatchObject({
    name: 'Club der Poeten',
    short_name: 'Club der Poeten',
    display: 'standalone',
    // Android färbt damit die Leiste unten. Zwei Farben für hell und dunkel gibt es dafür nicht.
    theme_color: '#080d18',
    // Blitzt unter der App auf, während die Tastatur hochfährt. Android färbt auch den Startbildschirm so.
    background_color: '#080d18',
  });
  // Auch über einen Einladungslink installiert, öffnet sich die App am Start.
  expect(new URL(manifest.start_url, url).href).toBe(baseURL);

  // Das iPhone nimmt sein eigenes Icon.
  const iphone = await page.locator('link[rel=apple-touch-icon]').getAttribute('href');
  const icons = [...manifest.icons, { src: iphone, sizes: '180x180', type: 'image/png' }] as {
    src: string;
    sizes: string;
    type: string;
  }[];
  for (const { src, sizes, type } of icons) {
    const antwort = await page.request.get(new URL(src, url).href);
    expect(antwort.headers()['content-type'], src).toBe(type);
    const groesse = await page.evaluate(async (adresse) => {
      const bild = new Image();
      bild.src = adresse;
      await bild.decode();
      return `${bild.naturalWidth}x${bild.naturalHeight}`;
    }, src);
    expect(groesse, src).toBe(sizes);
  }
});

test('ohne Netz öffnet sich die App mit einem Hinweis und verbindet sich danach selbst', async ({
  page,
  context,
}) => {
  await oeffne(page);
  await context.setOffline(true);
  for (const pfad of ['/', '/profil', '/einladung#x']) {
    await page.goto('about:blank');
    await page.goto(pfad);
    await expect(page.getByRole('heading', { name: 'Du bist offline' }), pfad).toBeVisible();
  }
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Du bist offline' })).toBeVisible();
  await context.setOffline(false);
  // Sofort, nicht erst beim nächsten Versuch nach fünf Sekunden.
  await expect(drin(page)).toBeVisible({ timeout: 3000 });
});

test('hängt die Verbindung, erscheint ein Hinweis statt einer leeren Seite', async ({ page }) => {
  // So verhält sich ein WLAN ohne Internet: Der Browser hält sich für online.
  await page.route('**/api/ich', () => {});
  await page.goto('/');
  await expect(
    page.getByRole('heading', { name: 'Der Server ist nicht erreichbar.' }),
  ).toBeVisible();
});

test('der Service Worker speichert nur die App selbst, nichts von der Gruppe', async ({ page }) => {
  await oeffne(page);
  await page.goto('/profil');
  await expect(page.getByText('merle@example.org')).toBeVisible();
  await page.goto('/einladen');
  await page.getByRole('button', { name: 'Einladungslink erstellen' }).click();
  await expect(page.getByRole('list', { name: 'Offene Einladungen' })).toBeVisible();

  const gespeichert = await page.evaluate(async () => {
    const alles: { pfad: string; text: string }[] = [];
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const anfrage of await cache.keys())
        alles.push({
          pfad: new URL(anfrage.url).pathname,
          text: await (await cache.match(anfrage))!.text(),
        });
    }
    return alles;
  });
  expect(gespeichert.map((g) => g.pfad)).toContain('/');
  for (const { pfad, text } of gespeichert) {
    expect(pfad).toMatch(/^\/($|favicon\.svg$|assets\/)/);
    expect(text, pfad).not.toMatch(/merle/i);
  }
});

test.describe('eine neue Version', () => {
  /** Die App sucht beim Zurückkehren selbst nach einer neuen Version. */
  const zeige = (page: Page, sichtbar: boolean) =>
    page.evaluate((an) => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: !an });
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        value: an ? 'visible' : 'hidden',
      });
      document.dispatchEvent(new Event('visibilitychange'));
    }, sichtbar);
  const version = (page: Page) => page.locator('html').getAttribute('data-version');
  /** Danach ist die neue Version geladen, aber noch nicht zu sehen. */
  async function findeNeue(page: Page) {
    // Ein neues Gerät legt gleich nach dem Öffnen noch seinen Wiederherstellungscode an. Solange die
    // App etwas sendet, lädt sie nicht neu.
    await page.waitForLoadState('networkidle');
    const da = page.evaluate(
      () =>
        new Promise<void>((fertig) =>
          navigator.serviceWorker.addEventListener('controllerchange', () => fertig(), {
            once: true,
          }),
        ),
    );
    await zeige(page, true);
    await da;
  }

  test('erscheint, sobald man die App verlässt', async ({ page, server }) => {
    await oeffne(page, '/profil');
    server.veroeffentliche('zwei');
    await findeNeue(page);
    expect(await version(page)).toBeNull();
    await zeige(page, false);
    await expect.poll(() => version(page).catch(() => null)).toBe('zwei');
    await expect(page).toHaveURL('/profil');
  });

  test('erscheint auch nach einem erzwungenen Neuladen', async ({ page, server }) => {
    await oeffne(page, '/profil');
    const cdp = await page.context().newCDPSession(page);
    const geladen = page.waitForEvent('load');
    await cdp.send('Page.reload', { ignoreCache: true });
    await geladen;
    await expect(page.getByText('merle@example.org')).toBeVisible();
    expect(await page.evaluate(() => !navigator.serviceWorker.controller)).toBe(true);
    server.veroeffentliche('zwei');
    await findeNeue(page);
    await zeige(page, false);
    await expect.poll(() => version(page).catch(() => null)).toBe('zwei');
  });

  test('erscheint beim Wechsel der Seite', async ({ page, server }) => {
    await oeffne(page, '/profil');
    server.veroeffentliche('zwei');
    await findeNeue(page);
    await page.getByRole('link', { name: 'Leute einladen' }).click();
    await expect.poll(() => version(page).catch(() => null)).toBe('zwei');
    await expect(page).toHaveURL('/einladen');
  });

  test('wartet, solange ein neuer Einladungslink zu sehen ist', async ({ page, server }) => {
    await oeffne(page, '/einladen');
    await page.getByRole('button', { name: 'Einladungslink erstellen' }).click();
    const link = page.getByRole('textbox', { name: 'Einladungslink' });
    await expect(link).toBeVisible();
    server.veroeffentliche('zwei');
    await findeNeue(page);
    await zeige(page, false);
    await page.waitForTimeout(500);
    await expect(link).toBeVisible();
    expect(await version(page)).toBeNull();
  });

  test('wartet, solange da steht, welches Gerät sich gerade angemeldet hat', async ({
    page,
    server,
    playwright,
    baseURL,
  }) => {
    const erstellt = page.waitForResponse((r) => r.url().endsWith('/api/geraetecode'));
    await oeffne(page, '/geraet?fuer=mich');
    const { geheimnis } = await (await erstellt).json();
    const neues = await playwright.request.newContext({ baseURL, ...GAST });
    expect((await neues.post('/api/sitzung/geraetecode', { data: { geheimnis } })).ok()).toBe(true);
    await neues.dispose();
    const bestaetigung = page.getByRole('heading', { name: 'Dein neues Gerät ist angemeldet' });
    await expect(bestaetigung).toBeVisible();
    server.veroeffentliche('zwei');
    await findeNeue(page);
    await zeige(page, false);
    await page.waitForTimeout(500);
    await expect(bestaetigung).toBeVisible();
    expect(await version(page)).toBeNull();
  });

  test('wartet auf eine ungesendete Nachricht, für die auf dem Gerät kein Platz war', async ({
    page,
    server,
  }) => {
    await oeffne(page, '/chat');
    await expect(page.getByRole('log', { name: 'Chat' })).toBeVisible();
    await page.evaluate(() => {
      Storage.prototype.setItem = () => {
        throw new DOMException('Voll', 'QuotaExceededError');
      };
    });
    await page.route('**/api/nachrichten', (r) => r.abort());
    await page.getByRole('textbox', { name: 'Nachricht' }).fill('Nur hier');
    await page.getByRole('button', { name: 'Senden', exact: true }).click();
    await expect(page.getByText('Nicht gesendet')).toBeVisible();
    server.veroeffentliche('zwei');
    await findeNeue(page);
    await zeige(page, false);
    await page.waitForTimeout(500);
    await expect(page.getByText('Nur hier')).toBeVisible();
    expect(await version(page)).toBeNull();
  });

  test('wartet auf Eingetipptes, auch in einem anderen Tab', async ({
    browser,
    baseURL,
    server,
  }) => {
    const kontext = await browser.newContext({ ...GAST, baseURL });
    const page = await kontext.newPage();
    const zweiter = await kontext.newPage();
    await oeffne(page);
    await oeffne(zweiter);
    const feld = page.getByRole('textbox', { name: 'E-Mail-Adresse' });
    await feld.fill('merle@example.org');
    server.veroeffentliche('zwei');
    await Promise.all([
      findeNeue(zweiter),
      page.evaluate(
        () =>
          new Promise((fertig) =>
            navigator.serviceWorker.addEventListener('controllerchange', fertig, { once: true }),
          ),
      ),
    ]);
    // Der leere Tab nimmt sie, der andere behält, was drinsteht.
    await zeige(zweiter, false);
    await expect.poll(() => version(zweiter).catch(() => null)).toBe('zwei');
    await zeige(page, false);
    await page.waitForTimeout(500);
    await expect(feld).toHaveValue('merle@example.org');
    expect(await version(page)).toBeNull();

    await feld.fill('');
    await zeige(page, false);
    await expect.poll(() => version(page).catch(() => null)).toBe('zwei');
    await kontext.close();
  });
});

test.describe('übernimmt der erste Service Worker eine Seite, die schon aktuell ist, lädt sie nicht neu', () => {
  // Wer gleich nach dem ersten Öffnen weitergeht, ist auf der nächsten Seite, während der Service
  // Worker von der vorigen noch startet. Die App fragt dann zu verschiedenen Zeitpunkten nach ihm.
  for (const [wann, ereignis] of [
    ['während er startet', 'activating'],
    ['nachdem er übernommen hat', 'controllerchange'],
  ] as const)
    test(wann, async ({ page }) => {
      await page.addInitScript((ereignis) => {
        const { serviceWorker } = navigator;
        if (serviceWorker.controller) return;
        const frage = serviceWorker.getRegistration.bind(serviceWorker);
        const soweit = new Promise<void>((fertig) => {
          if (ereignis === 'controllerchange')
            serviceWorker.addEventListener('controllerchange', () => fertig(), { once: true });
          void serviceWorker.register('/sw.js', { updateViaCache: 'none' }).then((dienst) => {
            const neuer = dienst.installing!;
            neuer.addEventListener('statechange', () => {
              if (neuer.state === ereignis) fertig();
            });
          });
        });
        serviceWorker.getRegistration = () => soweit.then(() => frage());
      }, ereignis);
      await oeffne(page, '/profil');
      await page.waitForLoadState('networkidle');
      await page.evaluate(() => Object.assign(window, { nochDieselbe: true }));
      await page.getByRole('link', { name: 'Leute einladen' }).click();
      await expect(page).toHaveURL('/einladen');
      await page.waitForTimeout(500);
      expect(await page.evaluate(() => 'nochDieselbe' in window)).toBe(true);
    });
});

test.describe('die Anleitung', () => {
  const hinweis = (page: Page) =>
    page.getByRole('link', { name: 'Leg die App auf den Startbildschirm' });
  const { userAgent: iphone } = devices['iPhone 15'];
  const { userAgent: android } = devices['Pixel 7'];
  const { userAgent: computer } = devices['Desktop Chrome'];

  test.describe('auf dem iPhone', () => {
    test.use({ userAgent: iphone });

    test('nennt die Schritte und erklärt, warum man sich in der App anmeldet', async ({ page }) => {
      await page.goto('/');
      await hinweis(page).click();
      const schritte = page.getByRole('listitem');
      await expect(schritte).toHaveCount(4);
      await expect(schritte.nth(0)).toContainText('Teilen');
      await expect(schritte.nth(1)).toContainText('Zum Home-Bildschirm');
      await expect(page.getByText('Safari und die App teilen ihren Speicher nicht')).toBeVisible();
      await expect(page.getByText('„Gerät hinzufügen“')).toBeVisible();
      await page.getByRole('link', { name: 'Zurück' }).click();
      await expect(drin(page)).toBeVisible();
    });

    test('steht schon vor der Anmeldung bereit', async ({ browser, baseURL }) => {
      const kontext = await browser.newContext({ ...GAST, baseURL, userAgent: iphone });
      const page = await kontext.newPage();
      await page.goto('/');
      await hinweis(page).click();
      await expect(page.getByText('Zum Home-Bildschirm')).toBeVisible();
      await kontext.close();
    });

    test('verschwindet, wenn man sagt, dass die App schon dort liegt', async ({ page }) => {
      await page.goto('/installieren');
      await page.getByRole('button', { name: 'Sie liegt schon dort' }).click();
      await expect(page.getByRole('listitem')).toHaveCount(0);
      await page.getByRole('link', { name: 'Zurück' }).click();
      await expect(drin(page)).toBeVisible();
      await page.reload();
      await expect(drin(page)).toBeVisible();
      await expect(hinweis(page)).toHaveCount(0);

      // Ein Versehen lässt sich zurücknehmen.
      await page.goto('/installieren');
      await page.getByRole('button', { name: 'Anleitung wieder zeigen' }).click();
      await expect(page.getByRole('listitem')).toHaveCount(4);
    });

    test('fehlt in der installierten App', async ({ page }) => {
      // So meldet sich Safari, wenn die App vom Startbildschirm geöffnet wurde.
      await page.addInitScript(() => Object.assign(navigator, { standalone: true }));
      await page.goto('/');
      await expect(drin(page)).toBeVisible();
      await expect(hinweis(page)).toHaveCount(0);
      await page.goto('/installieren');
      await expect(page).toHaveURL('/');
    });
  });

  test.describe('auf Android', () => {
    test.use({ userAgent: android });
    /** Chrome schickt das nur, solange die App nicht installiert ist. */
    const bieteAn = (page: Page) =>
      page.evaluate(() => {
        const angebot = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
          prompt: async () => {
            dispatchEvent(new Event('appinstalled'));
            return { outcome: 'accepted' };
          },
        });
        dispatchEvent(angebot);
      });

    test('nennt andere Schritte als auf dem iPhone', async ({ page }) => {
      await page.goto('/');
      await hinweis(page).click();
      await expect(page.getByRole('listitem').nth(1)).toContainText(
        'Zum Startbildschirm hinzufügen',
      );
      await expect(page.getByText(/Safari|Home-Bildschirm/)).toHaveCount(0);
    });

    test('installiert auf Knopfdruck und erscheint danach nicht mehr', async ({ page }) => {
      await page.goto('/');
      await expect(hinweis(page)).toBeVisible();
      await bieteAn(page);
      await hinweis(page).click();
      await page.getByRole('button', { name: 'App installieren' }).click();
      await expect(
        page.getByRole('heading', { name: 'Die App liegt auf deinem Startbildschirm' }),
      ).toBeVisible();
      await page.goto('/');
      await expect(drin(page)).toBeVisible();
      await expect(hinweis(page)).toHaveCount(0);

      // Wieder entfernt: Dann bietet Chrome sie erneut an.
      await bieteAn(page);
      await expect(hinweis(page)).toBeVisible();
    });
  });

  test.describe('am Computer', () => {
    test.use({ userAgent: computer, hasTouch: false });

    test('erscheint nicht', async ({ page }) => {
      await page.goto('/');
      await expect(drin(page)).toBeVisible();
      await expect(hinweis(page)).toHaveCount(0);
      await page.goto('/installieren');
      await expect(page.getByText('Öffne diese Adresse auf deinem Handy')).toBeVisible();
    });
  });
});
