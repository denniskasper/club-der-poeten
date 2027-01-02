// Nach jeder Änderung hier: `pnpm db:generate` und die neue Datei in `drizzle/` mit committen.
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  date,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';

export const mitglieder = pgTable('mitglieder', {
  id: uuid().primaryKey().defaultRandom(),
  name: text().notNull(),
  /** Immer klein geschrieben. Leer, sobald das Mitglied die Gruppe verlassen hat. */
  email: text().unique(),
  dabeiSeit: timestamp('dabei_seit', { withTimezone: true }).notNull(),
  ausgeschiedenAm: timestamp('ausgeschieden_am', { withTimezone: true }),
  /** Die `nummer` der letzten gelesenen Nachricht. Andere Mitglieder erfahren sie nicht. */
  gelesenBis: bigint('gelesen_bis', { mode: 'number' }).notNull().default(0),
});

// Einladungslinks, Codes und Sitzungen sind Geheimnisse. Hier steht davon nur ein Hash.

export const einladungen = pgTable('einladungen', {
  id: uuid().primaryKey().defaultRandom(),
  hash: text().notNull().unique(),
  von: uuid()
    .notNull()
    .references(() => mitglieder.id),
  laeuftAb: timestamp('laeuft_ab', { withTimezone: true }).notNull(),
  benutztAm: timestamp('benutzt_am', { withTimezone: true }),
  zurueckgezogenAm: timestamp('zurueckgezogen_am', { withTimezone: true }),
});

/** Auch für fremde Adressen gibt es eine Zeile, damit sich der Server überall gleich verhält. */
export const codes = pgTable('codes', {
  id: uuid().primaryKey().defaultRandom(),
  /** Leer, wenn die Adresse schon zu viele Codes hat. Dann passt keiner. */
  hash: text(),
  email: text().notNull(),
  /** Nur beim Beitreten gesetzt, zusammen mit dem Namen. */
  einladung: uuid().references(() => einladungen.id),
  name: text(),
  angefordertAm: timestamp('angefordert_am', { withTimezone: true }).notNull(),
  versuche: integer().notNull().default(0),
});

/** Was ein Gerät oder ein Wiederherstellungscode braucht, um auch künftige Schlüssel zu bekommen. */
const empfaenger = {
  /** Verschlüsselt, siehe `neuerAusweis`. Fehlt er, geht ein Wechsel an ihm vorbei. */
  ausweis: text(),
  ausweisVersion: integer('ausweis_version'),
  /** Der Schlüssel mit dieser Version, nur für diesen Empfänger lesbar. */
  umschlag: text(),
  umschlagVersion: integer('umschlag_version'),
};

/** Ein angemeldetes Gerät. Die Sitzung gilt, bis sie beendet wird. */
export const sitzungen = pgTable('sitzungen', {
  id: uuid().primaryKey().defaultRandom(),
  hash: text().notNull().unique(),
  mitglied: uuid()
    .notNull()
    .references(() => mitglieder.id),
  seit: timestamp({ withTimezone: true }).notNull(),
  /** Browser und System. Leer, bis sich das Gerät das nächste Mal meldet. */
  name: text(),
  zuletzt: timestamp({ withTimezone: true }),
  ...empfaenger,
});

/** Wo ein Gerät Push-Nachrichten bekommt. Endet seine Sitzung, verschwindet auch das. */
export const pushempfaenger = pgTable('pushempfaenger', {
  sitzung: uuid()
    .primaryKey()
    .references(() => sitzungen.id, { onDelete: 'cascade' }),
  endpunkt: text().notNull().unique(),
  p256dh: text().notNull(),
  auth: text().notNull(),
});

/**
 * Womit sich der Server bei den Pushdiensten ausweist, höchstens eine Zeile. Er erzeugt es beim
 * ersten Start selbst. Ginge es verloren, müssten alle Push noch einmal einschalten.
 */
export const pushschluessel = pgTable('pushschluessel', {
  id: integer().primaryKey().default(1),
  oeffentlich: text().notNull(),
  geheim: text().notNull(),
});

/** QR-Codes, mit denen ein Mitglied ein eigenes Gerät anmeldet. Je Mitglied ist höchstens einer offen. */
export const geraetecodes = pgTable('geraetecodes', {
  id: uuid().primaryKey().defaultRandom(),
  hash: text().notNull().unique(),
  /** Das Gerät, das den Code zeigt. Endet seine Sitzung, gilt auch der Code nicht mehr. */
  sitzung: uuid()
    .notNull()
    .references(() => sitzungen.id, { onDelete: 'cascade' }),
  /** Der Schlüssel, der daneben im QR-Code steht. */
  version: integer()
    .notNull()
    .references(() => schluessel.version),
  laeuftAb: timestamp('laeuft_ab', { withTimezone: true }).notNull(),
  /** Der Name des Geräts, das sich damit angemeldet hat. Danach gilt der Code nicht mehr. */
  angemeldet: text(),
});

