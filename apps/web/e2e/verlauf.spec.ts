import type { Gruppenschluessel } from '@cdp/regeln/verschluesselung';
import type { Page, Response } from '@playwright/test';
import { expect, GAST, test } from './hilfe';

test.describe.configure({ timeout: 60_000 });
// Was eine Seite über den Service Worker holt, sieht `page.route` nicht immer.
test.use({ serviceWorkers: 'block' });

const verlauf = (page: Page) => page.getByRole('log', { name: 'Chat' });
const nachricht = (page: Page, text: string) => verlauf(page).getByText(text, { exact: true });
const linie = (page: Page) => verlauf(page).getByText(/^\d+ neue Nachricht(en)?$/);
const chatLink = (page: Page) => page.getByRole('navigation').getByRole('link', { name: /^Chat/ });
const startLink = (page: Page) => page.getByRole('navigation').getByRole('link', { name: 'Start' });
const viele = (anzahl: number, wort = 'Nachricht') =>
  Array.from({ length: anzahl }, (_, i) => `${wort} ${i + 1}`);

/** Öffnet den Chat zum ersten Mal, dabei entsteht der Schlüssel. */
async function oeffneChat(page: Page): Promise<Gruppenschluessel> {
  await page.goto('/chat');
  await expect(verlauf(page)).toBeVisible();
  return page.evaluate(
    () =>
      new Promise((fertig) => {
        const oeffnen = indexedDB.open('club-der-poeten');
        oeffnen.onsuccess = () => {
          const anfrage = oeffnen.result.transaction('schluessel').objectStore('schluessel');
          anfrage.getAll().onsuccess = (e) => {
            oeffnen.result.close();
            fertig((e.target as IDBRequest).result[0]);
          };
        };
      }),
  );
}

async function schreibe(page: Page, text: string) {
  await page.getByRole('textbox', { name: 'Nachricht' }).fill(text);
  await page.getByRole('button', { name: 'Senden', exact: true }).click();
}

/** Wie viele Nachrichten noch auf dem Gerät liegen. Daneben liegt dort der Wiederherstellungscode. */
const ungesendete = (page: Page) =>
  page.evaluate(
    () => Object.keys(localStorage).filter((name) => name.startsWith('ungesendet/')).length,
  );

/**
 * Wartet, bis der Server weiß, dass alles gelesen ist. Der Titel sagt das schon vorher, und wer dann
 * neu lädt, bekommt vielleicht noch den alten Stand.
 */
async function allesGelesen(page: Page) {
  await expect
    .poll(async () => (await (await page.request.get('/api/gelesen')).json()).anzahl)
    .toBe(0);
  await expect(page).toHaveTitle('Club der Poeten');
}

/** Tut so, als wäre ein anderer Tab oder eine andere App offen. */
const zeige = (page: Page, sichtbar: boolean) =>
  page.evaluate((an) => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: !an });
    document.dispatchEvent(new Event('visibilitychange'));
  }, sichtbar);

test('eine Trennlinie zeigt, wo Ungelesenes beginnt, und die Zahl steht an Navigation und Tab', async ({
  page,
  server,
}) => {
  const schluessel = await oeffneChat(page);
  await schreibe(page, 'Von mir');
  await page.goto('/profil');
  await server.schreibeAls('Jonte', schluessel, ['Eins', 'Zwei', 'Drei']);
  await server.meldeAlles();
  await expect(page).toHaveTitle('(3) Club der Poeten');
  await page.goto('/');
  await expect(chatLink(page)).toHaveAccessibleName('Chat, 3 ungelesen');

  await chatLink(page).click();
  await expect(linie(page)).toHaveText('3 neue Nachrichten');
  const zeilen = (await verlauf(page).innerText()).split('\n').filter((z) => z.trim());
  expect(zeilen.indexOf('3 neue Nachrichten')).toBeGreaterThan(zeilen.indexOf('Von mir'));
  expect(zeilen.indexOf('3 neue Nachrichten')).toBeLessThan(zeilen.indexOf('Eins'));
  // Alles ist zu sehen, also gelesen. Die Linie bleibt, solange der Chat offen ist.
  await expect(page).toHaveTitle('Club der Poeten');
  await expect(chatLink(page)).toHaveAccessibleName('Chat');
  await expect(linie(page)).toBeVisible();

  // Was man ankommen sieht, war nie ungelesen.
  await server.schreibeAls('Jonte', schluessel, ['Vier']);
  await server.meldeAlles();
  await expect(nachricht(page, 'Vier')).toBeVisible();
  await expect(linie(page)).toHaveText('3 neue Nachrichten');
  await allesGelesen(page);

  await page.reload();
  await expect(nachricht(page, 'Vier')).toBeVisible();
  await expect(linie(page)).toHaveCount(0);
});

