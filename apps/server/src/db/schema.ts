// Nach jeder Änderung hier: `pnpm db:generate` und die neue Datei in `drizzle/` mit committen.
import { pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const mitglieder = pgTable('mitglieder', {
  id: uuid().primaryKey().defaultRandom(),
  name: text().notNull(),
  dabeiSeit: timestamp('dabei_seit', { withTimezone: true }).notNull(),
});
