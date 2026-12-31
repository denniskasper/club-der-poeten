import { on, once } from 'node:events';
import { neueTestdatenbank } from '@cdp/werkzeug/datenbank';
import type {} from '@cdp/werkzeug/vitest';
import { inject, onTestFinished } from 'vitest';
import WebSocket from 'ws';
import { liesEinstellungen } from '../src/einstellungen.ts';
import { starteServer } from '../src/server.ts';

/** Ein echter Server mit eigener, leerer Datenbank. Nach dem Test ist beides wieder weg. */
export async function testserver(umgebung: Record<string, string> = {}) {
  const datenbank = await neueTestdatenbank(inject('postgres'));
  onTestFinished(datenbank.loesche);
  const server = await starteServer(
    liesEinstellungen({ DATABASE_URL: datenbank.url, PORT: '0', TESTUHR: 'an', ...umgebung }),
  );
  onTestFinished(server.stoppe);
  const adresse = `http://127.0.0.1:${server.port}`;
  return {
    datenbank,
    port: server.port,
    hole: (pfad: string) => fetch(adresse + pfad),
    sende: (methode: string, pfad: string, inhalt: unknown) =>
      fetch(adresse + pfad, {
        method: methode,
        headers: { 'content-type': 'application/json' },
        body: typeof inhalt === 'string' ? inhalt : JSON.stringify(inhalt),
      }),
    /** Öffnet eine WebSocket-Verbindung. Jeder Aufruf der Antwort wartet auf die nächste Nachricht. */
    async hoereZu() {
      const ws = new WebSocket(`${adresse.replace('http', 'ws')}/api/ws`);
      onTestFinished(() => ws.terminate());
      const nachrichten = on(ws, 'message');
      await once(ws, 'open');
      return async (): Promise<unknown> => {
        const { value } = await nachrichten.next();
        return JSON.parse(String(value?.[0]));
      };
    },
  };
}
