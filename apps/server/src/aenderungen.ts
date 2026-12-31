import type { Server } from 'node:http';
import { PULS_MS, type Bereich, type Meldung } from '@cdp/regeln/schnittstelle';
import { WebSocket, WebSocketServer } from 'ws';

/** Sagt allen offenen Apps, dass sich etwas geändert hat. */
export function neueAenderungen(http: Server) {
  const wss = new WebSocketServer({ server: http, path: '/api/ws', maxPayload: 1024 });
  // `ws` reicht Fehler des HTTP-Servers weiter. Um die kümmert sich schon `starteServer`.
  wss.on('error', () => {});
  wss.on('connection', (ws) => ws.on('error', () => ws.terminate()));

  const sende = (meldung: Meldung) => {
    const text = JSON.stringify(meldung);
    for (const ws of wss.clients) if (ws.readyState === WebSocket.OPEN) ws.send(text);
  };
  const puls = setInterval(() => sende({ art: 'puls' }), PULS_MS);

  return {
    /** Erst aufrufen, wenn die Änderung gespeichert ist. Ohne Bereich lädt die App alles neu. */
    melde: (bereich?: Bereich) => sende({ art: 'aenderung', bereich }),
    schliesse() {
      clearInterval(puls);
      for (const ws of wss.clients) ws.terminate();
      wss.close();
    },
  };
}

export type Aenderungen = ReturnType<typeof neueAenderungen>;
