// Nach jeder Änderung hier: `pnpm db:generate` und die neue Datei in `drizzle/` mit committen.
import { integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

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
