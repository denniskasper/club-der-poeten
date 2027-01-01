import { randomUUID } from 'node:crypto';
import type { Pushnachricht } from '@cdp/regeln/schnittstelle';
import { devices, type Page } from '@playwright/test';
import { neuesMitglied } from './gruppe';
import { expect, test } from './hilfe';

test.describe.configure({ timeout: 60_000 });
// Die schlanke Fassung, die Playwright sonst nimmt, zeigt nie Mitteilungen an.
test.use({ channel: 'chromium' });

const schalter = (page: Page) => page.getByRole('switch', { name: 'Push-Nachrichten' });
const einstellen = (page: Page, erlaubnis: NotificationPermission) =>
  page.evaluate((e) => localStorage.setItem('test-erlaubnis', e), erlaubnis);

/**
 * Chromium hat in Tests keinen Pushdienst. Ersetzt sind nur die Frage nach der Erlaubnis und das Abo
 * bei diesem Dienst. Anzeigen und antippen lässt sich eine Nachricht wirklich.
 */
async function ersetzePushdienst(page: Page) {
  await page.context().grantPermissions(['notifications']);
  await page.context().addInitScript(() => {
    const ABO = 'test-abo';
    const erlaubnis = () => localStorage.getItem('test-erlaubnis') ?? 'default';
    Object.defineProperty(Notification, 'permission', { get: erlaubnis });
    Notification.requestPermission = async () => {
      localStorage.setItem('test-gefragt', 'ja');
      if (erlaubnis() === 'default') localStorage.setItem('test-erlaubnis', 'granted');
      return erlaubnis() as NotificationPermission;
    };
    const abo = () => {
      const endpoint = localStorage.getItem(ABO);
      if (!endpoint) return null;
      const keys = { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) };
      return {
        endpoint,
        toJSON: () => ({ endpoint, keys }),
        unsubscribe: async () => {
          localStorage.removeItem(ABO);
          return true;
        },
      } as unknown as PushSubscription;
    };
    PushManager.prototype.getSubscription = async () => abo();
    PushManager.prototype.subscribe = async (optionen) => {
      if (!optionen?.userVisibleOnly || !optionen.applicationServerKey) throw new TypeError();
      localStorage.setItem(ABO, `https://fcm.googleapis.com/fcm/send/${crypto.randomUUID()}`);
      return abo()!;
    };
  });
}

/** Schaltet Push im Profil ein und gibt die Adresse dieses Geräts zurück. */
async function schalteEin(page: Page) {
  await page.goto('/profil');
  await schalter(page).click();
  await expect(schalter(page)).toBeChecked();
  return (await page.evaluate(() => localStorage.getItem('test-abo')))!;
}

/**
 * Stellt dem Service Worker zu, was der Server verschickt hätte, und wartet, bis er es anzeigt. Fragt
 * man Chromium mit `getNotifications` schon währenddessen, verwirft es die Mitteilung.
 */
async function stelleZu(page: Page, nachricht: Pushnachricht) {
  const [dienst] = page.context().serviceWorkers();
  await dienst!.evaluate(() => {
    const sw = self as unknown as { registration: ServiceWorkerRegistration; gezeigt: boolean };
    const zeige = ServiceWorkerRegistration.prototype.showNotification;
    sw.gezeigt = false;
    sw.registration.showNotification = async (...angaben) => {
      await zeige.apply(sw.registration, angaben);
      setTimeout(() => (sw.gezeigt = true), 100);
    };
  });
  const cdp = await page.context().newCDPSession(page);
  const registrationId = new Promise<string>((fertig) =>
    cdp.on('ServiceWorker.workerRegistrationUpdated', ({ registrations: [r] }) => {
      if (r) fertig(r.registrationId);
    }),
  );
  await cdp.send('ServiceWorker.enable');
  await cdp.send('ServiceWorker.deliverPushMessage', {
    origin: new URL(page.url()).origin,
    registrationId: await registrationId,
    data: JSON.stringify(nachricht),
  });
  await expect
    .poll(() => dienst!.evaluate(() => (self as unknown as { gezeigt: boolean }).gezeigt))
    .toBe(true);
  await cdp.detach();
}

const angezeigt = (page: Page) =>
  page.evaluate(async () =>
    (await (await navigator.serviceWorker.ready).getNotifications()).map(
      ({ title, body, silent }) => ({ title, body, silent }),
    ),
  );