test('bei viel Ungelesenem öffnet der Chat an der Trennlinie, und gelesen ist es erst am Ende', async ({
  page,
  server,
}) => {
  const schluessel = await oeffneChat(page);
  await server.schreibeAls('Jonte', schluessel, viele(20, 'Alt'));
  await page.reload();
  await expect(linie(page)).toHaveText('20 neue Nachrichten');
  await verlauf(page).evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
  await allesGelesen(page);
  await page.goto('/profil');
  // Mehr, als sonst auf einmal geladen wird.
  await server.schreibeAls('Ida', schluessel, viele(150, 'Neu'));
  await page.goto('/chat');
  await expect(linie(page)).toHaveText('150 neue Nachrichten');
  await expect(linie(page)).toBeInViewport();
  await expect(nachricht(page, 'Neu 1')).toBeInViewport();
  await expect(page).toHaveTitle('(150) Club der Poeten');
  // Darüber geht es ohne Lücke weiter.
  await expect(nachricht(page, 'Alt 20')).toBeAttached();

  await verlauf(page).evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
  await expect(nachricht(page, 'Neu 150')).toBeInViewport();
  await expect(page).toHaveTitle('Club der Poeten');
});

test('wer ungelesen weggeht und zurückkommt, ist wieder an der Trennlinie', async ({
  page,
  server,
}) => {
  const schluessel = await oeffneChat(page);
  await startLink(page).click();
  await server.schreibeAls('Jonte', schluessel, viele(300));
  await server.meldeAlles();
  await expect(page).toHaveTitle('(300) Club der Poeten');
  for (let i = 0; i < 2; i++) {
    await chatLink(page).click();
    await expect(linie(page)).toHaveText('300 neue Nachrichten');
    await expect(nachricht(page, 'Nachricht 1')).toBeInViewport();
    await expect(page).toHaveTitle('(300) Club der Poeten');
    await startLink(page).click();
    await expect(verlauf(page)).toHaveCount(0);
  }
  expect((await (await page.request.get('/api/gelesen')).json()).anzahl).toBe(300);
});

test('wird der Verlauf gleich nach dem Scrollen niedriger, bleibt man trotzdem am Ende', async ({
  page,
  server,
}) => {
  const schluessel = await oeffneChat(page);
  await server.schreibeAls('Jonte', schluessel, viele(40));
  await page.reload();
  await verlauf(page).evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
  await allesGelesen(page);
  // Das Scroll-Ereignis kommt erst, wenn der Hinweis schon da ist.
  await verlauf(page).evaluate((el) => {
    el.scrollTop -= 1;
    const hinweis = document.createElement('div');
    hinweis.style.cssText = 'height: 150px; flex-shrink: 0';
    el.before(hinweis);
  });
  await expect(nachricht(page, 'Nachricht 40')).toBeInViewport({ ratio: 1 });
  await server.schreibeAls('Jonte', schluessel, ['Ganz neu']);
  await server.meldeAlles();
  await expect(nachricht(page, 'Ganz neu')).toBeInViewport({ ratio: 1 });
});

for (const was of ['zeichnet sich der Chat neu', 'wird der Verlauf niedriger'])
  test(`${was}, während man ans Ende scrollt, kommt man trotzdem an`, async ({ page, server }) => {
    const schluessel = await oeffneChat(page);
    await page.route('**/api/nachrichten', (r) =>
      r.request().method() === 'POST' ? r.abort() : r.fallback(),
    );
    await schreibe(page, 'Liegt noch hier');
    await expect(verlauf(page).getByText('Nicht gesendet')).toBeVisible();
    await server.schreibeAls('Jonte', schluessel, viele(150));
    await page.reload();
    await expect(linie(page)).toBeInViewport();
    await expect(verlauf(page).getByText('Nicht gesendet')).toBeAttached();
    await page.waitForTimeout(500);
    // Beides geschieht, bevor das Scroll-Ereignis kommt.
    await verlauf(page).evaluate((el, neu) => {
      el.scrollTop = el.scrollHeight;
      if (neu) {
        const knoepfe = [...el.querySelectorAll('button')];
        knoepfe.find((k) => k.textContent === 'Verwerfen')!.click();
      } else {
        const hinweis = document.createElement('div');
        hinweis.style.cssText = 'height: 150px; flex-shrink: 0';
        el.before(hinweis);
      }
    }, was.includes('neu'));
    const bisEnde = () =>
      verlauf(page).evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
    await expect.poll(bisEnde).toBeLessThanOrEqual(1);
    await allesGelesen(page);
  });

