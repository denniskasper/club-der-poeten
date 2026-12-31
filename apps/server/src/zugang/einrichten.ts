import { sql } from 'drizzle-orm';
import { oeffneDatenbank } from '../db/datenbank.ts';
import { mitglieder } from '../db/schema.ts';
import { neueUhr } from '../uhr.ts';

/** Legt das erste Mitglied an. Alle weiteren kommen über einen Einladungslink. */
export async function richteEin(url: string, erstes: { name: string; email: string }) {
  const { db, schliesse } = await oeffneDatenbank(url);
  try {
    await db.transaction(async (tx) => {
      await tx.execute(sql`LOCK TABLE ${mitglieder} IN EXCLUSIVE MODE`);
      if (await tx.$count(mitglieder))
        throw new Error('Es gibt schon ein Mitglied. Es kann alle weiteren einladen.');
      await tx.insert(mitglieder).values({ ...erstes, dabeiSeit: neueUhr().jetzt() });
    });
  } finally {
    await schliesse();
  }
}
