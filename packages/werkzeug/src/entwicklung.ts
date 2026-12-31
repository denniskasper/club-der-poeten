import { createServer } from 'vite';
import { kennung, sorgeFuerDatenbank } from './datenbank.ts';
import { APP, freierPort, starteServerprozess, weiterleitung } from './server.ts';

/**
 * Startet Server und App. Der Ordner bestimmt die Datenbank und den bevorzugten Port, damit jede
 * Arbeitskopie ihre Daten und möglichst auch ihre Adresse behält.
 */
export async function starteEntwicklung({ zugang, ordner }: { zugang: string; ordner: string }) {
  const datenbank = await sorgeFuerDatenbank(zugang, `cdp_dev_${kennung(ordner)}`);
  const port = await freierPort();
  const app = await createServer({
    root: APP,
    // Ist der Port belegt, nimmt Vite den nächsten freien.
    server: {
      host: '127.0.0.1',
      port: 5200 + (parseInt(kennung(ordner), 16) % 800),
      proxy: weiterleitung(port),
    },
  });
  await app.listen();
  const server = starteServerprozess(
    { DATABASE_URL: datenbank, HOST: '127.0.0.1', PORT: String(port), NODE_ENV: 'development' },
    '--watch',
    '--watch-preserve-output',
  );
  return {
    adresse: app.resolvedUrls!.local[0]!,
    datenbank,
    async stoppe() {
      await Promise.all([app.close(), server.stoppe()]);
    },
  };
}
