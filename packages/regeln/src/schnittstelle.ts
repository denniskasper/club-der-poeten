// Was App und Server einander schicken.
import type { Mitglied, MitgliedId } from './typen.ts';

/** Jeder Bereich der App lädt seine Daten für sich. */
export type Bereich = 'zustand' | 'mitglieder' | 'einladungen' | 'chat' | 'termine' | 'geld';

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
 * Was der Server über den WebSocket schickt. Eine Änderung nennt nur den Bereich, nie den Inhalt:
 * Die App lädt ihn über HTTP nach, und dort wird geprüft, wer ihn sehen darf.
 * Ohne Bereich kann sich alles geändert haben. Der Puls zeigt nur, dass die Verbindung noch steht.
 */
export type Meldung = { art: 'aenderung'; bereich?: Bereich } | { art: 'puls' };

export const PULS_MS = 25_000;
