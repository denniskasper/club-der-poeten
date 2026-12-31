// Was App und Server einander schicken.
import type { Mitglied, MitgliedId, Termin } from './typen.ts';

/** Jeder Bereich der App lädt seine Daten für sich. */
export type Bereich =
  | 'zustand'
  | 'mitglieder'
  | 'einladungen'
  | 'schluessel'
  | 'wiederherstellung'
  | 'chat'
  // Nur, was dieses Mitglied gelesen hat. Der Verlauf selbst ist gleich geblieben.
  | 'chat/gelesen'
  | 'termine'
  | 'geld';

/** Antwort auf `GET /api/zustand`. */
export interface Zustand {
  /** Die Uhr des Servers, ISO 8601 in UTC. */
  zeit: string;
  /** Der Commit, aus dem der Server gebaut ist, oder „unbekannt“. */
  fassung: string;
}

/** Antwort auf `GET /api/ich` und auf den richtigen Code. */
export interface Ich extends Mitglied {
  email: string;
}

/** Antwort auf die Bitte um einen Code. Der Code gilt nur zusammen mit dieser Kennung. */
export interface Codeanfrage {
  versuch: string;
}

export type Einladungsstand = 'gueltig' | 'benutzt' | 'zurueckgezogen' | 'abgelaufen' | 'unbekannt';

/** Eine Einladung, die noch jemand benutzen kann. */
export interface Einladung {
  id: string;
  von: MitgliedId;
  /** ISO 8601 in UTC. */
  laeuftAb: string;
}

/** Nur beim Erstellen enthalten. Danach kennt auch der Server den Einladungslink nicht mehr. */
export interface NeueEinladung extends Einladung {
  token: string;
}

/**
 * Ein Inhalt, den nur die Geräte der Mitglieder lesen können. So steht er in jedem Bereich, der
 * etwas verschlüsselt. `verschluesselung.ts` erzeugt und liest ihn.
 */
export interface Verschluesselt {
  /** Die Version des Schlüssels, mit dem er sich lesen lässt. */
  version: number;
  /** IV und Geheimtext, base64url. */
  daten: string;
}

/** Was der Server über den aktuellen Schlüssel weiß. Den Schlüssel selbst kennt er nicht. */
export interface Schluesselstand {
  version: number;
  kennung: string;
}

/**
 * Der Schlüssel, verschlüsselt mit dem Wiederherstellungscode eines Mitglieds. Der Code selbst
 * erreicht den Server nie. `GET /api/wiederherstellung` antwortet damit oder mit `null`.
 */
export interface Wiederherstellung {
  /** Zufällig und nicht geheim. Jeder neue Code bekommt eine neue. */
  kennung: string;
  inhalt: Verschluesselt;
}

/** Eine Nachricht, wie der Server sie kennt. Verschlüsselt ist ein `Nachrichteninhalt`. */
export interface GesendeteNachricht {
  id: string;
  von: MitgliedId;
  /** ISO 8601 in UTC. */
  zeit: string;
  /** Fehlt bei einer Terminkarte. */
  inhalt?: Verschluesselt;
  /** Gesetzt, wenn die Nachricht eine Terminkarte ist. */
  terminId?: string;
}

/**
 * So viele Nachrichten liefert `GET /api/nachrichten` auf einmal, bei mehr Ungelesenem bis zu 500.
 * Kommen weniger, gibt es keine älteren. Mit `?vor=<id>` kommen die davor, mit `?ab=<id>` alle ab
 * dieser. Wären das mehr als 500, kommt nur der neueste Teil wie ohne `ab`.
 */
export const NACHRICHTEN_JE_SEITE = 100;

/** Antwort auf `GET /api/gelesen`. Sie gilt für alle Geräte des Mitglieds, andere sehen sie nicht. */
export interface Ungelesen {
  anzahl: number;
  /** Die erste ungelesene Nachricht. */
  ab: string | null;
}

export interface Nachrichteninhalt {
  text: string;
}

/** Die Stelle, an die eine Nachricht beim Verschlüsseln gebunden wird. */
export const stelleImChat = (id: string, von: MitgliedId) => `chat/${id}/${von}`;

/** So lang darf der Text einer Nachricht höchstens sein, in UTF-16-Einheiten. */
export const TEXT_HOECHSTENS = 10_000;

/** Ein Treffen mit feststehendem Datum, für `POST /api/termine`. */
export interface NeuesTreffen extends Pick<Termin, 'titel' | 'ort' | 'kartenlink' | 'notiz'> {
  /** Vergibt das Gerät. Doppelt Gesendetes legt der Server nur einmal an. */
  id: string;
  /** YYYY-MM-DD */
  tag: string;
  /** Eine aus `UHRZEITEN`. */
  uhrzeit: string;
}

/** So lang dürfen die Angaben zu einem Termin höchstens sein, in UTF-16-Einheiten. */
export const TERMIN_HOECHSTENS = { titel: 100, ort: 200, kartenlink: 2000, notiz: 2000 };

/**
 * Was der Server über den WebSocket schickt. Eine Änderung nennt nur den Bereich, nie den Inhalt:
 * Die App lädt ihn über HTTP nach, und dort wird geprüft, wer ihn sehen darf.
 * Ohne Bereich kann sich alles geändert haben. Der Puls zeigt nur, dass die Verbindung noch steht.
 */
export type Meldung = { art: 'aenderung'; bereich?: Bereich } | { art: 'puls' };

export const PULS_MS = 25_000;
