// Was App und Server einander schicken.
import type { Mitglied, MitgliedId, NeuesDatum, Termin } from './typen.ts';

/** Jeder Bereich der App lädt seine Daten für sich. */
export type Bereich =
  | 'zustand'
  | 'mitglieder'
  | 'einladungen'
  | 'geraete'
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

/** Ein angemeldetes Gerät. `GET /api/geraete` nennt nur die eigenen. */
export interface Geraet {
  id: string;
  /** Browser und System, etwa „Safari auf iPhone“. */
  name: string;
  /** ISO 8601 in UTC, auf einige Minuten genau. */
  zuletzt: string;
  /** Das Gerät, das gerade fragt. */
  dieses: boolean;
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

/** Antwort auf `GET /api/schluessel`, solange es einen Schlüssel gibt. */
export interface Schluesselring extends Schluesselstand {
  /** Jemand ist gegangen oder ein Gerät wurde abgemeldet. Neues braucht erst einen neuen Schlüssel. */
  gesperrt: boolean;
  /** Je Schlüssel ab Version 2 der vorherige, mit ihm verschlüsselt. So bleibt Altes lesbar. */
  vorherige: Verschluesselt[];
  /** Was der Server über das Gerät weiß, das gerade fragt. */
  geraet: {
    id: string;
    ausweis: Verschluesselt | null;
    /** Der aktuelle Schlüssel, nur für dieses Gerät lesbar. */
    umschlag: string | null;
  };
}

/** Ein Gerät oder ein Wiederherstellungscode, der auch künftige Schlüssel bekommt. */
export interface Empfaenger {
  id: string;
  ausweis: Verschluesselt;
}

/** Ein neuer Schlüssel. `schluesselwechsel.ts` erzeugt ihn. */
export interface Schluesselwechsel extends Schluesselstand {
  /** Der bisherige Schlüssel, mit dem neuen verschlüsselt. */
  vorheriger: string;
  /** Für alle Empfänger. `null`, wenn der Ausweis nicht stimmt. */
  umschlaege: Record<string, string | null>;
}

/**
 * Der Schlüssel, verschlüsselt mit dem Wiederherstellungscode eines Mitglieds. Der Code selbst
 * erreicht den Server nie. `GET /api/wiederherstellung` antwortet damit oder mit `null`.
 */
export interface Wiederherstellung {
  /** Zufällig und nicht geheim. Jeder neue Code bekommt eine neue. */
  kennung: string;
  inhalt: Verschluesselt;
  /** Der aktuelle Schlüssel, falls er neuer ist als der in `inhalt`. Öffnen lässt er sich nur mit dem Code. */
  umschlag?: Schluesselstand & { daten: string };
  /** Der Code bekommt keine künftigen Schlüssel, etwa weil er älter ist als der Schlüsselwechsel. */
  veraltet?: true;
}

/** Ein neuer Wiederherstellungscode, so wie ihn `verschliesseMitCode` für den Server verpackt. */
export interface Codepaket extends Pick<Wiederherstellung, 'kennung' | 'inhalt'> {
  ausweis: Verschluesselt;
}

/** Womit ein Gerät ein anderes desselben Mitglieds abmeldet: `DELETE /api/geraete/:id`. */
export interface Abmeldung {
  /** Kommt der neue Schlüssel gleich mit, gibt es keinen Moment dazwischen. */
  wechsel?: Schluesselwechsel;
  /**
   * Ersetzt den bisherigen Wiederherstellungscode, denn den kennt vielleicht auch das abgemeldete
   * Gerät. Fehlt, wenn das abmeldende selbst keinen Zugang hat. Dann gilt der bisherige weiter.
   */
  wiederherstellung?: Codepaket;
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
  text: string;
}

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
