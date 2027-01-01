import type { Browser, Page } from '@playwright/test';
import { expect, GAST } from './hilfe';

/**
 * Lässt Leute ohne Umweg über die Oberfläche beitreten. Ihr Gerät kann den Chat schon lesen, denn
 * es übernimmt den Speicher von `page`, wo die App schon offen sein muss.
 */
export async function neuesMitglied(
  page: Page,
  browser: Browser,
  server: { codeAn: (email: string) => Promise<string> },
  name: string,
): Promise<Page> {
  const adresse = new URL(page.url()).origin;
  const email = `${name.toLowerCase()}@example.org`;
  // Erst wenn der Server ihn kennt, liegt der Schlüssel sicher im Speicher.
  await expect
    .poll(async () => (await page.request.get(`${adresse}/api/schluessel`)).json())
    .toBeTruthy();
  const zustand = await page.context().storageState({ indexedDB: true });
  // Das Paar, mit dem es künftige Schlüssel bekommt, lässt sich nicht kopieren. Das neue Gerät
  // erzeugt sein eigenes.
  const origins = zustand.origins.map((o) => {
    // In den Typen von Playwright fehlt `indexedDB`.
    const { indexedDB = [] } = o as { indexedDB?: { name: string }[] };
    return { ...o, indexedDB: indexedDB.filter((db) => db.name !== 'club-der-poeten-geraet') };
  });
  const kontext = await browser.newContext({ ...GAST, storageState: { cookies: [], origins } });
  const { token } = await (await page.request.post(`${adresse}/api/einladungen`)).json();
  const anfrage = await kontext.request.post(`${adresse}/api/beitritt`, {
    data: { token, name, email },
  });
  const { versuch } = await anfrage.json();
  const code = (await server.codeAn(email)).replace(' ', '');
  const sitzung = await kontext.request.post(`${adresse}/api/sitzung`, { data: { versuch, code } });
  expect(sitzung.ok()).toBe(true);
  return kontext.newPage();
}
