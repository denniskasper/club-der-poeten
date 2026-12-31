import type { IncomingMessage, Server } from 'node:http';
import { PULS_MS, type Bereich, type Meldung } from '@cdp/regeln/schnittstelle';
import { WebSocket, WebSocketServer } from 'ws';
import type { Sitzung } from './zugang/sitzung.ts';

/** Sagt allen offenen Apps, dass sich etwas geändert hat. Ohne Sitzung kommt keine Verbindung zustande. */
export function neueAenderungen(
  http: Server,
  sitzungVon: (anfrage: IncomingMessage) => Promise<Sitzung | undefined>,
) {
  const sitzungen = new WeakMap<IncomingMessage, string>();
  const verbindungen = new Map<WebSocket, string>();
  /** Meldet sich ein Gerät ab, während es sich verbindet, gilt die Prüfung davor nicht mehr. */
  const beendet = new Set<string>();
  const wss = new WebSocketServer({
    server: http,
    path: '/api/ws',
    maxPayload: 1024,
    verifyClient: ({ req }, fertig) =>
      void sitzungVon(req).then(
        (sitzung) => {
          if (!sitzung || beendet.has(sitzung.id)) return fertig(false, 401);
          sitzungen.set(req, sitzung.id);
          fertig(true);
        },
        () => fertig(false, 503),
      ),
  });
  // `ws` reicht Fehler des HTTP-Servers weiter. Um die kümmert sich schon `starteServer`.
  wss.on('error', () => {});
  wss.on('connection', (ws, req) => {
    ws.on('error', () => ws.terminate());
    verbindungen.set(ws, sitzungen.get(req)!);
    ws.on('close', () => verbindungen.delete(ws));
  });

  const sende = (meldung: Meldung) => {
    const text = JSON.stringify(meldung);
    for (const ws of wss.clients) if (ws.readyState === WebSocket.OPEN) ws.send(text);
  };
  const puls = setInterval(() => sende({ art: 'puls' }), PULS_MS);

  return {
    /** Erst aufrufen, wenn die Änderung gespeichert ist. Ohne Bereich lädt die App alles neu. */
    melde: (bereich?: Bereich) => sende({ art: 'aenderung', bereich }),
    /** Nach dem Ende einer Sitzung erfährt ihr Gerät nichts mehr. */
    trenne(sitzung: string) {
      beendet.add(sitzung);
      for (const [ws, id] of verbindungen) if (id === sitzung) ws.terminate();
    },
    schliesse() {
      clearInterval(puls);
      for (const ws of wss.clients) ws.terminate();
      wss.close();
    },
  };
}

export type Aenderungen = ReturnType<typeof neueAenderungen>;
