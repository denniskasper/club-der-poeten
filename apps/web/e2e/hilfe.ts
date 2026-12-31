import { neueTestdatenbank } from '@cdp/werkzeug/datenbank';
import { APP, freierPort, starteServerprozess, weiterleitung } from '@cdp/werkzeug/server';
import { test as basis, expect } from '@playwright/test';
import { preview } from 'vite';

interface Server {
  /** Bricht alle Verbindungen ab. Die App bleibt offen. */
  stoppe: () => Promise<void>;
  starte: () => Promise<void>;
  /** ISO 8601 mit Zeitzone. `null` stellt die echte Zeit wieder ein. */
  stelleUhr: (zeit: string | null) => Promise<void>;
}

/** Jeder Test bekommt seinen eigenen Server mit leerer Datenbank. `page` öffnet die App davor. */
export const test = basis.extend<{ server: Server; stapel: { server: Server; adresse: string } }>({
  stapel: async ({}, benutze) => {
    const datenbank = await neueTestdatenbank(process.env.DATABASE_URL!);
    const port = await freierPort();
    const direkt = `http://127.0.0.1:${port}/api`;
    let prozess: ReturnType<typeof starteServerprozess> | undefined;
    const server: Server = {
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
    };
    const app = await preview({
      root: APP,
      logLevel: 'error',
      preview: { host: '127.0.0.1', port: await freierPort(), proxy: weiterleitung(port) },
    });
    try {
      await server.starte();
      await benutze({ server, adresse: app.resolvedUrls!.local[0]! });
    } finally {
      await server.stoppe();
      await app.close();
      await datenbank.loesche();
    }
  },
  server: ({ stapel }, benutze) => benutze(stapel.server),
  baseURL: ({ stapel }, benutze) => benutze(stapel.adresse),
});

export { expect };
