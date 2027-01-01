import { spawn } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { ARBEITSKOPIE } from './datenbank.ts';

export const APP = join(ARBEITSKOPIE, 'apps/web');

/**
 * Jeder Testprozess sucht in seinem eigenen Tausend. Sonst nimmt ein anderer den Port in dem Moment,
 * bevor der Server ihn belegt.
 */
const { TEST_PARALLEL_INDEX, VITEST_POOL_ID } = process.env;
const ersterPort = 20_000 + (Number(TEST_PARALLEL_INDEX ?? VITEST_POOL_ID ?? 0) % 12) * 1000;
const vergeben = new Set<number>();

export async function freierPort(): Promise<number> {
  while (true) {
    // Unterhalb der Ports, die das System selbst vergibt. Sonst nimmt sich ein anderer Test oder eine
    // Verbindung den Port, bevor der Server ihn belegt.
    const port = randomInt(ersterPort, ersterPort + 1000);
    if (vergeben.has(port)) continue;
    const server = createServer().listen(port, '127.0.0.1');
    const frei = await once(server, 'listening').then(
      () => true,
      (fehler: NodeJS.ErrnoException) => {
        if (fehler.code === 'EADDRINUSE') return false;
        throw fehler;
      },
    );
    if (!frei) continue;
    server.close();
    await once(server, 'close');
    vergeben.add(port);
    return port;
  }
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
