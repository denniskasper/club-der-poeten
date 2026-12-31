import { postgres } from '@cdp/werkzeug/datenbank';
import { APP } from '@cdp/werkzeug/server';
import { build } from 'vite';

/** Einmal vor allen Tests. Die Testprozesse erben die Umgebung. */
export default async function vorbereiten() {
  process.env.DATABASE_URL = await postgres();
  await build({ root: APP, logLevel: 'warn' });
}
