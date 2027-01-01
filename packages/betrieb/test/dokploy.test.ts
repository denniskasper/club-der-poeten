// Die Compose-Datei für Dokploy. Der zweite Teil startet sie in Docker, so wie Dokploy es tut, und
// läuft wie compose.test.ts nur auf Wunsch: BETRIEB_IN_DOCKER=1.
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as warte } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { dump, load } from 'js-yaml';
import { expect, it, onTestFinished } from 'vitest';
import { ordner } from './hilfe.ts';

interface Dienst {
  image?: string;
  build?: unknown;
  ports?: unknown;
  environment?: Record<string, string>;
  volumes?: string[];
  networks?: string[] | Record<string, unknown>;
  depends_on?: Record<string, { condition: string }>;
  restart?: string;
  command?: string[];
}
interface Compose {
  services: Record<string, Dienst>;
  volumes: Record<string, unknown>;
  networks: Record<string, unknown>;
}

const ARBEITSKOPIE = fileURLToPath(new URL('../../..', import.meta.url));
const lies = async (name: string) =>
  load(await readFile(new URL(`../${name}`, import.meta.url), 'utf8')) as Compose;

it('kennt dieselben Dienste und Einstellungen wie der Betrieb ohne Dokploy', async () => {
  const eigen = await lies('compose.yaml');
  const { services } = await lies('compose.dokploy.yaml');
  const { 'sicherung-vorher': vorher, ...dienste } = services;
  expect(vorher).toBeDefined();
  // Die Datenbank ist in Dokploy ein eigener Dienst.
  const { db, ...ohneDatenbank } = eigen.services;
  expect(db).toBeDefined();
  expect(Object.keys(dienste).sort()).toEqual(Object.keys(ohneDatenbank).sort());

  /** Ohne das, was unter Dokploy anders sein muss. */
  const vergleichbar = (alle: Record<string, Dienst>) =>
    Object.fromEntries(
      Object.entries(alle).map(([name, dienst]) => {
        const { build, image, ports, networks, volumes, depends_on, ...rest } = dienst;
        // Woher die Images kommen und wie die App erreichbar ist.
        if (name === 'app') delete rest.environment;
        return [name, rest];
      }),
    );
  const mitHost = JSON.parse(
    JSON.stringify(ohneDatenbank)
      .replace('@db:5432', '@${DB_HOST:?}:5432')
      .replace('"PGHOST":"db"', '"PGHOST":"${DB_HOST:?}"'),
  ) as typeof ohneDatenbank;
  expect(vergleichbar(dienste)).toEqual(vergleichbar(mitHost));
  // Die Werte der App dürfen anders sein, fehlen darf keiner.
  expect(Object.keys(dienste.app!.environment!)).toEqual(
    expect.arrayContaining(Object.keys(eigen.services.app!.environment!)),
  );
});

it('belegt keine Ports auf dem Server und ist nur mit der App in Dokploys Netz', async () => {
  const { services, networks } = await lies('compose.dokploy.yaml');
  expect(networks['dokploy-network']).toEqual({ external: true });
  const darin = (netz: string) =>
    Object.entries(services)
      .filter(([, d]) =>
        (Array.isArray(d.networks) ? d.networks : Object.keys(d.networks!)).includes(netz),
      )
      .map(([name]) => name);
  expect(darin('dokploy-network')).toEqual(['app']);
  // Alle außer der App, denn sie steht im Netz der anderen.
  expect(networks.datenbank).toEqual({ external: true, name: 'club-der-poeten-datenbank' });
  expect(darin('datenbank').sort()).toEqual(['server', 'sicherung', 'sicherung-vorher']);
  for (const dienst of Object.values(services)) expect(dienst).not.toHaveProperty('ports');
});

it('legt alle Daten in benannte Volumes, die einen Deploy überstehen', async () => {
  const { services, volumes } = await lies('compose.dokploy.yaml');
  const quellen = Object.values(services).flatMap((d) =>
    (d.volumes ?? []).map((v) => v.split(':')[0]!),
  );
  expect([...new Set(quellen)].sort()).toEqual(['dateien', 'sicherungen']);
  expect(Object.keys(volumes).sort()).toEqual(['dateien', 'sicherungen']);
});