/** Welche Schlüssel es gibt. Die Schlüssel selbst liegen nur auf den Geräten der Mitglieder. */
export const schluessel = pgTable('schluessel', {
  version: integer().primaryKey(),
  /** Zufällig. Daran erkennt ein Gerät, ob sein Schlüssel der richtige ist. */
  kennung: uuid().notNull().unique(),
  von: uuid()
    .notNull()
    .references(() => mitglieder.id),
  seit: timestamp({ withTimezone: true }).notNull(),
  /** Der vorherige Schlüssel, mit diesem verschlüsselt. */
  vorheriger: text(),
  /** Ab da nimmt der Server nichts Neues mehr mit diesem Schlüssel an. */
  gesperrtAm: timestamp('gesperrt_am', { withTimezone: true }),
  /** Da wurde zum ersten Mal ein Gerät entfernt, das diesen Schlüssel haben kann, siehe `darfAusweisen`. */
  entferntAm: timestamp('entfernt_am', { withTimezone: true }),
});

/** Verschlüsselte Dateien. Der Inhalt liegt im Ordner `DATEIEN`, benannt nach der Kennung. */
export const dateien = pgTable('dateien', {
  /** Vergibt das Gerät. Sie ist mit verschlüsselt. */
  id: uuid().primaryKey(),
  von: uuid()
    .notNull()
    .references(() => mitglieder.id),
  version: integer()
    .notNull()
    .references(() => schluessel.version),
  zeit: timestamp({ withTimezone: true }).notNull(),
  /** Ob sie zu einem Inhalt gehört. Sonst verschwindet sie nach einem Tag. */
  benutzt: boolean().notNull().default(false),
});

export const nachrichten = pgTable('nachrichten', {
  /** Vergibt das Gerät. Sie ist mit verschlüsselt, und doppelt Gesendetes fällt daran auf. */
  id: uuid().primaryKey(),
  /** Die Reihenfolge im Verlauf. */
  nummer: bigint({ mode: 'number' }).generatedAlwaysAsIdentity().notNull().unique(),
  von: uuid()
    .notNull()
    .references(() => mitglieder.id),
  zeit: timestamp({ withTimezone: true }).notNull(),
  antwortAuf: uuid('antwort_auf').references((): AnyPgColumn => nachrichten.id),
  /** Beides fehlt bei Terminkarte, Ausgabe und Zahlung und sobald die Nachricht für alle gelöscht ist. */
  version: integer().references(() => schluessel.version),
  /** Verschlüsselt, siehe `Verschluesselt`. */
  daten: text(),
  /** Was zur Nachricht gehört, etwa ein Foto. Fehlt, sobald sie für alle gelöscht ist. */
  datei: uuid()
    .unique()
    .references(() => dateien.id),
  /** Gesetzt, wenn die Nachricht eine Terminkarte ist. */
  termin: uuid().references(() => termine.id),
  /** Gesetzt, wenn die Nachricht eine neue Ausgabe meldet. */
  ausgabe: uuid().references(() => ausgaben.id),
  /** Gesetzt, wenn die Nachricht die Gruppe bei einer Ungeklärten Zahlung um Hilfe bittet. */
  zahlung: uuid()
    .unique()
    .references(() => zahlungen.id),
});

/** Eine Zeile je Mitglied, mit allen seinen Emojis zu dieser Nachricht. */
export const reaktionen = pgTable(
  'reaktionen',
  {
    nachricht: uuid()
      .notNull()
      .references(() => nachrichten.id),
    von: uuid()
      .notNull()
      .references(() => mitglieder.id),
    version: integer()
      .notNull()
      .references(() => schluessel.version),
    /** Verschlüsselt, siehe `Verschluesselt`. */
    daten: text().notNull(),
  },
  (t) => [primaryKey({ columns: [t.nachricht, t.von] })],
);

/** Was ein Mitglied nur für sich gelöscht hat. */
export const versteckte = pgTable(
  'versteckte_nachrichten',
  {
    nachricht: uuid()
      .notNull()
      .references(() => nachrichten.id),
    mitglied: uuid()
      .notNull()
      .references(() => mitglieder.id),
  },
  (t) => [primaryKey({ columns: [t.nachricht, t.mitglied] })],
);

