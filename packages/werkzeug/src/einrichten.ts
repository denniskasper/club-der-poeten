// `pnpm einrichten --name <NAME> --email <E-MAIL>`: das erste Mitglied für `pnpm dev`.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { ARBEITSKOPIE, entwicklungsdatenbank, ladeEnv, postgres } from './datenbank.ts';

ladeEnv();
const DATABASE_URL = await entwicklungsdatenbank(await postgres(), ARBEITSKOPIE);
const { status } = spawnSync(
  process.execPath,
  ['src/einrichten.ts', ...process.argv.slice(2).filter((a) => a !== '--')],
  {
    cwd: join(ARBEITSKOPIE, 'apps/server'),
    env: { ...process.env, DATABASE_URL },
    stdio: 'inherit',
  },
);
process.exit(status ?? 1);
