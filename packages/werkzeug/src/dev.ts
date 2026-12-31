// `pnpm dev`: startet Datenbank, Server und App dieser Arbeitskopie.
import { ARBEITSKOPIE, ladeEnv, postgres } from './datenbank.ts';
import { starteEntwicklung } from './entwicklung.ts';

ladeEnv();

const { adresse, stoppe } = await starteEntwicklung({
  zugang: await postgres(),
  ordner: ARBEITSKOPIE,
});
console.log(`\n  Club der Poeten: ${adresse}\n`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void stoppe().then(() => process.exit(0)));
}