/** Tippt die Nachricht mit diesem Titel an. Gibt zurück, welche Adresse dabei neu aufging. */
async function tippeAn(page: Page, titel: string, ohneFenster = false) {
  const [dienst] = page.context().serviceWorkers();
  return dienst!.evaluate(
    async ([titel, ohneFenster]) => {
      // Die Typen dafür gibt es nur ohne die des Fensters, siehe `tsconfig.sw.json`.
      const sw = self as unknown as EventTarget & {
        registration: ServiceWorkerRegistration;
        clients: {
          openWindow: (pfad: string) => Promise<null>;
          matchAll: () => Promise<unknown[]>;
        };
        NotificationEvent: new (art: string, angaben: object) => Event;
      };
      const nachricht = (await sw.registration.getNotifications()).find((n) => n.title === titel);
      let geoeffnet: string | undefined;
      // Ohne echten Fingertipp darf ein Service Worker kein Fenster öffnen.
      sw.clients.openWindow = async (pfad) => {
        geoeffnet = pfad;
        return null;
      };
      const { matchAll } = sw.clients;
      if (ohneFenster) sw.clients.matchAll = async () => [];
      const wartet: Promise<unknown>[] = [];
      const klick = new sw.NotificationEvent('notificationclick', { notification: nachricht });
      Object.assign(klick, { waitUntil: (p: Promise<unknown>) => wartet.push(p) });
      sw.dispatchEvent(klick);
      await Promise.all(wartet);
      sw.clients.matchAll = matchAll;
      return geoeffnet;
    },
    [titel, ohneFenster] as const,
  );
}

const legeAn = async (page: Page, titel: string) => {
  const id = randomUUID();
  const termin = { id, titel, tag: '2031-05-10', uhrzeit: '18:00' };
  const { origin } = new URL(page.url());
  expect((await page.request.post(`${origin}/api/termine`, { data: termin })).status()).toBe(201);
  return id;
};

async function schreibe(page: Page, text: string) {
  await page.goto('/chat');
  await page.getByRole('textbox', { name: 'Nachricht' }).fill(text);
  await page.getByRole('button', { name: 'Senden', exact: true }).click();
  await expect(page.getByRole('log').getByText(text)).toBeVisible();
}

test('fragt erst beim Einschalten und gilt nur für dieses Gerät', async ({ page, server }) => {
  await ersetzePushdienst(page);
  const gefragt = () => page.evaluate(() => localStorage.getItem('test-gefragt'));
  for (const pfad of ['/', '/chat', '/geld', '/profil']) await page.goto(pfad);
  await expect(schalter(page)).toBeEnabled();
  await expect(schalter(page)).not.toBeChecked();
  expect(await gefragt()).toBeNull();

  const endpunkt = await schalteEin(page);
  expect(await gefragt()).toBe('ja');
  await page.reload();
  await expect(schalter(page)).toBeChecked();

  await schalter(page).click();
  await expect(schalter(page)).not.toBeChecked();
  await page.reload();
  await expect(schalter(page)).toBeEnabled();
  await expect(schalter(page)).not.toBeChecked();
  expect(await server.pushAn(endpunkt)).toEqual([]);
});

