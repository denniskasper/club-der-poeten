// Was App und Server einander schicken.
import type { Mitglied, MitgliedId, NeuesDatum, Termin } from './typen.ts';

/** Jeder Bereich der App lädt seine Daten für sich. */
export type Bereich =
  | 'zustand'
  | 'mitglieder'
  | 'einladungen'
  | 'schluessel'
  | 'wiederherstellung'
  | 'chat'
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
  /**
   * Fehlt bei einer Terminkarte und wenn die Nachricht gelöscht ist, für alle oder nur für das
   * fragende Mitglied.
   */
  inhalt?: Verschluesselt;
  /** Gesetzt, wenn die Nachricht eine Terminkarte ist. */
  terminId?: string;
  antwortAuf?: string;
  reaktionen: GesendeteReaktion[];
  /** Das fragende Mitglied hat sie nur für sich gelöscht. */
  versteckt?: true;
}

/** Womit ein Mitglied auf eine Nachricht reagiert. Verschlüsselt ist ein `Reaktionsinhalt`. */
export interface GesendeteReaktion {
  von: MitgliedId;
  inhalt: Verschluesselt;
}

export interface Nachrichteninhalt {
  /** Leer, wenn ein Foto allein steht, und immer bei einer Sprachnachricht. */
  text: string;
  foto?: Fotoinhalt;
  sprache?: Sprachinhalt;
}

/**
 * Zeigt auf eine verschlüsselte Datei auf dem Server. Er steht immer selbst in etwas
 * Verschlüsseltem. So kann der Server keine Datei gegen eine andere tauschen.
 */
export interface Dateiverweis {
  id: string;
  /** Die Version des Schlüssels, mit dem sie sich lesen lässt. */
  version: number;
  /** MIME-Typ des entschlüsselten Inhalts. */
  typ: string;
}

/** Mit Maßen, damit der Platz schon vor dem Laden feststeht. */
export interface Fotoinhalt {
  datei: Dateiverweis;
  breite: number;
  hoehe: number;
}

/** Mit Dauer und Lautstärke, damit beides schon vor dem Laden zu sehen ist. */
export interface Sprachinhalt {
  datei: Dateiverweis;
  /** In Sekunden. */
  dauer: number;
  /** Lautstärke über die Zeit, von 0 bis 100. */
  pegel: number[];
}

/** So viele Bytes darf eine verschlüsselte Datei höchstens haben. */
export const DATEI_HOECHSTENS = 5_000_000;

/**
 * Die Stelle, an die eine Nachricht beim Verschlüsseln gebunden wird. Eine Antwort gilt nur für die
 * Nachricht, auf die sie sich bezieht.
 */
export const stelleImChat = (id: string, von: MitgliedId, antwortAuf?: string) =>
  `chat/${id}/${von}${antwortAuf ? `/antwort/${antwortAuf}` : ''}`;

export interface Reaktionsinhalt {
  /** Alle Emojis dieses Mitglieds zu dieser Nachricht. */
  emojis: string[];
  /** Nur Leerzeichen, siehe `alsReaktion`. */
  fuellung: string;
}

export const stelleDerReaktion = (nachricht: string, von: MitgliedId) =>
  `chat/${nachricht}/reaktion/${von}`;

/** Immer gleich lang. Sonst verriete schon die Länge des Verschlüsselten, welches Emoji es ist. */
export function alsReaktion(emojis: string[]): Reaktionsinhalt {
  const bytes = new TextEncoder().encode(JSON.stringify(emojis)).length;
  return { emojis, fuellung: ' '.repeat(Math.max(0, 200 - bytes)) };
}

/** Ein Kommentar, wie der Server ihn kennt. Verschlüsselt ist ein `Kommentarinhalt`. */
export interface GesendeterKommentar {
  id: string;
  von: MitgliedId;
  /** ISO 8601 in UTC. */
  zeit: string;
  inhalt: Verschluesselt;
}

export interface Kommentarinhalt {
  text: string;
}

/** Die Stelle, an die ein Kommentar beim Verschlüsseln gebunden wird. */
export const stelleAmTermin = (termin: string, id: string, von: MitgliedId) =>
  `kommentar/${termin}/${id}/${von}`;

/** So lang darf der Text einer Nachricht oder eines Kommentars höchstens sein, in UTF-16-Einheiten. */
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

/** Ein Termin, dessen Datum die Gruppe durch Stimmen findet, auch für `POST /api/termine`. */
export interface NeueAbstimmung extends Pick<
  Termin,
  'art' | 'titel' | 'ort' | 'kartenlink' | 'notiz'
> {
  id: string;
  /** Beim Treffen mindestens zwei einzelne Tage, beim Ausflug ohne Uhrzeit. */
  zeitraeume: NeuesDatum[];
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
