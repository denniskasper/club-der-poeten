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
} from 'drizzle-orm/pg-core';

export const mitglieder = pgTable('mitglieder', {
  id: uuid().primaryKey().defaultRandom(),
  name: text().notNull(),
  /** Immer klein geschrieben. Leer, sobald das Mitglied die Gruppe verlassen hat. */
  email: text().unique(),
  dabeiSeit: timestamp('dabei_seit', { withTimezone: true }).notNull(),
  ausgeschiedenAm: timestamp('ausgeschieden_am', { withTimezone: true }),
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

export const nachrichten = pgTable('nachrichten', {
  /** Vergibt das Gerät. Sie ist mit verschlüsselt, und doppelt Gesendetes fällt daran auf. */
  id: uuid().primaryKey(),
  /** Die Reihenfolge im Verlauf. */
  nummer: bigint({ mode: 'number' }).generatedAlwaysAsIdentity().notNull().unique(),
  von: uuid()
    .notNull()
    .references(() => mitglieder.id),
  zeit: timestamp({ withTimezone: true }).notNull(),
  version: integer().references(() => schluessel.version),
  /** Verschlüsselt, siehe `Verschluesselt`. Fehlt bei einer Terminkarte. */
  daten: text(),
  /** Gesetzt, wenn die Nachricht eine Terminkarte ist. */
  termin: uuid().references(() => termine.id),
});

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
  },
  (t) => [
    uniqueIndex('zeitraeume_ein_festgelegter')
      .on(t.termin)
      .where(sql`${t.festgelegt}`),
  ],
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
