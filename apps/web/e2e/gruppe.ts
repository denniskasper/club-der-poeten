import { isDeepStrictEqual } from 'node:util';
import type { Browser, BrowserContext, Page } from '@playwright/test';
import { expect, GAST } from './hilfe';

// Was mit `indexedDB: true` dazukommt, fehlt in den Typen von Playwright.
type Speicher = (Awaited<ReturnType<BrowserContext['storageState']>>['origins'][number] & {
  indexedDB?: { name: string }[];
})[];

/** In welcher Reihenfolge der Browser seine Datenbanken nennt, ist egal. */
const geordnet = (origins: Speicher) =>
  origins.map((o) => ({
    ...o,
    indexedDB: o.indexedDB?.toSorted((a, b) => a.name.localeCompare(b.name)),
  }));

/**
 * Playwright wartet beim Füllen der IndexedDB nicht, bis sie gespeichert hat. Ab und zu bleibt sie
 * leer, und das Gerät hätte keinen Schlüssel. Dann beginnt ein neuer Kontext.
 */
async function mitSpeicher(browser: Browser, origins: Speicher): Promise<BrowserContext> {
  for (let versuch = 1; ; versuch++) {
    const kontext = await browser.newContext({ ...GAST, storageState: { cookies: [], origins } });
    const da = await kontext.storageState({ indexedDB: true });
    if (isDeepStrictEqual(geordnet(da.origins), geordnet(origins))) return kontext;
    await kontext.close();
    if (versuch === 5) throw new Error('Der Speicher kam im neuen Kontext nicht an');
  }
}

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
  const origins = (zustand.origins as Speicher).map((o) => ({
    ...o,
    indexedDB: o.indexedDB?.filter((db) => db.name !== 'club-der-poeten-geraet'),
  }));
  const kontext = await mitSpeicher(browser, origins);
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
