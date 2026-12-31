import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import express, { type ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';
import { neueAenderungen } from './aenderungen.ts';
import { testuhr } from './bereiche/testuhr.ts';
import { zustand } from './bereiche/zustand.ts';
import { oeffneDatenbank } from './db/datenbank.ts';
import type { Dienste } from './dienste.ts';
import type { Einstellungen } from './einstellungen.ts';
import { neueUhr } from './uhr.ts';

/** Übersetzt, was ein Bereich wirft. Eingaben prüft er einfach mit `Schema.parse`. */
const beiFehler: ErrorRequestHandler = (fehler, _req, res, next) => {
  if (res.headersSent) return next(fehler);
  if (fehler instanceof ZodError) {
    const felder = fehler.issues.map((i) => i.path.join('.'));
    return void res.status(400).json({ fehler: 'Eingabe ungültig', felder });
  }
  // Kein lesbares JSON oder zu groß, das meldet Express selbst.
  if (fehler.status >= 400 && fehler.status < 500)
    return void res.status(fehler.status).json({ fehler: 'Eingabe ungültig' });
  // Die Meldung von Drizzle enthält alle Werte der Abfrage, die Ursache darunter nicht.
  console.error((fehler.cause ?? fehler).stack);
  res.status(500).json({ fehler: 'Da ist etwas schiefgegangen' });
};

export async function starteServer(einstellungen: Einstellungen) {
  const { db, schliesse } = await oeffneDatenbank(einstellungen.DATABASE_URL);
  const app = express().disable('x-powered-by');
  const http = createServer(app);
  const aenderungen = neueAenderungen(http);
  const dienste: Dienste = { db, uhr: neueUhr(), aenderungen };

  const api = express.Router();
  api.use(express.json());
  api.use(zustand(dienste));
  if (einstellungen.TESTUHR === 'an') api.use(testuhr(dienste));
  api.use((_req, res) => void res.status(404).json({ fehler: 'Nicht gefunden' }));
  app.use('/api', api);
  app.use(beiFehler);

  const stoppe = async () => {
    aenderungen.schliesse();
    if (http.listening) {
      const zu = once(http, 'close');
      http.close();
      http.closeAllConnections();
      await zu;
    }
    await schliesse();
  };
  try {
    http.listen(einstellungen.PORT, einstellungen.HOST);
    await once(http, 'listening');
  } catch (fehler) {
    await stoppe();
    throw fehler;
  }
  return { port: (http.address() as AddressInfo).port, stoppe };
}
