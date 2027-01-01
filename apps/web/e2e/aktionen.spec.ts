import { stelleImChat } from '@cdp/regeln/schnittstelle';
import { verschluessle, type Gruppenschluessel } from '@cdp/regeln/verschluesselung';
import type { Browser, Locator, Page } from '@playwright/test';
import { expect, GAST, test } from './hilfe';

// Mehrere Geräte spielen mit, und jedes meldet sich erst an.
test.describe.configure({ timeout: 90_000 });

type Server = { codeAn: (email: string) => Promise<string> };

const verlauf = (page: Page) => page.getByRole('log', { name: 'Chat' });
const menue = (page: Page) => page.getByRole('dialog', { name: /^Nachricht von / });
const textfeld = (page: Page) => page.getByRole('textbox', { name: 'Nachricht' });
/** Die Nachricht, wie sie im Verlauf steht. Antippen öffnet das Menü. */
const nachricht = (page: Page, text: string) =>
  verlauf(page).getByRole('button', { name: text, exact: true });
const reaktion = (page: Page, name: string) => verlauf(page).getByRole('button', { name });
/** Das Zitat über einer Antwort. */
const zitat = (page: Page, von: string, text: string) =>
  verlauf(page).getByRole('button', { name: `Antwort auf ${von}: ${text}` });

/**
 * Der Wiederherstellungscode steht über dem Chat, bis er aufbewahrt ist. Am Handy bliebe sonst zu
 * wenig Verlauf, um neben dem Menü noch die Nachricht zu treffen.
 */
async function bewahreCodeAuf(page: Page) {
  await page.getByRole('button', { name: 'Ich habe ihn aufbewahrt' }).click();
  await expect(page.getByRole('region', { name: 'Wiederherstellungscode' })).toHaveCount(0);
}

async function oeffneChat(page: Page) {
  await page.goto('/chat');
  await expect(verlauf(page)).toBeVisible();
  await bewahreCodeAuf(page);
}

async function schreibe(page: Page, text: string) {
  await textfeld(page).fill(text);
  await page.getByRole('button', { name: 'Senden' }).click();
  await expect(nachricht(page, text)).toBeAttached();
}

async function waehle(page: Page, text: string, ...knoepfe: string[]) {
  await nachricht(page, text).click();
  for (const name of knoepfe) await menue(page).getByRole('button', { name }).click();
  await expect(menue(page)).toHaveCount(0);
}

