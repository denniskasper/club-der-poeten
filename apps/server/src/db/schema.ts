// Nach jeder Änderung hier: `pnpm db:generate` und die neue Datei in `drizzle/` mit committen.
import {
  bigint,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';

export const mitglieder = pgTable('mitglieder', {
  id: uuid().primaryKey().defaultRandom(),
  name: text().notNull(),
  /** Immer klein geschrieben. */
  email: text().notNull().unique(),
  dabeiSeit: timestamp('dabei_seit', { withTimezone: true }).notNull(),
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

/** Ein angemeldetes Gerät. Die Sitzung gilt, bis sie beendet wird. */
export const sitzungen = pgTable('sitzungen', {
  id: uuid().primaryKey().defaultRandom(),
  hash: text().notNull().unique(),
  mitglied: uuid()
    .notNull()
    .references(() => mitglieder.id),
  seit: timestamp({ withTimezone: true }).notNull(),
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
  /** Beides fehlt, sobald die Nachricht für alle gelöscht ist. */
  version: integer().references(() => schluessel.version),
  /** Verschlüsselt, siehe `Verschluesselt`. */
  daten: text(),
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
});
