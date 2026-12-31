// `pnpm einrichten --name <NAME> --email <E-MAIL>`: das erste Mitglied für `pnpm dev`.
import { ARBEITSKOPIE, entwicklungsdatenbank, ladeEnv, postgres } from './datenbank.ts';
import { richteEin } from './server.ts';

ladeEnv();
const datenbank = await entwicklungsdatenbank(await postgres(), ARBEITSKOPIE);
process.exitCode = await richteEin(datenbank, ...process.argv.slice(2));
