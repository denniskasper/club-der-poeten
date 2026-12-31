import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer, type AddressInfo } from 'node:net';
import { join } from 'node:path';
import { ARBEITSKOPIE } from './datenbank.ts';

export const APP = join(ARBEITSKOPIE, 'apps/web');

export async function freierPort(): Promise<number> {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, 'close');
  return port;
}

/** App und Server teilen sich eine Adresse, auch für den WebSocket. */
export const weiterleitung = (port: number) => ({
  '/api': { target: `http://127.0.0.1:${port}`, ws: true },
});

/** Startet den Server als eigenen Prozess, so wie im Betrieb. */
export function starteServerprozess(umgebung: Record<string, string>, ...argumente: string[]) {
  const prozess = spawn(process.execPath, [...argumente, 'src/main.ts'], {
    cwd: join(ARBEITSKOPIE, 'apps/server'),
    env: { ...process.env, ...umgebung },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  const ende = once(prozess, 'exit');
  return {
    ende,
    async stoppe() {
      prozess.kill();
      await ende;
    },
  };
}

/** Legt das erste Mitglied an, so wie im Betrieb. `argumente` sind `--name` und `--email`. */
export async function richteEin(datenbank: string, ...argumente: string[]): Promise<number> {
  const prozess = spawn(process.execPath, ['src/einrichten.ts', ...argumente], {
    cwd: join(ARBEITSKOPIE, 'apps/server'),
    env: { ...process.env, DATABASE_URL: datenbank },
    stdio: 'inherit',
  });
  const [status] = await once(prozess, 'exit');
  return status ?? 1;
}