export const termine = pgTable('termine', {
  /** Vergibt das Gerät, damit doppelt Gesendetes auffällt. */
  id: uuid().primaryKey(),
  art: text({ enum: ['treffen', 'ausflug'] }).notNull(),
  titel: text().notNull(),
  ort: text(),
  kartenlink: text(),
  notiz: text(),
  organisator: uuid()
    .notNull()
    .references(() => mitglieder.id),
  angelegtAm: timestamp('angelegt_am', { withTimezone: true }).notNull(),
  /** Wann der Organisator die Abstimmung zuletzt wieder geöffnet hat. */
  geoeffnetAm: timestamp('geoeffnet_am', { withTimezone: true }),
  /** Seit wann das jetzige Datum feststeht. Fehlt bei Terminen von vor den Erinnerungen. */
  feststehtSeit: timestamp('feststeht_seit', { withTimezone: true }),
  abgesagtAm: timestamp('abgesagt_am', { withTimezone: true }),
});

export const zeitraeume = pgTable(
  'zeitraeume',
  {
    id: uuid().primaryKey().defaultRandom(),
    termin: uuid()
      .notNull()
      .references(() => termine.id),
    /** Ganze Tage, beide eingeschlossen. */
    von: date().notNull(),
    bis: date().notNull(),
    /** HH:mm in der Zeit der Gruppe, nur bei Treffen. */
    uhrzeit: text(),
    festgelegt: boolean().notNull().default(false),
    /** Seit wann Stimmen dafür fehlen können. Fehlt bei Terminen von vor den Erinnerungen. */
    vorgeschlagenAm: timestamp('vorgeschlagen_am', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('zeitraeume_ein_festgelegter')
      .on(t.termin)
      .where(sql`${t.festgelegt}`),
  ],
);

/** Fehlt eine Zeile, ist die Antwort offen. */
export const stimmen = pgTable(
  'stimmen',
  {
    zeitraum: uuid()
      .notNull()
      .references(() => zeitraeume.id),
    mitglied: uuid()
      .notNull()
      .references(() => mitglieder.id),
    stimme: text({ enum: ['ja', 'zurNot', 'nein'] }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.zeitraum, t.mitglied] })],
);

/** Ausdrücklich gegebene Zu- und Absagen. */
export const antworten = pgTable(
  'antworten',
  {
    termin: uuid()
      .notNull()
      .references(() => termine.id),
    mitglied: uuid()
      .notNull()
      .references(() => mitglieder.id),
    antwort: text({ enum: ['dabei', 'nichtDabei'] }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.termin, t.mitglied] })],
);

/** Welche Erinnerungen schon verschickt sind. Was noch aussteht, ergibt sich aus allem anderen. */
export const erinnerungen = pgTable(
  'erinnerungen',
  {
    anlass: text({ enum: ['stimme', 'antwort', 'vortag', 'festlegen', 'zahlung'] }).notNull(),
    /** Der Termin oder die Zahlung. */
    bezug: uuid().notNull(),
    mitglied: uuid()
      .notNull()
      .references(() => mitglieder.id),
    /**
     * Woran erinnert wurde: der Beginn der Abstimmung, seit wann das Datum feststeht oder wann der
     * Empfänger wieder gefragt wird. Beginnt das neu, darf es wieder eine Erinnerung geben.
     */
    seit: timestamp({ withTimezone: true }).notNull(),
    verschicktAm: timestamp('verschickt_am', { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.anlass, t.bezug, t.mitglied, t.seit] })],
);

export const ausgaben = pgTable('ausgaben', {
  /** Vergibt das Gerät. Sie ist mit verschlüsselt, und doppelt Gesendetes fällt daran auf. */
  id: uuid().primaryKey(),
  /** In Cent. */
  betrag: integer().notNull(),
  bezahltVon: uuid('bezahlt_von')
    .notNull()
    .references(() => mitglieder.id),
  termin: uuid().references(() => termine.id),
  eingetragenVon: uuid('eingetragen_von')
    .notNull()
    .references(() => mitglieder.id),
  zeit: timestamp({ withTimezone: true }).notNull(),
  /** Der Titel, mit dem Verweis auf den Beleg. Beides fehlt, sobald die Ausgabe gelöscht ist. */
  version: integer().references(() => schluessel.version),
  /** Verschlüsselt, siehe `Verschluesselt`. */
  daten: text(),
  /** Der Beleg. Fehlt, sobald die Ausgabe gelöscht ist. */
  datei: uuid()
    .unique()
    .references(() => dateien.id),
});