test('was in einem anderen Tab ankommt, ist ungelesen, bis man zurückkommt', async ({
  page,
  server,
}) => {
  const schluessel = await oeffneChat(page);
  await zeige(page, false);
  await server.schreibeAls('Jonte', schluessel, ['Bist du da?']);
  await server.meldeAlles();
  await expect(page).toHaveTitle('(1) Club der Poeten');
  await expect(linie(page)).toHaveText('1 neue Nachricht');
  await zeige(page, true);
  await expect(page).toHaveTitle('Club der Poeten');
  await expect(linie(page)).toBeVisible();
});

test('was man gelesen hat, bleibt gelesen, auch wenn man die App sofort schließt', async ({
  page,
  context,
  server,
}) => {
  const schluessel = await oeffneChat(page);
  await startLink(page).click();
  await server.schreibeAls('Jonte', schluessel, ['Eins', 'Zwei']);
  await server.meldeAlles();
  await expect(page).toHaveTitle('(2) Club der Poeten');
  // Die Meldung an den Server ist beim Schließen noch unterwegs.
  let gibFrei = () => {};
  const frei = new Promise<void>((fertig) => (gibFrei = fertig));
  let gemeldet = false;
  await context.route('**/api/gelesen', async (r) => {
    if (r.request().method() !== 'PUT') return r.fallback();
    gemeldet = true;
    await frei;
    await r.continue();
  });
  await chatLink(page).click();
  await expect.poll(() => gemeldet).toBe(true);
  await page.goto('about:blank');
  gibFrei();
  await expect
    .poll(async () => (await (await context.request.get('/api/gelesen')).json()).anzahl)
    .toBe(0);
});

test('Gelesenes gilt auch auf dem zweiten Gerät', async ({ page, browser, server }) => {
  const schluessel = await oeffneChat(page);
  await page.goto('/');
  const zweites = await (await browser.newContext(GAST)).newPage();
  await zweites.goto('/');
  await zweites.getByRole('textbox', { name: 'E-Mail-Adresse' }).fill('merle@example.org');
  await zweites.getByRole('button', { name: 'Code schicken' }).click();
  await expect(zweites.getByRole('heading', { name: 'Gib den Code ein' })).toBeVisible();
  await zweites
    .getByRole('textbox', { name: 'Code' })
    .fill(await server.codeAn('merle@example.org'));
  await zweites.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await expect(chatLink(zweites)).toBeVisible();

  await server.schreibeAls('Jonte', schluessel, ['Eins', 'Zwei']);
  await server.meldeAlles();
  for (const p of [page, zweites]) await expect(p).toHaveTitle('(2) Club der Poeten');
  await chatLink(page).click();
  await expect(nachricht(page, 'Zwei')).toBeVisible();
  // Ohne Neuladen.
  await expect(zweites).toHaveTitle('Club der Poeten');
  await expect(chatLink(zweites)).toHaveAccessibleName('Chat');
  await zweites.context().close();
});

