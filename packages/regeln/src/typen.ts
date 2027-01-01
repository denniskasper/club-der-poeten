// Die Begriffe stehen in GLOSSARY.md.
import type { Fotoinhalt, Sprachinhalt } from './schnittstelle.ts';

export type MitgliedId = string;

export interface Mitglied {
  id: MitgliedId;
  name: string;
  kuerzel: string;
  /** Hat die Gruppe verlassen. Name und Einträge bleiben, neue kommen nicht dazu. */
  ausgeschieden?: true;
}

export type Stimme = 'ja' | 'zurNot' | 'nein';
export type Antwort = 'dabei' | 'nichtDabei';

export interface Kommentar {
  id: string;
  von: MitgliedId;
  /** Fehlt, wenn dieses Gerät ihn nicht entschlüsseln kann. */
  text?: string;
  zeit: string;
}

/** Ein vorgeschlagenes Datum: mehrere Tage beim Ausflug, ein Tag beim Treffen. */
export interface Zeitraum {
  id: string;
  /** Ganze Tage, YYYY-MM-DD, beide eingeschlossen. */
  von: string;
  bis: string;
  /** HH:mm, nur bei Treffen. */
  uhrzeit?: string;
  stimmen: Partial<Record<MitgliedId, Stimme>>;
}

export type NeuesDatum = Pick<Zeitraum, 'von' | 'bis' | 'uhrzeit'>;

export interface Termin {
  art: 'treffen' | 'ausflug';
  id: string;
  titel: string;
  ort?: string;
  kartenlink?: string;
  notiz?: string;
  organisator: MitgliedId;
  /** Steht das Datum von Anfang an fest, gibt es genau einen, und er ist festgelegt. */
  zeitraeume: Zeitraum[];
  festgelegt?: string;
  /** Wann die Abstimmung begann, ISO 8601 in UTC. Nur, solange nichts festgelegt ist. */
  abstimmungSeit?: string;
  /** Wann der Organisator in dieser Abstimmung ans Festlegen erinnert wurde, ISO 8601 in UTC. */
  erinnertAm?: string;
  /** Ausdrücklich gegebene Zu- und Absagen. */
  antworten: Partial<Record<MitgliedId, Antwort>>;
  /** Wie viele es sind. Die Kommentare selbst lädt die Terminseite. */
  kommentare: number;
  abgesagt?: boolean;
}

export interface Nachricht {
  id: string;
  von: MitgliedId;
  zeit: string;
  text?: string;
  foto?: Fotoinhalt;
  sprache?: Sprachinhalt;
  /** Gesetzt, wenn die Nachricht eine Terminkarte ist. */
  terminId?: string;
  /** Gesetzt, wenn die Nachricht eine neue Ausgabe meldet. */
  ausgabeId?: string;
  /** Gesetzt, wenn die Nachricht die Gruppe bei einer ungeklärten Zahlung um Hilfe bittet. */
  zahlungId?: string;
  antwortAuf?: string;
  reaktionen: Record<string, MitgliedId[]>;
  /** Vom Absender für alle gelöscht oder, mit `versteckt`, nur für sich. Der Inhalt ist dann weg. */
  geloescht?: boolean;
  /** Nur für sich gelöscht, zusammen mit `geloescht`. Sie steht nicht mehr im Verlauf, höchstens noch als leeres Zitat. */
  versteckt?: boolean;
  /** Dieses Gerät kann sie nicht entschlüsseln. */
  unlesbar?: boolean;
}

export interface Ausgabe {
  id: string;
  titel: string;
  /** In Cent. */
  betrag: number;
  bezahltVon: MitgliedId;
  /** Unter diesen Mitgliedern wird gleichmäßig geteilt. */
  fuer: MitgliedId[];
  terminId?: string;
  /** Foto der Rechnung oder des Kassenzettels. */
  beleg?: Fotoinhalt;
  eingetragenVon: MitgliedId;
  zeit: string;
  /** Dieses Gerät kann den Titel nicht entschlüsseln. Er ist dann leer. */
  unlesbar?: boolean;
}

export type Zahlungsart = 'bar' | 'paypal' | 'anders';

/**
 * Eine als beglichen eingetragene Schuld. Das Geld fließt außerhalb der App.
 * Trägt sie ein, wer das Geld gegeben hat, zählt sie erst, wenn der Empfänger bestätigt.
 */
export interface Zahlung {
  id: string;
  art: Zahlungsart;
  /** Freiwillige Angabe zu „anders“, etwa „Überweisung“. */
  artText?: string;
  /**
   * Fehlt, sobald der Betrag gilt. offen: der Empfänger muss antworten.
   * ungeklaert und teilbetrag: der Empfänger hat widersprochen, der Zahler muss antworten.
   */
  status?: 'offen' | 'ungeklaert' | 'teilbetrag';
  /** Bis dahin fragt die App den Empfänger nicht noch einmal. */
  wiederAb?: string;
  /** Beim Teilbetrag: was laut Empfänger angekommen ist. */
  angekommen?: number;
  /** Der zuerst eingetragene Betrag, falls sich beide auf weniger geeinigt haben. */
  eingetragen?: number;
  /** Wie oft der Empfänger widersprochen hat. */
  ablehnungen?: number;
  /** Fehlt für Unbeteiligte, solange die Zahlung nicht im Chat steht. */
  nachweis?: Fotoinhalt;
  /** Es gibt einen Nachweis, aber dieses Gerät kann ihn nicht entschlüsseln. */
  nachweisUnlesbar?: boolean;
  /** Eins der beiden Mitglieder hat die Gruppe um Hilfe gebeten. */
  imChat?: boolean;
  von: MitgliedId;
  an: MitgliedId;
  betrag: number;
  eingetragenVon: MitgliedId;
  zeit: string;
}