/** Unter wem eine Ausgabe geteilt wird. Wie viel jeder trägt, sagen die gemeinsamen Regeln. */
export const beteiligte = pgTable(
  'beteiligte',
  {
    ausgabe: uuid()
      .notNull()
      .references(() => ausgaben.id),
    mitglied: uuid()
      .notNull()
      .references(() => mitglieder.id),
  },
  (t) => [primaryKey({ columns: [t.ausgabe, t.mitglied] })],
);

/** Eine als beglichen eingetragene Schuld. Was wann geht, sagen die gemeinsamen Regeln. */
export const zahlungen = pgTable(
  'zahlungen',
  {
    /** Vergibt das Gerät. Sie ist mit verschlüsselt, und doppelt Gesendetes fällt daran auf. */
    id: uuid().primaryKey(),
    von: uuid()
      .notNull()
      .references(() => mitglieder.id),
    an: uuid()
      .notNull()
      .references(() => mitglieder.id),
    /** In Cent, wie alle Beträge. Nach einer Einigung der Teilbetrag. */
    betrag: integer().notNull(),
    art: text({ enum: ['bar', 'paypal', 'anders'] }).notNull(),
    /** Die freiwillige Angabe zu „anders“. */
    version: integer().references(() => schluessel.version),
    /** Verschlüsselt, siehe `Verschluesselt`. */
    daten: text(),
    /** Leer, sobald der Betrag gilt. */
    status: text({ enum: ['offen', 'ungeklaert', 'teilbetrag'] }),
    /** Bis dahin fragt die App den Empfänger nicht noch einmal. */
    wiederAb: timestamp('wieder_ab', { withTimezone: true }),
    /** Was laut Empfänger angekommen ist, nur beim Teilbetrag. */
    angekommen: integer(),
    /** Der zuerst eingetragene Betrag, falls sich beide auf weniger geeinigt haben. */
    eingetragen: integer(),
    /** Wie oft der Empfänger widersprochen hat. */
    ablehnungen: integer().notNull().default(0),
    /** Der Nachweis des Zahlers. Wer ihn bekommt, entscheidet `sichtbarFuer` in `dateien.ts`. */
    nachweis: uuid()
      .unique()
      .references(() => dateien.id),
    nachweisVersion: integer('nachweis_version').references(() => schluessel.version),
    /** Verschlüsselt, siehe `Verschluesselt`. */
    nachweisDaten: text('nachweis_daten'),
    /** Steht im Chat, damit die Gruppe hilft. Ab dann sehen alle den Nachweis. */
    imChat: boolean('im_chat').notNull().default(false),
    eingetragenVon: uuid('eingetragen_von')
      .notNull()
      .references(() => mitglieder.id),
    zeit: timestamp({ withTimezone: true }).notNull(),
    /** Zurückgezogen oder rückgängig gemacht. Die Zeile bleibt gegen Wiederholtes. */
    geloescht: boolean().notNull().default(false),
  },
  (t) => [
    uniqueIndex('zahlungen_eine_unbestaetigte')
      .on(t.von, t.an)
      .where(sql`${t.status} IS NOT NULL AND NOT ${t.geloescht}`),
  ],
);

/** Was zu einem Termin gesagt wird. Im Chat erscheint davon nur die Anzahl. */
export const kommentare = pgTable('kommentare', {
  /** Vergibt das Gerät. Sie ist mit verschlüsselt, und doppelt Gesendetes fällt daran auf. */
  id: uuid().primaryKey(),
  /** Die Reihenfolge am Termin. */
  nummer: bigint({ mode: 'number' }).generatedAlwaysAsIdentity().notNull().unique(),
  termin: uuid()
    .notNull()
    .references(() => termine.id),
  von: uuid()
    .notNull()
    .references(() => mitglieder.id),
  zeit: timestamp({ withTimezone: true }).notNull(),
  version: integer()
    .notNull()
    .references(() => schluessel.version),
  /** Verschlüsselt, siehe `Verschluesselt`. */
  daten: text().notNull(),
});

/** Höchstens eine je Mitglied. Ein neuer Wiederherstellungscode ersetzt sie. */
export const wiederherstellungen = pgTable('wiederherstellungen', {
  mitglied: uuid()
    .primaryKey()
    .references(() => mitglieder.id),
  /** Vergibt das Gerät. Daran erkennt es, ob der Code, den es noch zeigt, der gültige ist. */
  kennung: uuid().notNull(),
  /** Welcher Schlüssel darin steckt. */
  version: integer()
    .notNull()
    .references(() => schluessel.version),
  /** Der Schlüssel, verschlüsselt mit dem Code. Der Code selbst kommt hier nie an. */
  daten: text().notNull(),
  seit: timestamp({ withTimezone: true }).notNull(),
  ...empfaenger,
});
