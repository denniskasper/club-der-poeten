// Prüft die Reihenfolge in betrieb.sh. Statt Docker und Git laufen Attrappen, die nur mitschreiben.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chmod, copyFile, readFile, writeFile } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it as basis } from 'vitest';
import { ordner } from './hilfe.ts';

const it = basis.skipIf(process.platform === 'win32');
const SKRIPT = fileURLToPath(new URL('../betrieb.sh', import.meta.url));

/** Führt betrieb.sh aus. `beimSichern` läuft anstelle der Sicherung. */
async function betrieb(argumente: string[], beimSichern = 'true') {
  const ort = await ordner();
  await copyFile(SKRIPT, join(ort, 'betrieb.sh'));
  const attrappe = async (name: string, inhalt: string) => {
    await writeFile(join(ort, name), `#!/usr/bin/env bash\n${inhalt}\n`);
    await chmod(join(ort, name), 0o755);
  };
  await attrappe('git', 'echo "git $*" >>aufrufe');
  await attrappe(
    'docker',
    `shift
echo "$*" >>aufrufe
if [ "$*" = 'run --rm -T sicherung sichern' ]; then ${beimSichern}; fi`,
  );
  const prozess = spawn(join(ort, 'betrieb.sh'), argumente, {
    env: { ...process.env, PATH: ort + delimiter + process.env.PATH },
    stdio: 'ignore',
  });
  const [code, signal] = await once(prozess, 'exit');
  const aufrufe = (await readFile(join(ort, 'aufrufe'), 'utf8')).trim().split('\n');
  return { gelungen: code === 0 && !signal, aufrufe };
}

const HOLEN = ['git pull --ff-only', 'pull db', 'build --pull'];
const ANHALTEN = ['build', 'up --detach --wait db', 'stop server sicherung'];
const SICHERN = 'run --rm -T sicherung sichern';
const STARTEN = 'up --detach --wait';
const WEITER = 'start server sicherung';

it('sichert beim Aktualisieren, bevor die neue Fassung startet und migriert', async () => {
  const { gelungen, aufrufe } = await betrieb(['aktualisieren']);
  expect(gelungen).toBe(true);
  expect(aufrufe).toEqual([...HOLEN, ...ANHALTEN, SICHERN, STARTEN]);
});

it.each([
  ['scheitert', 'exit 1'],
  ['abgebrochen wird', 'kill -HUP $PPID'],
])('lässt die bisherige Fassung weiterlaufen, wenn das Sichern %s', async (_, beimSichern) => {
  const { gelungen, aufrufe } = await betrieb(['aktualisieren'], beimSichern);
  expect(gelungen).toBe(false);
  expect(aufrufe).toEqual([...HOLEN, ...ANHALTEN, SICHERN, WEITER]);
});

it('stellt nur wieder her, wenn der jetzige Stand gesichert ist', async () => {
  const name = '2030-01-31T00-00-00Z';
  expect((await betrieb(['wiederherstellen', name])).aufrufe).toEqual([
    ...ANHALTEN,
    SICHERN,
    `run --rm -T sicherung wiederherstellen ${name}`,
    STARTEN,
  ]);
  expect((await betrieb(['wiederherstellen', name], 'exit 1')).aufrufe).toEqual([
    ...ANHALTEN,
    SICHERN,
    WEITER,
  ]);
});
