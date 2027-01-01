import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { stelleImChat, type Pushnachricht } from '@cdp/regeln/schnittstelle';
import { verschluessle, type Gruppenschluessel } from '@cdp/regeln/verschluesselung';
import { neueTestdatenbank, verwalte } from '@cdp/werkzeug/datenbank';
import {
  APP,
  freierPort,
  richteEin,
  starteServerprozess,
  weiterleitung,
} from '@cdp/werkzeug/server';
import { test as basis, expect, type BrowserContextOptions } from '@playwright/test';
import { preview } from 'vite';

interface Server {
  /** Bricht alle Verbindungen ab. Die App bleibt offen. */
  stoppe: () => Promise<void>;
  starte: () => Promise<void>;
  /** ISO 8601 mit Zeitzone. `null` stellt die echte Zeit wieder ein. */
  stelleUhr: (zeit: string | null) => Promise<void>;
  /** Der Code, der zuletzt an diese Adresse gegangen wäre. */
  codeAn: (email: string) => Promise<string>;
  /** Was als Push-Nachricht an diese Adresse gegangen wäre. */
  pushAn: (endpunkt: string) => Promise<Pushnachricht[]>;
  /**
   * Legt Nachrichten eines anderen Mitglieds direkt in die Datenbank, auch tausende auf einmal. Die
   * App erfährt davon erst, wenn sie neu lädt, sich neu verbindet oder nach `meldeAlles`.
   */
  schreibeAls: (name: string, schluessel: Gruppenschluessel, texte: string[]) => Promise<void>;
  /** Alle offenen Apps laden neu, was sie zeigen. */
  meldeAlles: () => Promise<void>;
  /** Ab jetzt liefert die Adresse eine neue Version der App. Sie steht in `data-version`. */
  veroeffentliche: (version: string) => void;
}

const MERLE = 'merle@example.org';

/** Mitglieder, die in `schreibeAls` nur schreiben und selbst kein Gerät haben. */
const ANDERE: Record<string, string> = { Jonte: randomUUID(), Ida: randomUUID() };

/** Für `test.use`: Der Browser ist nicht angemeldet. */
export const GAST = { storageState: { cookies: [], origins: [] } };

/**
 * Jeder Test bekommt seinen eigenen Server. Dort gibt es nur Merle, und `page` ist als Merle
 * angemeldet. Mit `test.use(GAST)` oder `browser.newContext(GAST)` ist es niemand.
 */
