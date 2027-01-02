import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import express, { type ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';
import { neueAenderungen } from './aenderungen.ts';
import { anmeldung } from './bereiche/anmeldung.ts';
import { chat } from './bereiche/chat.ts';
import { dateien } from './bereiche/dateien.ts';
import { einladungen } from './bereiche/einladungen.ts';
import { geraete } from './bereiche/geraete.ts';
import { geraetecode } from './bereiche/geraetecode.ts';
import { geld } from './bereiche/geld.ts';
import { kommentare } from './bereiche/kommentare.ts';
import { mitglieder } from './bereiche/mitglieder.ts';
import { push } from './bereiche/push.ts';
import { schluessel } from './bereiche/schluessel.ts';
import { termine } from './bereiche/termine.ts';
import { testpost } from './bereiche/testpost.ts';
import { testuhr } from './bereiche/testuhr.ts';
import { wiederherstellung } from './bereiche/wiederherstellung.ts';
import { zahlungen } from './bereiche/zahlungen.ts';
import { zustand } from './bereiche/zustand.ts';
import { neueDateien } from './dateien.ts';
import { oeffneDatenbank } from './db/datenbank.ts';
import type { Dienste } from './dienste.ts';
import type { Einstellungen } from './einstellungen.ts';
import { neueErinnerungen } from './erinnerungen.ts';
import { neuePost } from './post.ts';
import { beschreibe } from './protokoll.ts';
import { neuerPush } from './push/push.ts';
import { neueUhr } from './uhr.ts';
import { nurMitglieder, sitzungVon } from './zugang/sitzung.ts';

/** Übersetzt, was ein Bereich wirft. Eingaben prüft er einfach mit `Schema.parse`. */
const beiFehler: ErrorRequestHandler = (fehler, _req, res, _next) => {
  if (res.headersSent) {
    // Express schriebe die ganze Meldung ins Protokoll. Die halbe Antwort bricht hier ab.
    console.error(beschreibe(fehler));
    return void res.destroy();
  }
  if (fehler instanceof ZodError) {
    const felder = fehler.issues.map((i) => i.path.join('.'));
    return void res.status(400).json({ fehler: 'Eingabe ungültig', felder });
  }
  // Kein lesbares JSON oder zu groß, das meldet Express selbst.
  if (fehler.status >= 400 && fehler.status < 500)
    return void res.status(fehler.status).json({ fehler: 'Eingabe ungültig' });
  console.error(beschreibe(fehler));
  res.status(500).json({ fehler: 'Da ist etwas schiefgegangen' });
};

export async function starteServer(einstellungen: Einstellungen) {
  const { db, schliesse } = await oeffneDatenbank(einstellungen.DATABASE_URL);
  const uhr = neueUhr();
  const [ablage, versand] = await Promise.all([
    neueDateien(db, uhr, einstellungen.DATEIEN ?? 'dateien'),
    neuerPush(db, einstellungen),
  ]).catch(async (fehler) => {
    await schliesse();
    throw fehler;
  });
  const app = express().disable('x-powered-by').set('trust proxy', einstellungen.PROXY);
  const http = createServer(app);
  const aenderungen = neueAenderungen(http, (anfrage) => sitzungVon(db, anfrage));
  const post = neuePost(einstellungen);
  const dienste: Dienste = { db, uhr, aenderungen, post, push: versand, dateien: ablage };
  const erinnerungen = neueErinnerungen(dienste);

  const api = express.Router();
  api.use(express.json());
  api.use(zustand(dienste, einstellungen.FASSUNG));
  if (einstellungen.TESTUHR === 'an') api.use(testuhr(dienste, erinnerungen));
  if (einstellungen.TESTPOST === 'an') api.use(testpost(dienste));
  const sicher = einstellungen.NODE_ENV === 'production';
  api.use(anmeldung(dienste, sicher));
  // Alles ab hier sehen nur angemeldete Mitglieder. Neue Bereiche gehören darunter.
  api.use(nurMitglieder(dienste));
  api.use(mitglieder(dienste));
  api.use(geraete(dienste, sicher));
  api.use(geraetecode(dienste));
  api.use(einladungen(dienste));
  api.use(schluessel(dienste));
  api.use(wiederherstellung(dienste));
  api.use(dateien(dienste));
  api.use(chat(dienste));
  api.use(termine(dienste));
  api.use(geld(dienste));
  api.use(zahlungen(dienste));
  api.use(kommentare(dienste));
  api.use(push(dienste));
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
    await erinnerungen.stoppe();
    await versand.fertig();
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