test('mit mehreren tausend Nachrichten öffnet der Chat schnell und blättert ohne Sprung zurück', async ({
  page,
  server,
}) => {
  const schluessel = await oeffneChat(page);
  await schreibe(page, 'Von mir');
  await expect(nachricht(page, 'Von mir')).toBeVisible();
  await expect.poll(() => ungesendete(page)).toBe(0);
  // Am Handy ist die Navigation beim Schreiben weg.
  await page.getByRole('textbox', { name: 'Nachricht' }).blur();
  // Ohne Neuladen, die App kennt also noch den Verlauf von vorher.
  await startLink(page).click();
  await server.schreibeAls('Jonte', schluessel, viele(5000));
  await server.meldeAlles();
  await expect(page).toHaveTitle('(5000) Club der Poeten');

  const antworten: number[] = [];
  const zaehle = async (a: Response) => {
    if (a.url().includes('/api/nachrichten')) antworten.push((await a.json()).length);
  };
  page.on('response', zaehle);
  const beginn = Date.now();
  await chatLink(page).click();
  await expect(nachricht(page, 'Nachricht 5000')).toBeInViewport();
  const dauer = Date.now() - beginn;
  test.info().annotations.push({ type: 'Chat geöffnet', description: `${dauer} ms` });
  // Reichlich bemessen, weil andere Tests gleichzeitig laufen. Alle 5000 zu laden dauert länger.
  expect(dauer).toBeLessThan(2000);
  expect(antworten).toEqual([100]);
  // Sonst liest er am Ende des Tests noch eine Antwort, während die Seite schon schließt.
  page.off('response', zaehle);
  await expect(nachricht(page, 'Nachricht 4901')).toBeAttached();
  await expect(nachricht(page, 'Nachricht 4900')).toHaveCount(0);
  // Der Anfang des Ungelesenen ist noch nicht geladen, die Zahl steht trotzdem da.
  const weiterOben = verlauf(page).getByText('5000 neue Nachrichten, sie beginnen weiter oben');
  await expect(weiterOben).toBeAttached();

  // Die Antwort kommt erst, wenn man schon ganz oben ist. So sieht man jeden Sprung.
  let gibFrei = () => {};
  const frei = new Promise<void>((fertig) => (gibFrei = fertig));
  await page.route('**/api/nachrichten?vor=*', async (r) => {
    await frei;
    await r.continue();
  });
  const stelle = async (text: string) => (await nachricht(page, text).boundingBox())!.y;
  await verlauf(page).evaluate((el) => el.scrollTo({ top: 0 }));
  await expect(verlauf(page).getByText('Ältere Nachrichten werden geladen')).toBeVisible();
  const vorher = await stelle('Nachricht 4903');
  gibFrei();
  await expect(nachricht(page, 'Nachricht 4801')).toBeAttached();
  expect(Math.abs((await stelle('Nachricht 4903')) - vorher)).toBeLessThanOrEqual(1);

  // Kommt währenddessen etwas Neues, bleibt das Geladene da und die Ansicht stehen.
  await server.schreibeAls('Jonte', schluessel, ['Ganz neu']);
  await server.meldeAlles();
  await expect(nachricht(page, 'Ganz neu')).toBeAttached();
  expect(Math.abs((await stelle('Nachricht 4903')) - vorher)).toBeLessThanOrEqual(1);
  await expect(nachricht(page, 'Nachricht 4801')).toBeAttached();

  // Nach dem nächsten Öffnen ist wieder nur der neueste Teil da.
  await startLink(page).click();
  await chatLink(page).click();
  await expect(nachricht(page, 'Ganz neu')).toBeAttached();
  await expect(nachricht(page, 'Nachricht 4801')).toHaveCount(0);
});

test('man kommt bis zur allerersten Nachricht, auch wenn das Laden einmal scheitert', async ({
  page,
  server,
}) => {
  const schluessel = await oeffneChat(page);
  await server.schreibeAls('Jonte', schluessel, viele(250));
  await page.goto('/chat');
  await expect(linie(page)).toHaveText('250 neue Nachrichten');
  await verlauf(page).evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
  await allesGelesen(page);
  await page.reload();
  await expect(nachricht(page, 'Nachricht 250')).toBeInViewport();
  await page.route('**/api/nachrichten?vor=*', (r) => r.abort(), { times: 1 });
  const nachOben = () => verlauf(page).evaluate((el) => el.scrollTo({ top: 0 }));
  await nachOben();
  await page.getByRole('button', { name: 'Ältere Nachrichten laden' }).click();
  await expect(nachricht(page, 'Nachricht 51')).toBeAttached();
  await nachOben();
  await expect(nachricht(page, 'Nachricht 1')).toBeAttached();
  await nachOben();
  await expect(nachricht(page, 'Nachricht 1')).toBeInViewport();
  await expect(verlauf(page).getByText('Ältere Nachrichten')).toHaveCount(0);
  await expect(verlauf(page).locator('[data-nachricht]')).toHaveCount(250);
});

