// `pnpm dev`: startet Datenbank, Server und App dieser Arbeitskopie.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ARBEITSKOPIE, postgres } from './datenbank.ts';
import { starteEntwicklung } from './entwicklung.ts';

const env = join(ARBEITSKOPIE, '.env');
if (existsSync(env)) process.loadEnvFile(env);

const { adresse, stoppe } = await starteEntwicklung({
  zugang: await postgres(),
  ordner: ARBEITSKOPIE,
});
console.log(`\n  Club der Poeten: ${adresse}\n`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void stoppe().then(() => process.exit(0)));
}