export const test = basis.extend<{ server: Server; stapel: { server: Server; adresse: string } }>({
  stapel: [
    async ({}, benutze) => {
      const datenbank = await neueTestdatenbank(process.env.DATABASE_URL!);
      const dateien = await mkdtemp(join(tmpdir(), 'cdp-e2e-'));
      const port = await freierPort();
      const direkt = `http://127.0.0.1:${port}/api`;
      let prozess: ReturnType<typeof starteServerprozess> | undefined;
      let version = '';
      const server: Server = {
        veroeffentliche(neu) {
          version = neu;
        },
        async stoppe() {
          await prozess?.stoppe();
          prozess = undefined;
        },
        async starte() {
          prozess = starteServerprozess({
            DATABASE_URL: datenbank.url,
            HOST: '127.0.0.1',
            PORT: String(port),
            TESTUHR: 'an',
            TESTPOST: 'an',
            DATEIEN: dateien,
            // Der Build der App setzt hier sonst `production`.
            NODE_ENV: 'test',
          });
          const beendet = prozess.ende.then(() => {
            throw new Error('Der Server ist beim Start abgebrochen, siehe Ausgabe oben.');
          });
          const bereit = expect
            .poll(
              () =>
                fetch(`${direkt}/zustand`).then(
                  (a) => a.status,
                  () => 0,
                ),
              { message: 'Der Server startet', timeout: 20_000 },
            )
            .toBe(200);
          await Promise.race([bereit, beendet]);
          // Danach beendet ihn nur noch der Test selbst.
          beendet.catch(() => {});
        },
        async stelleUhr(zeit) {
          const antwort = await fetch(`${direkt}/test/uhr`, {
            method: 'PUT',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ zeit }),
          });
          expect(antwort.status).toBe(204);
        },
        meldeAlles: () => server.stelleUhr(null),
        async schreibeAls(name, schluessel, texte) {
          const von = ANDERE[name]!;
          await verwalte(
            datenbank.url,
            `INSERT INTO mitglieder (id, name, email, dabei_seit) VALUES ($1, $2, $3, now())
             ON CONFLICT DO NOTHING`,
            [von, name, `${name.toLowerCase()}@example.org`],
          );
          const ids = texte.map(() => randomUUID());
          const inhalte = await Promise.all(
            texte.map((text, i) => verschluessle(schluessel, stelleImChat(ids[i]!, von), { text })),
          );
          await verwalte(
            datenbank.url,
            `INSERT INTO nachrichten (id, von, zeit, version, daten)
             SELECT id, $1, now(), $2, daten
             FROM unnest($3::uuid[], $4::text[]) WITH ORDINALITY AS t(id, daten, nr) ORDER BY nr`,
            [von, schluessel.version, ids, inhalte.map((i) => i.daten)],
          );
        },
        async pushAn(endpunkt) {
          const pfad = `/test/push?an=${encodeURIComponent(endpunkt)}`;
          return (await (await fetch(direkt + pfad)).json()) as Pushnachricht[];
        },
        async codeAn(email) {
          const antwort = await fetch(`${direkt}/test/post?an=${encodeURIComponent(email)}`);
          const briefe = (await antwort.json()) as { text: string }[];
          return briefe.at(-1)!.text.match(/\d{4} \d{4}/)![0];
        },
      };
      const datei = (name: string) => readFile(join(APP, 'dist', name), 'utf8');
      const app = await preview({
        root: APP,
        logLevel: 'error',
        plugins: [
          {
            name: 'neue-version',
            configurePreviewServer: ({ middlewares }) =>
              void middlewares.use(async (anfrage, antwort, weiter) => {
                if (version && anfrage.url === '/sw.js') {
                  antwort.setHeader('content-type', 'text/javascript');
                  antwort.end((await datei('sw.js')).replace(/app-\w+/g, `app-${version}`));
                } else if (version && anfrage.url === '/') {
                  antwort.setHeader('content-type', 'text/html');
                  antwort.end(
                    (await datei('index.html')).replace('<html', `<html data-version="${version}"`),
                  );
                } else weiter();
              }),
          },
        ],
        preview: { host: '127.0.0.1', port: await freierPort(), proxy: weiterleitung(port) },
      });
      try {
        await server.starte();
        expect(await richteEin(datenbank.url, '--name', 'Merle', '--email', MERLE)).toBe(0);
        await benutze({ server, adresse: app.resolvedUrls!.local[0]! });
      } finally {
        await server.stoppe();
        await app.close();
        await datenbank.loesche();
        await rm(dateien, { recursive: true });
      }
    },
    // Der Aufbau startet zwei Prozesse und dauert auf einem vollen Rechner länger als mancher Test.
    // Mit eigener Frist bleibt dem Test seine ganze Zeit.
    { timeout: 60_000 },
  ],
  storageState: async ({ stapel: { server, adresse } }, benutze) => {
    const sende = (pfad: string, inhalt: unknown) =>
      fetch(`${adresse}api${pfad}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(inhalt),
      });
    const { versuch } = (await (await sende('/anmeldung', { email: MERLE })).json()) as {
      versuch: string;
    };
    const antwort = await sende('/sitzung', { versuch, code: await server.codeAn(MERLE) });
    const [name, value] = antwort.headers.get('set-cookie')!.split(';')[0]!.split('=');
    const cookie = { name: name!, value: value!, domain: '127.0.0.1', path: '/', expires: -1 };
    await benutze({
      cookies: [{ ...cookie, httpOnly: true, secure: false, sameSite: 'Lax' }],
      origins: [],
    } satisfies BrowserContextOptions['storageState']);
  },
  server: ({ stapel }, benutze) => benutze(stapel.server),
  baseURL: ({ stapel }, benutze) => benutze(stapel.adresse),
});

export { expect };