async function gibCodeEin(page: Page, server: Server, email: string, knopf: string) {
  await page.getByRole('textbox', { name: 'E-Mail-Adresse' }).fill(email);
  await page.getByRole('button', { name: 'Code schicken' }).click();
  await expect(page.getByRole('heading', { name: 'Gib den Code ein' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Code' }).fill(await server.codeAn(email));
  await page.getByRole('button', { name: knopf, exact: true }).click();
}

/** Liest die Schlüssel eines Geräts, mit `neue` legt es sie vorher dort ab. */
const schluesselVon = (page: Page, neue?: unknown[]) =>
  page.evaluate(
    (eintraege) =>
      new Promise<unknown[]>((fertig, fehler) => {
        const oeffnen = indexedDB.open('club-der-poeten', 1);
        oeffnen.onerror = fehler;
        oeffnen.onupgradeneeded = () =>
          oeffnen.result.createObjectStore('schluessel', { keyPath: 'version' });
        oeffnen.onsuccess = () => {
          const vorgang = oeffnen.result.transaction('schluessel', 'readwrite');
          const fach = vorgang.objectStore('schluessel');
          eintraege?.forEach((e) => fach.put(e));
          const alle = fach.getAll();
          vorgang.oncomplete = () => {
            oeffnen.result.close();
            fertig(alle.result);
          };
        };
      }),
    neue,
  );

/** Bringt den Schlüssel von Gerät zu Gerät. Den Weg über den QR-Code prüft `chat.spec.ts`. */
async function schalteFrei(von: Page, neu: Page) {
  await schluesselVon(neu, await schluesselVon(von));
  await neu.goto('/chat');
  await expect(verlauf(neu)).toBeVisible();
}

/** Merle lädt Tarek ein. Danach haben beide den Chat offen. */
async function zuZweit(page: Page, browser: Browser, server: Server) {
  await page.goto('/einladen');
  await page.getByRole('button', { name: 'Einladungslink erstellen' }).click();
  const link = await page.getByRole('textbox', { name: 'Einladungslink' }).inputValue();
  await oeffneChat(page);
  const tarek = await (await browser.newContext(GAST)).newPage();
  await tarek.goto(link);
  await tarek.getByRole('textbox', { name: 'Dein Name' }).fill('Tarek');
  await gibCodeEin(tarek, server, 'tarek@example.org', 'Beitreten');
  await expect(tarek.getByRole('link', { name: 'Profil von Tarek' })).toBeVisible();
  await schalteFrei(page, tarek);
  await bewahreCodeAuf(tarek);
  return tarek;
}

const stelleVon = async (was: Locator) => (await was.boundingBox())!;

test('das Menü schwebt über dem Verlauf und schließt mit Escape oder einem Tippen daneben', async ({
  page,
}) => {
  await oeffneChat(page);
  for (const text of ['Eins', 'Zwei', 'Drei']) await schreibe(page, text);
  // Nach dem Schreiben kommt am Handy erst die Navigation zurück.
  await textfeld(page).blur();
  await expect(page.getByRole('navigation')).toBeVisible();
  const texte = ['Eins', 'Zwei', 'Drei'].map((t) => nachricht(page, t));
  const masse = async () => ({
    stellen: await Promise.all(texte.map(stelleVon)),
    hoehe: await verlauf(page).evaluate((el) => [el.scrollHeight, el.scrollTop]),
  });
  const vorher = await masse();

  for (const text of ['Eins', 'Drei']) {
    await nachricht(page, text).click();
    await expect(menue(page)).toBeVisible();
    await expect(menue(page)).toBeInViewport({ ratio: 1 });
    await expect(nachricht(page, text)).toHaveAttribute('aria-expanded', 'true');
    expect(await masse()).toEqual(vorher);
    // Auch die Rückfrage vor dem Löschen passt hinein.
    await menue(page).getByRole('button', { name: 'Löschen' }).click();
    await expect(menue(page)).toBeInViewport({ ratio: 1 });
    expect(await masse()).toEqual(vorher);
    await page.keyboard.press('Escape');
    await expect(menue(page)).toHaveCount(0);
  }

  await nachricht(page, 'Zwei').click();
  await expect(menue(page)).toBeVisible();
  await page.getByRole('heading', { name: 'Chat' }).click();
  await expect(menue(page)).toHaveCount(0);
  await nachricht(page, 'Zwei').click();
  await expect(menue(page)).toBeVisible();
  await nachricht(page, 'Zwei').click({ position: { x: 5, y: 5 } });
  await expect(menue(page)).toHaveCount(0);
});

test('eine Antwort zeigt ein Zitat, und das springt zur ursprünglichen Nachricht', async ({
  page,
  browser,
  server,
}) => {
  const tarek = await zuZweit(page, browser, server);
  await schreibe(page, 'Wer kommt mit?');
  await schreibe(page, `Lang ${'und noch mehr '.repeat(250)}`.trim());
  await waehle(tarek, 'Wer kommt mit?', 'Antworten');
  await expect(tarek.getByText('Antwort an Merle: Wer kommt mit?')).toBeVisible();
  await expect(textfeld(tarek)).toBeFocused();
  await tarek.getByRole('button', { name: 'Antwort verwerfen' }).click();
  await expect(tarek.getByText('Antwort an Merle')).toHaveCount(0);

  await waehle(tarek, 'Wer kommt mit?', 'Antworten');
  await schreibe(tarek, 'Ich!');
  await expect(tarek.getByText('Antwort an Merle')).toHaveCount(0);
  await schreibe(tarek, 'Ohne Zitat');
  for (const p of [tarek, page]) {
    await expect(verlauf(p).getByRole('button', { name: /^Antwort auf/ })).toHaveCount(1);
    await expect(nachricht(p, 'Wer kommt mit?')).not.toBeInViewport();
    await zitat(p, 'Merle', 'Wer kommt mit?').click();
    await expect(nachricht(p, 'Wer kommt mit?')).toBeInViewport();
    // Mit der Tastatur geht es von dort weiter.
    await expect(nachricht(p, 'Wer kommt mit?')).toBeFocused();
  }
  await tarek.context().close();
});

test('das Zitat springt auch zu einer Nachricht, die weit zurückliegt und noch nicht geladen ist', async ({
  page,
  server,
}) => {
  await oeffneChat(page);
  await schreibe(page, 'Ganz am Anfang');
  await waehle(page, 'Ganz am Anfang', 'Antworten');
  await schreibe(page, 'Erste Antwort');
  // Mehr, als der Server auf einmal herausgibt.
  const schluessel = (await schluesselVon(page))[0] as Gruppenschluessel;
  await server.schreibeAls(
    'Jonte',
    schluessel,
    Array.from({ length: 700 }, (_, i) => `Nachricht ${i + 1}`),
  );
  await page.reload();
  await expect(nachricht(page, 'Nachricht 700')).toBeInViewport();
  await expect(nachricht(page, 'Ganz am Anfang')).toHaveCount(0);
  // Auf einem zweiten Gerät war sie noch zu sehen, und dort hat Merle noch einmal geantwortet.
  const alt = (await (await page.request.get('/api/nachrichten')).json()) as { id: string }[];
  const erste = await page.evaluate(async (vor) => {
    for (;;) {
      const seite = await (await fetch(`/api/nachrichten?vor=${vor}`)).json();
      if (seite.length < 100) return seite[0];
      vor = seite[0].id;
    }
  }, alt[0]!.id);
  const id = crypto.randomUUID();
  const inhalt = await verschluessle(schluessel, stelleImChat(id, erste.von, erste.id), {
    text: 'Darauf komme ich zurück',
  });
  await page.request.post('/api/nachrichten', { data: { id, inhalt, antwortAuf: erste.id } });
  await expect(nachricht(page, 'Darauf komme ich zurück')).toBeVisible();
  await expect(zitat(page, 'Merle', 'Ganz am Anfang')).toBeVisible();

  // Klappt das Laden nicht, sagt der Chat es und springt auch später nicht von selbst.
  await page.route('**/api/nachrichten?vor=*', (r) => r.abort());
  await zitat(page, 'Merle', 'Ganz am Anfang').click();
  await expect(page.getByRole('alert')).toContainText('nicht geklappt');
  await page.unroute('**/api/nachrichten?vor=*');
  await schreibe(page, 'Bin wieder da');
  await expect(textfeld(page)).toBeFocused();
  await expect(nachricht(page, 'Bin wieder da')).toBeInViewport();
  await expect(nachricht(page, 'Ganz am Anfang')).toHaveCount(0);

  await zitat(page, 'Merle', 'Ganz am Anfang').click();
  await expect(nachricht(page, 'Ganz am Anfang')).toBeInViewport();
  await expect(nachricht(page, 'Ganz am Anfang')).toBeFocused();
  // Dazwischen fehlt nichts.
  await expect(verlauf(page).locator('[data-nachricht]')).toHaveCount(704);
});

test('Reaktionen und Gelöschtes erscheinen auch weiter oben im geladenen Verlauf', async ({
  page,
  browser,
  server,
}) => {
  const tarek = await zuZweit(page, browser, server);
  await schreibe(page, 'Weit oben');
  await schreibe(page, 'Gleich weg');
  await expect(nachricht(tarek, 'Gleich weg')).toBeVisible();
  const schluessel = (await schluesselVon(page))[0] as Gruppenschluessel;
  await server.schreibeAls(
    'Jonte',
    schluessel,
    Array.from({ length: 150 }, (_, i) => `Nachricht ${i + 1}`),
  );
  await server.meldeAlles();
  for (const p of [page, tarek]) {
    await expect(nachricht(p, 'Nachricht 150')).toBeAttached();
    await expect(nachricht(p, 'Weit oben')).toBeAttached();
  }
  await waehle(page, 'Weit oben', 'Mit 🎉 reagieren');
  await expect(reaktion(tarek, '🎉 von Merle')).toBeAttached();
  await waehle(page, 'Gleich weg', 'Löschen', 'Für alle löschen');
  for (const p of [page, tarek]) await expect(p.getByText('Gleich weg')).toHaveCount(0);
  await expect(nachricht(tarek, 'Diese Nachricht wurde gelöscht')).toBeAttached();
  await tarek.context().close();
});

test('Reaktionen erscheinen sofort bei allen, lassen sich zurücknehmen und bleiben geheim', async ({
  page,
  browser,
  server,
}) => {
  const tarek = await zuZweit(page, browser, server);
  const verschickt: string[] = [];
  for (const p of [page, tarek])
    p.on('request', (a) => verschickt.push(a.url(), a.postData() ?? ''));
  await schreibe(page, 'Morgen Pizza?');

  await waehle(tarek, 'Morgen Pizza?', 'Mit 👍 reagieren');
  await expect(reaktion(page, '👍 von Tarek')).toBeInViewport();
  await expect(reaktion(page, '👍 von Tarek')).toHaveAttribute('aria-pressed', 'false');
  await expect(reaktion(tarek, '👍 von Tarek')).toHaveAttribute('aria-pressed', 'true');
  // Die eigene hebt sich ab.
  const farbe = (p: Page) =>
    reaktion(p, '👍 von Tarek').evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(await farbe(tarek)).not.toBe(await farbe(page));
  // Dieselbe Reaktion zählt zusammen, eine zweite steht daneben.
  await reaktion(page, '👍 von Tarek').click();
  await expect(reaktion(tarek, '👍 von Merle, Tarek')).toBeVisible();
  await waehle(tarek, 'Morgen Pizza?', 'Mit ❤️ reagieren');
  await expect(reaktion(page, '❤️ von Tarek')).toBeVisible();

  // Zurücknehmen geht an der Reaktion und im Menü.
  await reaktion(tarek, '👍 von Merle, Tarek').click();
  await expect(reaktion(page, '👍 von Merle')).toBeVisible();
  await expect(reaktion(page, '👍 von Merle, Tarek')).toHaveCount(0);
  await expect(reaktion(page, '❤️ von Tarek')).toBeVisible();
  await waehle(tarek, 'Morgen Pizza?', 'Mit ❤️ reagieren');
  await expect(reaktion(page, '❤️')).toHaveCount(0);

  const reaktionen = verschickt.filter((_, i) => verschickt[i - 1]?.endsWith('/reaktion'));
  expect(reaktionen.filter(Boolean).length).toBeGreaterThanOrEqual(4);
  expect(new Set(reaktionen.filter(Boolean).map((r) => r.length)).size).toBe(1);
  for (const emoji of ['👍', '❤️', encodeURIComponent('👍'), encodeURIComponent('❤️')])
    expect(verschickt.join('\n').includes(emoji), emoji).toBe(false);
  await tarek.context().close();
});

test('Text lässt sich kopieren', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await oeffneChat(page);
  await schreibe(page, 'Treffpunkt am Brunnen');
  await nachricht(page, 'Treffpunkt am Brunnen').click();
  await menue(page).getByRole('button', { name: 'Text kopieren' }).click();
  await expect(menue(page).getByText('Kopiert')).toBeVisible();
  await expect(menue(page)).toHaveCount(0);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('Treffpunkt am Brunnen');
});

test('„Für alle löschen“ entfernt die eigene Nachricht überall, auch aus Zitaten', async ({
  page,
  browser,
  server,
}) => {
  const tarek = await zuZweit(page, browser, server);
  await schreibe(page, 'Falscher Chat');
  await waehle(tarek, 'Falscher Chat', 'Mit 😮 reagieren');
  await waehle(tarek, 'Falscher Chat', 'Antworten');
  await schreibe(tarek, 'Wie bitte?');
  await expect(zitat(page, 'Merle', 'Falscher Chat')).toBeVisible();

  // Fremde Nachrichten löscht man nur für sich.
  await nachricht(tarek, 'Falscher Chat').click();
  await menue(tarek).getByRole('button', { name: 'Löschen' }).click();
  await expect(menue(tarek).getByRole('button', { name: 'Nur für mich löschen' })).toBeVisible();
  await expect(menue(tarek).getByRole('button', { name: 'Für alle löschen' })).toHaveCount(0);
  await menue(tarek).getByRole('button', { name: 'Abbrechen' }).click();
  // Tarek will gerade noch einmal antworten.
  await waehle(tarek, 'Falscher Chat', 'Antworten');

  await waehle(page, 'Falscher Chat', 'Löschen', 'Für alle löschen');
  await expect(nachricht(page, 'Du hast diese Nachricht gelöscht')).toBeVisible();
  await expect(nachricht(tarek, 'Diese Nachricht wurde gelöscht')).toBeVisible();
  for (const p of [page, tarek]) {
    await expect(p.getByText('Falscher Chat')).toHaveCount(0);
    await expect(zitat(p, 'Merle', 'Gelöschte Nachricht')).toBeVisible();
    await expect(reaktion(p, '😮')).toHaveCount(0);
  }
  await expect(tarek.getByText('Antwort an Merle: Gelöschte Nachricht')).toBeVisible();

  await nachricht(page, 'Du hast diese Nachricht gelöscht').click();
  await expect(menue(page).getByRole('button')).toHaveText(['Löschen']);
  await tarek.context().close();
});

test('„Nur für mich löschen“ gilt auf allen eigenen Geräten und sonst nirgends', async ({
  page,
  browser,
  server,
}) => {
  const tarek = await zuZweit(page, browser, server);
  const zweites = await (await browser.newContext(GAST)).newPage();
  await zweites.goto('/');
  await gibCodeEin(zweites, server, 'tarek@example.org', 'Anmelden');
  await expect(zweites.getByRole('link', { name: 'Profil von Tarek' })).toBeVisible();
  await schalteFrei(page, zweites);

  await schreibe(page, 'Räum mich weg');
  await waehle(page, 'Räum mich weg', 'Antworten');
  await schreibe(page, 'Das bleibt');
  await expect(nachricht(zweites, 'Das bleibt')).toBeVisible();
  await waehle(tarek, 'Räum mich weg', 'Löschen', 'Nur für mich löschen');
  for (const p of [tarek, zweites]) {
    await expect(p.getByText('Räum mich weg')).toHaveCount(0);
    await expect(nachricht(p, 'Das bleibt')).toBeVisible();
    // Anders als beim Löschen für alle bleibt hier auch kein Platzhalter.
    await expect(nachricht(p, 'Diese Nachricht wurde gelöscht')).toHaveCount(0);
    // Zu dem, was hier nicht mehr steht, führt auch kein Zitat.
    await expect(verlauf(p).getByText('Gelöschte Nachricht')).toBeVisible();
    await expect(verlauf(p).getByRole('button', { name: /^Antwort auf/ })).toHaveCount(0);
  }
  await zweites.reload();
  await expect(nachricht(zweites, 'Das bleibt')).toBeVisible();
  await expect(zweites.getByText('Räum mich weg')).toHaveCount(0);
  await expect(nachricht(page, 'Räum mich weg')).toBeVisible();
  await expect(zitat(page, 'Merle', 'Räum mich weg')).toBeVisible();
  for (const p of [tarek, zweites]) await p.context().close();
});

test('alles geht mit der Tastatur, und der Fokus geht nie verloren', async ({ page }) => {
  const { keyboard } = page;
  /** Tab, bis dieser Knopf den Fokus hat. */
  const tabBis = async (ziel: Locator) => {
    for (let i = 0; i < 15; i++) {
      await keyboard.press('Tab');
      if (await ziel.evaluate((el) => el === document.activeElement)) return;
    }
    await expect(ziel).toBeFocused();
  };
  const imMenue = (name: string) => menue(page).getByRole('button', { name });
  await oeffneChat(page);
  await schreibe(page, 'Hallo');
  await schreibe(page, 'Tippfehler');

  // Solange sie noch gesendet wird, nimmt sie keinen Fokus an.
  await expect(nachricht(page, 'Hallo')).toBeEnabled();
  await nachricht(page, 'Hallo').focus();
  await keyboard.press('Enter');
  await expect(menue(page)).toBeFocused();
  await expect(menue(page)).toHaveAccessibleName('Nachricht von Merle');
  await keyboard.press('Escape');
  await expect(nachricht(page, 'Hallo')).toBeFocused();

  await keyboard.press('Enter');
  await tabBis(imMenue('Mit 🎉 reagieren'));
  await keyboard.press('Space');
  await expect(reaktion(page, '🎉 von Merle')).toBeVisible();
  await expect(nachricht(page, 'Hallo')).toBeFocused();
  await tabBis(reaktion(page, '🎉 von Merle'));
  await keyboard.press('Enter');
  await expect(reaktion(page, '🎉 von Merle')).toHaveCount(0);
  await expect(nachricht(page, 'Hallo')).toBeFocused();

  await keyboard.press('Enter');
  await tabBis(imMenue('Antworten'));
  await keyboard.press('Enter');
  await expect(textfeld(page)).toBeFocused();
  await page.getByRole('button', { name: 'Antwort verwerfen' }).focus();
  await keyboard.press('Enter');
  await expect(page.getByText('Antwort an Merle')).toHaveCount(0);
  await expect(textfeld(page)).toBeFocused();

  await nachricht(page, 'Hallo').focus();
  await keyboard.press('Enter');
  await tabBis(imMenue('Antworten'));
  await keyboard.press('Enter');
  await keyboard.type('Selber hallo');
  await tabBis(page.getByRole('button', { name: 'Senden' }));
  await keyboard.press('Enter');
  await zitat(page, 'Merle', 'Hallo').focus();
  await keyboard.press('Enter');
  await expect(nachricht(page, 'Hallo')).toBeFocused();

  // Wer hinten aus dem Menü hinausgeht, lässt es nicht offen stehen.
  await keyboard.press('Enter');
  await tabBis(imMenue('Löschen'));
  await keyboard.press('Tab');
  await expect(menue(page)).toHaveCount(0);

  await nachricht(page, 'Tippfehler').focus();
  await keyboard.press('Enter');
  await tabBis(imMenue('Löschen'));
  await keyboard.press('Enter');
  await expect(menue(page)).toBeFocused();
  await tabBis(imMenue('Für alle löschen'));
  await keyboard.press('Enter');
  await expect(nachricht(page, 'Du hast diese Nachricht gelöscht')).toBeFocused();
  await keyboard.press('Enter');
  await tabBis(imMenue('Löschen'));
  await keyboard.press('Enter');
  await tabBis(imMenue('Nur für mich löschen'));
  await keyboard.press('Enter');
  await expect(nachricht(page, 'Du hast diese Nachricht gelöscht')).toHaveCount(0);
  await expect(verlauf(page)).toBeFocused();
});

test('klappt eine Aktion nicht, sagt der Chat es, und nichts ändert sich', async ({ page }) => {
  await oeffneChat(page);
  await schreibe(page, 'Bleibt stehen');
  await page.route('**/api/nachrichten/**', (r) => r.abort());
  await waehle(page, 'Bleibt stehen', 'Löschen', 'Für alle löschen');
  await expect(page.getByRole('alert')).toContainText('nicht geklappt');
  await expect(nachricht(page, 'Bleibt stehen')).toBeVisible();
  await page.unroute('**/api/nachrichten/**');
  await waehle(page, 'Bleibt stehen', 'Mit 😂 reagieren');
  await expect(reaktion(page, '😂 von Merle')).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
});