test('was nicht gesendet wurde, ist markiert, übersteht ein Neuladen und kommt nur einmal an', async ({
  page,
}) => {
  await oeffneChat(page);
  // Der Server speichert die Nachricht, aber davon kommt nichts mehr an.
  let gespeichert = 0;
  await page.routeWebSocket('**/api/ws', () => {});
  await page.reload();
  await expect(verlauf(page)).toBeVisible();
  await page.route('**/api/nachrichten', async (r) => {
    if (r.request().method() === 'POST') {
      gespeichert = (await r.fetch()).status();
      return r.abort();
    }
    await r.fulfill({ json: [] });
  });
  await schreibe(page, 'Kommt das an?');
  await expect(verlauf(page).getByText('Nicht gesendet')).toBeVisible();
  expect(gespeichert).toBe(201);
  await expect(nachricht(page, 'Kommt das an?')).toHaveCount(1);
  await expect(page.getByRole('textbox', { name: 'Nachricht' })).toHaveValue('');
  // Auf dem Gerät liegt sie nicht lesbar.
  const abgelegt = await page.evaluate(() => JSON.stringify(localStorage));
  expect(abgelegt).toContain('ungesendet/');
  expect(abgelegt).not.toContain('Kommt das');

  await page.reload();
  await expect(verlauf(page).getByText('Nicht gesendet')).toBeVisible();
  await expect(nachricht(page, 'Kommt das an?')).toHaveCount(1);

  await page.unroute('**/api/nachrichten');
  await page.getByRole('button', { name: 'Erneut senden' }).click();
  await expect(verlauf(page).getByText('Nicht gesendet')).toHaveCount(0);
  await expect(nachricht(page, 'Kommt das an?')).toHaveCount(1);
  await page.reload();
  await expect(nachricht(page, 'Kommt das an?')).toHaveCount(1);
  await expect(verlauf(page).getByText('Nicht gesendet')).toHaveCount(0);
});

for (const weg of ['Neustart', 'Seitenwechsel'] as const)
  test(`Ungesendetes springt nach einem ${weg} nicht ans Ende und macht nichts gelesen`, async ({
    page,
    server,
  }) => {
    const schluessel = await oeffneChat(page);
    await page.route('**/api/nachrichten', (r) =>
      r.request().method() === 'POST' ? r.abort() : r.fallback(),
    );
    await schreibe(page, 'Liegt noch hier');
    await expect(verlauf(page).getByText('Nicht gesendet')).toBeVisible();
    await page.getByRole('textbox', { name: 'Nachricht' }).blur();
    if (weg === 'Neustart') {
      await page.goto('about:blank');
      // Der Chat steht schon an der Trennlinie, wenn die Nachricht vom Gerät dazukommt.
      await page.addInitScript(() => {
        const echt = crypto.subtle.decrypt.bind(crypto.subtle);
        crypto.subtle.decrypt = async (verfahren, ...rest) => {
          const stelle = new TextDecoder().decode((verfahren as AesGcmParams).additionalData);
          const liegt = Object.keys(localStorage).some(
            (name) => name.startsWith('ungesendet/') && stelle.includes(name.split('/')[2]!),
          );
          if (liegt) await new Promise((fertig) => setTimeout(fertig, 1500));
          return echt(verfahren, ...rest);
        };
      });
    } else await startLink(page).click();
    await server.schreibeAls('Jonte', schluessel, viele(150));
    if (weg === 'Neustart') await page.goto('/chat');
    else {
      await server.meldeAlles();
      await expect(page).toHaveTitle('(150) Club der Poeten');
      await chatLink(page).click();
    }
    await expect(linie(page)).toHaveText('150 neue Nachrichten');
    await expect(nachricht(page, 'Liegt noch hier')).toBeAttached();
    await page.waitForTimeout(500);
    await expect(nachricht(page, 'Nachricht 1')).toBeInViewport();
    await expect(page).toHaveTitle('(150) Club der Poeten');
    expect((await (await page.request.get('/api/gelesen')).json()).anzahl).toBe(150);

    // Wer jetzt wirklich schreibt, landet am Ende.
    await schreibe(page, 'Gerade geschrieben');
    await expect(nachricht(page, 'Gerade geschrieben')).toBeInViewport();
  });

test('eine nicht gesendete Antwort weiß auch nach dem Neuladen, worauf sie antwortet', async ({
  page,
}) => {
  await oeffneChat(page);
  await schreibe(page, 'Wer kommt mit?');
  await expect.poll(() => ungesendete(page)).toBe(0);
  await nachricht(page, 'Wer kommt mit?').click();
  await page.getByRole('button', { name: 'Antworten' }).click();
  await page.route('**/api/nachrichten', (r) =>
    r.request().method() === 'POST' ? r.abort() : r.fallback(),
  );
  await schreibe(page, 'Ich!');
  const zitat = verlauf(page).getByRole('button', { name: 'Antwort auf Merle: Wer kommt mit?' });
  await expect(verlauf(page).getByText('Nicht gesendet')).toBeVisible();
  await expect(zitat).toBeVisible();
  await page.reload();
  await expect(verlauf(page).getByText('Nicht gesendet')).toBeVisible();
  await expect(zitat).toBeVisible();

  await page.unroute('**/api/nachrichten');
  await page.getByRole('button', { name: 'Erneut senden' }).click();
  await expect.poll(() => ungesendete(page)).toBe(0);
  await page.reload();
  await expect(nachricht(page, 'Ich!')).toBeVisible();
  await expect(zitat).toBeVisible();
});