test('erklärt, was zu tun ist, wenn das Gerät nichts zulässt', async ({ page }) => {
  await ersetzePushdienst(page);
  await page.goto('/profil');
  await einstellen(page, 'denied');
  await schalter(page).click();
  await expect(page.getByRole('alert')).toContainText('in den Einstellungen');
  await expect(schalter(page)).not.toBeChecked();
  // Inzwischen erlaubt.
  await einstellen(page, 'granted');
  await schalter(page).click();
  await expect(schalter(page)).toBeChecked();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('zeigt den wahren Stand, wenn nur die Antwort des Servers verloren geht', async ({ page }) => {
  await ersetzePushdienst(page);
  await page.goto('/profil');
  await page.route('**/api/push', async (route) => {
    if (route.request().method() === 'GET') return route.continue();
    await route.fetch();
    await route.abort();
  });
  for (const an of [true, false]) {
    await schalter(page).click();
    await expect(schalter(page)).toBeChecked({ checked: an });
    await expect(page.getByRole('alert')).toHaveCount(0);
  }
});

test('zeigt Nachrichten an, und ein Tippen führt zur passenden Stelle', async ({
  page,
  browser,
  server,
}) => {
  await ersetzePushdienst(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Ich habe ihn aufbewahrt' }).click();
  const tarek = await neuesMitglied(page, browser, server, 'Tarek');
  const adresse = new URL(page.url()).origin;
  const endpunkt = await schalteEin(page);

  // Was Merle selbst tut, meldet ihr Gerät nicht.
  await legeAn(page, 'Kino');
  expect(await server.pushAn(endpunkt)).toEqual([]);

  await tarek.goto(adresse);
  const pizza = await legeAn(tarek, 'Pizza essen');
  const [termin] = await server.pushAn(endpunkt);
  await stelleZu(page, termin!);
  const text = { title: 'Tarek plant ein Treffen', body: 'Pizza essen: Sa 10. Mai um 18:00' };
  // Die App ist gerade offen, also klingelt nichts.
  await expect.poll(() => angezeigt(page)).toEqual([{ ...text, silent: true }]);
  expect(await tippeAn(page, text.title)).toBeUndefined();
  await expect(page).toHaveURL(`/termin/${pizza}`);
  await expect(page.getByRole('heading', { name: 'Pizza essen' })).toBeVisible();
  await expect.poll(() => angezeigt(page)).toEqual([]);

  // Ist die App zu, öffnet sie sich gleich dort.
  await tarek.goto(`${adresse}/chat`);
  await tarek.getByRole('textbox', { name: 'Nachricht' }).fill('Geheimer Treffpunkt');
  await tarek.getByRole('button', { name: 'Senden', exact: true }).click();
  await expect.poll(async () => (await server.pushAn(endpunkt)).length).toBe(2);
  const nachricht = (await server.pushAn(endpunkt))[1]!;
  expect(JSON.stringify(nachricht)).not.toContain('Geheimer');
  await stelleZu(page, nachricht);
  await expect
    .poll(() => angezeigt(page))
    .toMatchObject([{ title: 'Neue Nachricht von Tarek', body: '' }]);
  const ziel = await tippeAn(page, 'Neue Nachricht von Tarek', true);
  expect(ziel).toBe(nachricht.pfad);
  await page.goto(ziel!);
  await expect(page.getByRole('log').getByText('Geheimer Treffpunkt')).toBeInViewport();
});

test('im offenen Chat führt ein Tippen von weit oben zum Neuen', async ({
  page,
  browser,
  server,
}) => {
  await ersetzePushdienst(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Ich habe ihn aufbewahrt' }).click();
  const tarek = await neuesMitglied(page, browser, server, 'Tarek');
  const endpunkt = await schalteEin(page);
  for (let i = 0; i < 3; i++) await schreibe(page, `Zeile ${i}\n`.repeat(25).trim());
  const verlauf = page.getByRole('log', { name: 'Chat' });
  // Kommt die Bestätigung der eigenen Nachricht erst danach, springt der Chat noch einmal nach unten.
  await expect(page.getByText('Wird gesendet')).toHaveCount(0);
  await expect(async () => {
    await verlauf.evaluate((el) => (el.scrollTop = 0));
    await page.waitForTimeout(500);
    expect(await verlauf.evaluate((el) => el.scrollTop)).toBe(0);
  }).toPass();
  await tarek.goto(`${new URL(page.url()).origin}/chat`);
  await tarek.getByRole('textbox', { name: 'Nachricht' }).fill('Wer bringt Eis mit?');
  await tarek.getByRole('button', { name: 'Senden', exact: true }).click();
  const neue = verlauf.getByText('Wer bringt Eis mit?');
  await expect(neue).toBeAttached();
  await expect(neue).not.toBeInViewport();

  await expect.poll(async () => (await server.pushAn(endpunkt)).length).toBe(1);
  const [nachricht] = await server.pushAn(endpunkt);
  await stelleZu(page, nachricht!);
  await expect.poll(async () => (await angezeigt(page)).length).toBe(1);
  await tippeAn(page, 'Neue Nachricht von Tarek');
  await expect(neue).toBeInViewport();
});

test('bei einer Zahlung führt ein Tippen zur Frage unter „Geld“', async ({
  page,
  browser,
  server,
}) => {
  await ersetzePushdienst(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Ich habe ihn aufbewahrt' }).click();
  const tarek = await neuesMitglied(page, browser, server, 'Tarek');
  const endpunkt = await schalteEin(page);
  await page.goto('/ausgabe');
  await page.getByRole('textbox', { name: 'Betrag' }).fill('30');
  await page.getByRole('textbox', { name: 'Wofür' }).fill('Hotel');
  await page.getByRole('button', { name: 'Eintragen', exact: true }).click();
  await expect(page).not.toHaveURL(/ausgabe/);
  await tarek.goto(`${new URL(page.url()).origin}/geld`);
  await tarek.getByRole('button', { name: /als beglichen markieren/ }).click();
  await tarek.getByRole('button', { name: 'Bar', exact: true }).click();
  await tarek.getByRole('button', { name: 'Als beglichen eintragen' }).click();

  await expect.poll(async () => (await server.pushAn(endpunkt)).length).toBe(1);
  // „Geld“ ist schon offen, und die Frage steht weiter oben.
  await page.goto('/geld');
  await page.setViewportSize({ width: 400, height: 320 });
  const frage = page.getByRole('region', { name: 'Zahlung von Tarek' });
  await expect(page.getByText('Hotel')).toBeVisible();
  await page.getByText('Hotel').scrollIntoViewIfNeeded();
  await page.locator('.verlauf').evaluate((el) => (el.scrollTop = el.scrollHeight));
  await expect(frage).not.toBeInViewport();
  await stelleZu(page, (await server.pushAn(endpunkt))[0]!);
  const titel = 'Tarek hat eine Zahlung eingetragen';
  await expect.poll(() => angezeigt(page)).toMatchObject([{ title: titel }]);
  await tippeAn(page, titel);
  await expect(page).toHaveURL(/\/geld#/);
  await expect(frage).toBeInViewport();
});

test('ein Tippen führt auch dann hin, wenn die App geschlafen hat', async ({
  page,
  browser,
  server,
}) => {
  await ersetzePushdienst(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Ich habe ihn aufbewahrt' }).click();
  const tarek = await neuesMitglied(page, browser, server, 'Tarek');
  const adresse = new URL(page.url()).origin;
  const endpunkt = await schalteEin(page);
  await page.goto('/ausgabe');
  await page.getByRole('textbox', { name: 'Betrag' }).fill('30');
  await page.getByRole('textbox', { name: 'Wofür' }).fill('Hotel');
  await page.getByRole('button', { name: 'Eintragen', exact: true }).click();
  await expect(page).not.toHaveURL(/ausgabe/);

  // Diese Verbindung steht scheinbar, meldet aber nichts mehr.
  await page.routeWebSocket('**/api/ws', () => {});
  await page.setViewportSize({ width: 400, height: 320 });
  await page.goto('/geld');
  await expect(page.getByText('Hotel')).toBeVisible();
  await page.waitForLoadState('networkidle');
  await page.locator('.verlauf').evaluate((el) => (el.scrollTop = el.scrollHeight));

  await tarek.goto(`${adresse}/geld`);
  await tarek.getByRole('button', { name: /als beglichen markieren/ }).click();
  await tarek.getByRole('button', { name: 'Bar', exact: true }).click();
  await tarek.getByRole('button', { name: 'Als beglichen eintragen' }).click();
  await expect.poll(async () => (await server.pushAn(endpunkt)).length).toBe(1);
  const pizza = await legeAn(tarek, 'Pizza essen');
  const [zahlung, termin] = await server.pushAn(endpunkt);

  const frage = page.getByRole('region', { name: 'Zahlung von Tarek' });
  await expect(frage).toHaveCount(0);
  await stelleZu(page, zahlung!);
  await tippeAn(page, zahlung!.titel);
  await expect(frage).toBeInViewport();

  // Derselbe Kasten noch einmal: Auch eine zweite Frage zur selben Zahlung führt dorthin.
  await page.locator('.verlauf').evaluate((el) => (el.scrollTop = el.scrollHeight));
  await expect(frage).not.toBeInViewport();
  await stelleZu(page, zahlung!);
  await tippeAn(page, zahlung!.titel);
  await expect(frage).toBeInViewport();

  await stelleZu(page, termin!);
  await tippeAn(page, termin!.titel);
  await expect(page).toHaveURL(`/termin/${pizza}`);
  await expect(page.getByRole('heading', { name: 'Pizza essen' })).toBeVisible();
});

test('nach dem Abmelden kommt nichts mehr', async ({ page, browser, server }) => {
  await ersetzePushdienst(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Ich habe ihn aufbewahrt' }).click();
  const tarek = await neuesMitglied(page, browser, server, 'Tarek');
  const endpunkt = await schalteEin(page);
  await tarek.goto(new URL(page.url()).origin);
  await page.getByRole('button', { name: 'Abmelden' }).click();
  await page.getByRole('button', { name: 'Ja, abmelden' }).click();
  await expect(page.getByRole('textbox', { name: 'E-Mail-Adresse' })).toBeVisible();
  await legeAn(tarek, 'Pizza essen');
  expect(await server.pushAn(endpunkt)).toEqual([]);
});

test.describe('auf dem iPhone', () => {
  test.use({ userAgent: devices['iPhone 15'].userAgent });

  test('steht im Browser, dass die App dafür installiert sein muss', async ({ page }) => {
    await page.goto('/profil');
    await expect(schalter(page)).toHaveCount(0);
    await page.getByRole('link', { name: /Push-Nachrichten.*App auf dem Startbildschirm/ }).click();
    await expect(page.getByText('Zum Home-Bildschirm')).toBeVisible();
  });

  test('gibt es in der installierten App den Schalter', async ({ page }) => {
    await page.addInitScript(() => Object.assign(navigator, { standalone: true }));
    await ersetzePushdienst(page);
    await schalteEin(page);
  });
});
