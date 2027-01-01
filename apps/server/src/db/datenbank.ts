import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';
import { beschreibe } from '../protokoll.ts';
import * as schema from './schema.ts';

const MIGRATIONEN = fileURLToPath(new URL('../../drizzle', import.meta.url));

/** Verbindet sich und bringt die Datenbank auf den neuesten Stand. */
export async function oeffneDatenbank(url: string) {
  const pool = new Pool({ connectionString: url, connectionTimeoutMillis: 5000 });
  // Bricht eine ruhende Verbindung ab, öffnet der Pool die nächste. Der Server läuft weiter.
  pool.on('error', (fehler) => console.error(`Datenbank: ${beschreibe(fehler)}`));
  // Bricht eine ab, die gerade gebraucht wird, scheitert schon ihre Abfrage. Das meldet, wer sie
  // gestellt hat. Ohne Empfänger bräche Node den ganzen Server ab.
  pool.on('connect', (verbindung) => void verbindung.on('error', () => {}));
  const db = drizzle(pool, { schema });
  try {
    await migrate(db, { migrationsFolder: MIGRATIONEN });
  } catch (fehler) {
    await pool.end();
    throw fehler;
  }
  return { db, schliesse: () => pool.end() };
}

export type Datenbank = Awaited<ReturnType<typeof oeffneDatenbank>>['db'];