test('fehlte nur die Antwort, verschwindet die Markierung von selbst', async ({ page }) => {
  await oeffneChat(page);
  await page.route('**/api/nachrichten', async (r) => {
    if (r.request().method() !== 'POST') return r.fallback();
    await r.fetch();
    await r.abort();
  });
  await schreibe(page, 'Doch angekommen');
  await expect.poll(() => ungesendete(page)).toBe(0);
  await expect(verlauf(page).getByText('Nicht gesendet')).toHaveCount(0);
  await expect(nachricht(page, 'Doch angekommen')).toHaveCount(1);
});

test('ohne Netz sagt die App, dass man offline ist, und holt danach Verpasstes nach', async ({
  page,
  context,
  server,
}) => {
  const schluessel = await oeffneChat(page);
  const hinweis = page.getByRole('status').filter({ hasText: 'Du bist offline' });
  await expect(hinweis).toHaveCount(0);
  await context.setOffline(true);
  await expect(hinweis).toBeVisible();

  await schreibe(page, 'Aus dem Tunnel');
  await schreibe(page, 'Doch nicht');
  await expect(verlauf(page).getByText('Nicht gesendet')).toHaveCount(2);
  await page.getByRole('button', { name: 'Verwerfen' }).last().click();
  await expect(nachricht(page, 'Doch nicht')).toHaveCount(0);
  await server.schreibeAls('Jonte', schluessel, ['Wo steckst du?', 'Hallo?']);
  // Auch auf anderen Seiten.
  await chatLink(page).click();
  await expect(hinweis).toBeVisible();

  await context.setOffline(false);
  await expect(hinweis).toHaveCount(0);
  await expect(nachricht(page, 'Hallo?')).toBeVisible();
  await expect(linie(page)).toHaveText('2 neue Nachrichten');
  await page.getByRole('button', { name: 'Erneut senden' }).click();
  await expect(verlauf(page).getByText('Nicht gesendet')).toHaveCount(0);
  await expect(nachricht(page, 'Aus dem Tunnel')).toHaveCount(1);
});

test('was ohne Verbindung ankommt, gilt nicht als gesehen, auch wenn man selbst etwas sendet', async ({
  page,
  server,
}) => {
  const schluessel = await oeffneChat(page);
  // Anfragen gehen durch, nur die Verbindung für Neues kommt nicht zustande.
  await page.routeWebSocket('**/api/ws', (ws) => ws.close());
  await page.reload();
  await expect(
    page.getByRole('status').filter({ hasText: 'Der Server ist nicht erreichbar' }),
  ).toBeVisible();
  await server.schreibeAls('Jonte', schluessel, ['Eins', 'Zwei']);
  await schreibe(page, 'Von mir');
  // Auch das allererste im Chat geht dabei nicht verloren.
  await expect(nachricht(page, 'Eins')).toBeVisible();
  await expect(nachricht(page, 'Von mir')).toHaveCount(1);
  await expect(linie(page)).toHaveText('2 neue Nachrichten');
});

test('scheitert das Nachholen, gilt das Verpasste beim nächsten Mal trotzdem als neu', async ({
  page,
  server,
}) => {
  test.setTimeout(90_000);
  const schluessel = await oeffneChat(page);
  await schreibe(page, 'Von mir');
  await expect.poll(() => ungesendete(page)).toBe(0);
  await server.stoppe();
  let gescheitert = 0;
  await page.route('**/api/nachrichten*', async (r) => {
    gescheitert++;
    await r.fulfill({ status: 503, json: {} });
  });
  await server.starte();
  await server.schreibeAls('Jonte', schluessel, ['Eins', 'Zwei']);
  // Der erste Versuch und drei Wiederholungen.
  await expect.poll(() => gescheitert, { timeout: 40_000 }).toBeGreaterThanOrEqual(4);
  await page.waitForTimeout(500);
  await page.unroute('**/api/nachrichten*');
  await server.meldeAlles();
  await expect(nachricht(page, 'Zwei')).toBeVisible();
  await expect(linie(page)).toHaveText('2 neue Nachrichten');
});
