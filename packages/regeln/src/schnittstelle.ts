// Was App und Server einander schicken.
import type { Ausgabe, Mitglied, MitgliedId, NeuesDatum, Termin, Zahlung } from './typen.ts';
import type { Zahlungsaktion } from './zahlungen.ts';

/** Jeder Bereich der App lädt seine Daten für sich. */
export type Bereich =
  | 'zustand'
  | 'mitglieder'
  | 'einladungen'
  | 'geraete'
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

/**
 * Meldet ein eigenes neues Gerät an. Nur beim Erstellen enthalten, danach kennt auch der Server das
 * Geheimnis nicht mehr. Der Schlüssel, der mit im QR-Code steht, kommt nie zum Server.
 */
export interface Geraetecode {
  id: string;
  geheimnis: string;
}

/** Antwort auf `GET /api/geraetecode/:id`. Nur das Gerät, das den Code zeigt, erfährt mehr. */
export interface Geraetecodestand {
  /** Ob sich noch jemand damit anmelden kann. */
  gilt: boolean;
  /** Der Name des Geräts, das sich damit angemeldet hat. */
  angemeldet?: string;
}

/** Antwort auf `POST /api/sitzung/geraetecode`. */
export interface Geraeteanmeldung {
  ich: Ich;
  /** Daran erkennt das neue Gerät, ob der Schlüssel aus dem QR-Code der richtige ist. */
  stand: Schluesselstand;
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
   * Fehlt bei Terminkarte, Ausgabe und Zahlung und wenn die Nachricht gelöscht ist, für alle oder nur für
   * das fragende Mitglied.
   */
  inhalt?: Verschluesselt;
  /** Gesetzt, wenn die Nachricht eine Terminkarte ist. */
  terminId?: string;
  /** Gesetzt, wenn die Nachricht eine neue Ausgabe meldet. */
  ausgabeId?: string;
  /** Die Ausgabe dazu gibt es nicht mehr. */
  ausgabeGeloescht?: true;
  /** Gesetzt, wenn die Nachricht die Gruppe bei einer Ungeklärten Zahlung um Hilfe bittet. */
  zahlungId?: string;
  /** Die Zahlung dazu gibt es nicht mehr. */
  zahlungGeloescht?: true;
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

/**
 * So viele Nachrichten liefert `GET /api/nachrichten` auf einmal, bei mehr Ungelesenem bis zu
 * `NACHRICHTEN_HOECHSTENS`. Kommen weniger, gibt es keine älteren. Mit `?vor=<id>` kommen die davor,
 * mit `?ab=<id>` alle ab dieser. Wären das zu viele, kommt nur der neueste Teil wie ohne `ab`. Mit
 * beidem kommen die zwischen den zweien, `ab` eingeschlossen, und zwar höchstens die letzten 500.
 */
export const NACHRICHTEN_JE_SEITE = 100;
/** Mehr Nachrichten lädt die App nie auf einmal, damit der Chat schnell öffnet. */
export const NACHRICHTEN_HOECHSTENS = 500;

/** Antwort auf `GET /api/gelesen`. Sie gilt für alle Geräte des Mitglieds, andere sehen sie nicht. */
export interface Ungelesen {
  anzahl: number;
  /** Die erste ungelesene Nachricht. */
  ab: string | null;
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

/**
 * Was sich an einem Termin ändert, für `PUT /api/termine/:id`. Was fehlt, bleibt, wie es ist. So
 * überschreibt ein Gerät nichts, was inzwischen jemand geändert hat. `null` leert eine Angabe.
 */
export interface GeaenderterTermin {
  titel?: string;
  ort?: string | null;
  kartenlink?: string | null;
  notiz?: string | null;
  /** Nur bei feststehendem Datum. Ist es ein anderes als bisher, verfallen alle Antworten. */
  datum?: NeuesDatum;
}

/** So lang dürfen die Angaben zu einem Termin höchstens sein, in UTF-16-Einheiten. */
export const TERMIN_HOECHSTENS = { titel: 100, ort: 200, kartenlink: 2000, notiz: 2000 };

/** Eine Ausgabe für `POST /api/ausgaben`. Verschlüsselt ist ein `Ausgabeninhalt`. */
export interface NeueAusgabe extends Pick<Ausgabe, 'betrag' | 'bezahltVon' | 'fuer' | 'terminId'> {
  /** Vergibt das Gerät. Doppelt Gesendetes trägt der Server nur einmal ein. */
  id: string;
  inhalt: Verschluesselt;
  /** Die Kennung des Belegs, schon hochgeladen. */
  datei?: string;
}

/** Eine Ausgabe, wie der Server sie kennt. `fuer` steht in der Reihenfolge des Beitritts. */
export interface GesendeteAusgabe extends Omit<NeueAusgabe, 'datei'> {
  eingetragenVon: MitgliedId;
  /** ISO 8601 in UTC. */
  zeit: string;
}

export interface Ausgabeninhalt {
  titel: string;
  beleg?: Fotoinhalt;
}

/** Die Stelle, an die der Inhalt einer Ausgabe beim Verschlüsseln gebunden wird. */
export const stelleDerAusgabe = (id: string, eingetragenVon: MitgliedId) =>
  `geld/${id}/${eingetragenVon}`;

/** Der Titel in UTF-16-Einheiten, der Betrag in Cent. */
export const AUSGABE_HOECHSTENS = { titel: 100, betrag: 10_000_000 };

/** Eine beglichene Schuld für `POST /api/zahlungen`. Verschlüsselt ist ein `Zahlungsweg`. */
export interface NeueZahlung extends Pick<Zahlung, 'von' | 'an' | 'betrag' | 'art'> {
  /** Vergibt das Gerät. Doppelt Gesendetes trägt der Server nur einmal ein. */
  id: string;
  /** Die freiwillige Angabe zu „anders“. */
  inhalt?: Verschluesselt;
}

/** Eine Zahlung, wie der Server sie kennt. `zeit` und `wiederAb` in ISO 8601 und UTC. */
export interface GesendeteZahlung
  extends
    NeueZahlung,
    Pick<
      Zahlung,
      'status' | 'wiederAb' | 'angekommen' | 'eingetragen' | 'eingetragenVon' | 'zeit'
    > {
  ablehnungen: number;
  /** Verschlüsselt ist ein `Nachweisinhalt`. Unbeteiligte bekommen ihn erst, wenn `imChat` gilt. */
  nachweis?: Verschluesselt;
  imChat?: true;
}

export interface Nachweisinhalt {
  nachweis: Fotoinhalt;
}

/** Ein Nachweis, dessen Datei schon hochgeladen ist. */
export interface NeuerNachweis {
  inhalt: Verschluesselt;
  datei: string;
}

/** Die Stelle, an die ein Nachweis beim Verschlüsseln gebunden wird. `von` ist der Zahler. */
export const stelleDesNachweises = (zahlung: string, von: MitgliedId) =>
  `zahlung/${zahlung}/nachweis/${von}`;

/**
 * Für `POST /api/zahlungen/:id/aktion`. Beim Zustimmen steht der Teilbetrag dabei, den das Mitglied
 * gesehen hat. Hat er sich inzwischen geändert, gilt die Zustimmung nicht. Wer noch einmal fragt,
 * behält ohne Angabe den bisherigen Nachweis, `null` entfernt ihn.
 */
export type NeueAktion =
  | { aktion: Exclude<Zahlungsaktion, 'teilbetrag' | 'zustimmen' | 'nochEinmalFragen'> }
  | { aktion: 'nochEinmalFragen'; nachweis?: NeuerNachweis | null }
  | { aktion: 'teilbetrag' | 'zustimmen'; betrag: number };

export interface Zahlungsweg {
  text: string;
  /** Nur Leerzeichen, siehe `alsZahlungsweg`. */
  fuellung: string;
}

/** So lang darf er höchstens sein, in UTF-16-Einheiten. */
export const ZAHLUNGSWEG_HOECHSTENS = 40;

/** Immer gleich lang. Sonst verriete schon die Länge, ob da „Überweisung“ steht. */
export function alsZahlungsweg(text: string): Zahlungsweg {
  const bytes = new TextEncoder().encode(JSON.stringify(text)).length;
  return { text, fuellung: ' '.repeat(Math.max(0, 200 - bytes)) };
}

/** Die Stelle, an die der Zahlungsweg beim Verschlüsseln gebunden wird. */
export const stelleDerZahlung = (id: string, eingetragenVon: MitgliedId) =>
  `zahlung/${id}/${eingetragenVon}`;

/** Wohin eine Push-Nachricht an ein Gerät geht, für `PUT /api/push`. Der Browser vergibt alles drei. */
export interface Pushempfaenger {
  /** Die Adresse beim Pushdienst des Browsers. Nur dieses Gerät hat sie. */
  endpunkt: string;
  /** Damit verschlüsselt der Server für dieses Gerät, base64url. */
  p256dh: string;
  auth: string;
}

/** Antwort auf `GET /api/push`. */
export interface Pushstand {
  /** Damit erkennt der Pushdienst diesen Server. Der Browser braucht ihn beim Einschalten. */
  schluessel: string;
  /** An welche Adresse der Server für dieses Gerät schickt. Fehlt sie, ist Push hier aus. */
  endpunkt: string | null;
}

/**
 * Was eine Push-Nachricht sagt. Sie steht auch auf dem Sperrbildschirm: Mitglied und Anlass, bei
 * einem Termin auch Titel und Datum, die der Server lesen darf. Nie etwas Verschlüsseltes.
 */
export interface Pushnachricht {
  titel: string;
  text?: string;
  /** Die Seite der App, die sich beim Antippen öffnet. */
  pfad: string;
  /** Auf dem Gerät ersetzt eine neue die vorige derselben Gruppe. */
  gruppe: string;
}

/**
 * Was der Server über den WebSocket schickt. Eine Änderung nennt nur den Bereich, nie den Inhalt:
 * Die App lädt ihn über HTTP nach, und dort wird geprüft, wer ihn sehen darf.
 * Ohne Bereich kann sich alles geändert haben. Der Puls zeigt nur, dass die Verbindung noch steht.
 */
export type Meldung = { art: 'aenderung'; bereich?: Bereich } | { art: 'puls' };

export const PULS_MS = 25_000;