it('startet den Server erst nach einer gelungenen Sicherung', async () => {
  const { services } = await lies('compose.dokploy.yaml');
  const vorher = services['sicherung-vorher']!;
  expect(vorher.command).toEqual(['sichern']);
  expect(vorher.restart).toBeUndefined();
  expect(vorher.volumes).toEqual(services.sicherung!.volumes);
  expect(services.server!.depends_on).toMatchObject({
    'sicherung-vorher': { condition: 'service_completed_successfully' },
  });
});

const ausfuehren = promisify(execFile);
const PROJEKT = 'cdp-dokploy-probe';
const NETZ = 'dokploy-network';
const DATENBANK_NETZ = 'club-der-poeten-datenbank';
const DATENBANK = `${PROJEKT}-datenbank`;

it.runIf(process.env.BETRIEB_IN_DOCKER)(
  'sichert unter Dokploy vor jedem Deploy und startet sonst nicht',
  { timeout: 900_000 },
  async () => {
    const ort = await ordner();
    const kopie = join(ort, 'app');
    await cp(ARBEITSKOPIE, kopie, {
      recursive: true,
      filter: (pfad) => !/\/(node_modules|dist|\.git)$/.test(pfad),
    });
    const geheim = randomBytes(16).toString('hex');
    await writeFile(join(kopie, 'packages/betrieb/.env'), `DB_PASSWORT='${geheim}'\n`);

    const docker = async (argumente: string[], cwd = ort) => {
      const { stdout } = await ausfuehren('docker', argumente, {
        cwd,
        maxBuffer: 64 * 1024 * 1024,
      });
      return stdout.trim();
    };
    const image = (teil: string, fassung: string) => `${PROJEKT}-${teil}:${fassung}`;
    const VERSION = '47.11.0';
    const baue = async (fassung: string) => {
      for (const teil of ['app', 'server', 'sicherung'])
        await docker(
          [
            ...['build', '--file', 'packages/betrieb/Dockerfile', '--target', teil],
            ...['--build-arg', `FASSUNG=${fassung}`, '--build-arg', `APP_VERSION=${VERSION}`],
            ...['--tag', image(teil, fassung), '.'],
          ],
          kopie,
        );
    };

    const code = join(ort, 'code');
    /** Wie Dokploy: Ordner leeren, Datei und `.env` neu schreiben, `up` ohne `--wait`. */
    const deploye = async (fassung: string) => {
      const vorlage = await readFile(join(kopie, 'packages/betrieb/compose.dokploy.yaml'), 'utf8');
      const compose = load(
        vorlage
          .replaceAll('<FASSUNG>', fassung)
          .replaceAll(/<IMAGE_([A-Z]+)>/g, (_, teil: string) => image(teil.toLowerCase(), fassung)),
      );
      await rm(code, { recursive: true, force: true });
      await mkdir(code);
      await writeFile(join(code, 'docker-compose.yml'), dump(compose, { noRefs: true }));
      await writeFile(
        join(code, '.env'),
        `DB_HOST=${DATENBANK}
DB_PASSWORT=${geheim}
MAIL_URL=smtp://club:${geheim}@127.0.0.1:1
MAIL_VON=club@example.org
`,
      );
      const befehl = `compose -p ${PROJEKT} --env-file .env -f docker-compose.yml up -d --build --remove-orphans`;
      return docker(befehl.split(' '), code);
    };
    const compose = (...argumente: string[]) => docker(['compose', '-p', PROJEKT, ...argumente]);
    const sicherungen = async () =>
      (await compose('exec', '-T', 'sicherung', 'ls', '/sicherungen')).split('\n');
    /** Fragt wie Traefik: aus Dokploys Netz, an Port 80 der App. */
    const zustand = async () =>
      JSON.parse(
        await docker([
          ...['run', '--rm', '--network', NETZ, image('server', 'eins'), 'node', '-e'],
          "fetch('http://app/api/zustand').then((a) => a.text()).then(console.log)",
        ]),
      ) as unknown;
    /** Fordert nacheinander Codes an und gibt den Status dazu. `absender` schreibt sonst Traefik. */
    const fordereAn = async (absender: string[]) =>
      JSON.parse(
        await docker([
          ...['run', '--rm', '--network', NETZ, image('server', 'eins'), 'node', '-e'],
          `(async () => {
            const status = [];
            for (const [i, von] of ${JSON.stringify(absender)}.entries()) {
              const antwort = await fetch('http://app/api/anmeldung', {
                method: 'POST',
                headers: { 'content-type': 'application/json', 'x-forwarded-for': von },
                body: JSON.stringify({ email: 'fremd' + i + '@example.org' }),
              });
              status.push(antwort.status);
            }
            console.log(JSON.stringify(status));
          })()`,
        ]),
      ) as number[];
    const laufende = async () =>
      (await compose('ps', '--services', '--status', 'running')).split('\n');

    const lege = (...argumente: string[]) =>
      docker(['network', 'create', ...argumente]).then(
        () => true,
        () => false,
      );
    const eigenesNetz = await lege(NETZ);
    const eigenesDatenbanknetz = await lege('--internal', DATENBANK_NETZ);
    onTestFinished(async () => {
      await compose('down', '--volumes', '--remove-orphans');
      await docker(['rm', '--force', '--volumes', DATENBANK]);
      if (eigenesNetz) await docker(['network', 'rm', NETZ]);
      if (eigenesDatenbanknetz) await docker(['network', 'rm', DATENBANK_NETZ]);
      const images = ['eins', 'zwei'].flatMap((f) =>
        ['app', 'server', 'sicherung'].map((teil) => image(teil, f)),
      );
      await docker(['image', 'rm', '--force', ...images]);
    }, 120_000);

    // In Dokploy ein eigener Dienst.
    await docker([
      ...['run', '--detach', '--name', DATENBANK, '--network', DATENBANK_NETZ],
      ...['--env', 'POSTGRES_USER=cdp', '--env', `POSTGRES_PASSWORD=${geheim}`, 'postgres:18'],
    ]);

    await baue('eins');
    // Die Einstellungen liegen beim Bau daneben und dürfen in keinem Image landen.
    const funde = await docker([
      ...['run', '--rm', image('server', 'eins'), 'sh', '-c'],
      "find /app -name node_modules -prune -o \\( -name '.env*' -o -name .git \\) -print",
    ]);
    expect(funde).toBe('');
    // Die Version vom Bau steckt in der App. Findet grep nichts, scheitert der Befehl.
    await docker(['run', '--rm', image('app', 'eins'), 'grep', '-rqF', VERSION, '/srv/assets']);

    await deploye('eins');
    await expect
      .poll(() => zustand().catch(String), { timeout: 60_000, interval: 2000 })
      .toMatchObject({ fassung: 'eins' });
    const erste = await sicherungen();
    expect(erste.length).toBeGreaterThan(0);

    // Hinter Traefik zählt der Besucher. Was er selbst in die Kopfzeile schreibt, steht davor.
    const gefaelscht = Array.from({ length: 21 }, (_, i) => `198.51.100.${i}, 203.0.113.7`);
    const status = await fordereAn([...gefaelscht, '203.0.113.8']);
    expect(status).toEqual([...Array<number>(20).fill(200), 429, 200]);

    await baue('zwei');
    // Startet die Datenbank gerade neu, wartet der Deploy auf sie.
    await docker(['stop', DATENBANK]);
    await Promise.all([deploye('zwei'), warte(5000).then(() => docker(['start', DATENBANK]))]);
    await expect
      .poll(() => zustand().catch(String), { timeout: 60_000, interval: 2000 })
      .toMatchObject({ fassung: 'zwei' });
    const zweite = await sicherungen();
    expect(zweite).toEqual(expect.arrayContaining(erste));
    expect(zweite.length).toBeGreaterThan(erste.length);

    // Lässt sich nichts sichern, meldet Compose einen Fehler, und die neue Fassung startet nicht.
    const sperre = '/sicherungen/.sperre';
    await compose('exec', '-T', 'sicherung', 'sh', '-c', `rm ${sperre} && mkdir ${sperre}`);
    await expect(deploye('eins')).rejects.toThrow(/sicherung-vorher/);
    expect(await laufende()).not.toContain('server');

    // Ist die Ursache behoben, genügt derselbe Deploy noch einmal.
    await compose('exec', '-T', 'sicherung', 'rmdir', sperre);
    await deploye('eins');
    expect(await laufende()).toContain('server');
  },
);
