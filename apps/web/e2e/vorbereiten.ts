import { postgres } from '@cdp/werkzeug/datenbank';
import { APP } from '@cdp/werkzeug/server';
import { build } from 'vite';

/** Mit dieser Version wird die App für die Tests gebaut. */
export const VERSION = '0.1.3';

/** Einmal vor allen Tests. Die Testprozesse erben die Umgebung. */
export default async function vorbereiten() {
  process.env.DATABASE_URL = await postgres();
  process.env.APP_VERSION = VERSION;
  await build({ root: APP, logLevel: 'warn' });
  delete process.env.APP_VERSION;
}
