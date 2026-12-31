// Bringt Fassungen auf einen nachgebauten Server. Dokploy und die Registry antworten hier so, wie es
// ihr Quelltext und ihre Doku beschreiben (Dokploy 0.32, OCI Distribution).
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { load } from 'js-yaml';
import { expect, it, onTestFinished } from 'vitest';
import { ordner } from './hilfe.ts';

const ausfuehren = promisify(execFile);
const SKRIPT = fileURLToPath(new URL('../deploy.ts', import.meta.url));
const SCHLUESSEL = 'dokploy-geheim';
const DB_GEHEIM = 'db-geheim';
const VORLAGE = `x-fassung: '<FASSUNG>'
services:
  app: { image: '<IMAGE_APP>' }
  server: { image: '<IMAGE_SERVER>' }
  sicherung: { image: '<IMAGE_SICHERUNG>' }
`;

/** Ein Repo mit drei Fassungen auf main, die älteste zuerst, und einer auf einem anderen Zweig. */
async function repo() {
  const ort = await ordner();
  const git = async (...argumente: string[]) =>
    (await ausfuehren('git', argumente, { cwd: ort })).stdout.trim();
  await git('init', '--quiet', '--initial-branch=main');
  await git('config', 'user.name', 'Merle');
  await git('config', 'user.email', 'merle@example.org');
  await mkdir(join(ort, 'packages/betrieb'), { recursive: true });
  const committe = async (stand: string) => {
    await writeFile(join(ort, 'packages/betrieb/compose.dokploy.yaml'), `# ${stand}\n${VORLAGE}`);
    await git('add', '.');
    await git('commit', '--quiet', '--message', stand);
    return git('rev-parse', 'HEAD');
  };
  const fassungen = [await committe('eins'), await committe('zwei'), await committe('drei')];
  await git('switch', '--quiet', '--create', 'anderswo', 'HEAD~1');
  const fremd = await committe('fremd');
  await git('switch', '--quiet', 'main');
  return { ort, fassungen: fassungen as [string, string, string], fremd };
}

async function lausche(
  antworte: (anfrage: IncomingMessage) => Promise<[number, unknown, object?]>,
) {
  const server = createServer(async (anfrage, antwort) => {
    const [status, inhalt, kopf] = await antworte(anfrage);
    if (status === 0) return; // antwortet nie
    antwort.writeHead(status, { 'content-type': 'application/json', ...kopf });
    antwort.end(anfrage.method === 'HEAD' ? undefined : JSON.stringify(inhalt));
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  onTestFinished(() => {
    server.close();
    server.closeAllConnections();
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

type Verlauf = 'gelingt' | 'scheitert' | 'haengt' | 'alte App' | 'antwortet nie';

/** Repo, Registry, Dokploy und App. Jede Fassung auf main hat Images, die fremde nicht. */
async function welt() {
  const { ort, fassungen, fremd } = await repo();
  const digest = (teil: string, commit: string) =>
    `sha256:${Buffer.from(teil.slice(0, 3)).toString('hex')}${commit}`.padEnd(71, '0');

  const registry = await lausche(async ({ url, headers }) => {
    if (url!.startsWith('/token?'))
      return url!.includes('scope=repository%3Agruppe%2Fclub%2F')
        ? [200, { token: 't' }]
        : [403, {}];
    if (headers.authorization !== 'Bearer t') return [401, {}];
    const [, teil, commit] = url!.match(/^\/v2\/gruppe\/club\/(\w+)\/manifests\/(\w+)$/) ?? [];
    if (!teil || !fassungen.includes(commit!)) return [404, {}];
    return [200, {}, { 'docker-content-digest': digest(teil, commit!) }];
  });

  const s = {
    verlauf: 'gelingt' as Verlauf,
    laeuft: 'unbekannt',
    /** So viele Deploys hat Dokploy angenommen. */
    deploys: 0,
    compose: {
      composeId: 'c1',
      name: 'Club',
      sourceType: 'raw',
      composeType: 'docker-compose',
      env: `DB_PASSWORT=${DB_GEHEIM}`,
      composeFile: '',
      domains: [{ host: 'club.example.org' }],
    },
  };
  const deployments: { title: string; status: string; errorMessage?: string }[] = [
    { title: 'Von Hand', status: 'error' },
  ];
  const dokploy = await lausche(async (anfrage) => {
    if (s.verlauf === 'antwortet nie') return [0, {}];
    if (anfrage.headers['x-api-key'] !== SCHLUESSEL) return [401, { message: 'Unauthorized' }];
    const { pathname, searchParams } = new URL(anfrage.url!, 'http://x');
    let text = '';
    for await (const stueck of anfrage) text += stueck;
    const eingabe = text ? JSON.parse(text) : Object.fromEntries(searchParams);
    if (eingabe.composeId !== 'c1') return [404, { message: 'Compose not found' }];
    switch (`${anfrage.method} ${pathname}`) {
      case 'GET /api/compose.one':
        return [200, s.compose];
      case 'POST /api/compose.update':
        Object.assign(s.compose, eingabe);
        return [200, s.compose];
      case 'POST /api/compose.deploy': {
        s.deploys++;
        const eintrag = { title: eingabe.title, status: 'running', errorMessage: '' };
        // Erst wartet der Auftrag, dann erscheint er, dann ist er fertig.
        setTimeout(() => deployments.unshift(eintrag), 50);
        if (s.verlauf !== 'haengt')
          setTimeout(() => {
            const gescheitert = s.verlauf === 'scheitert';
            eintrag.status = gescheitert ? 'error' : 'done';
            if (gescheitert) eintrag.errorMessage = `Protokoll mit ${DB_GEHEIM}`;
            if (s.verlauf === 'gelingt')
              s.laeuft = s.compose.composeFile.match(/^x-fassung: '(.*)'$/m)![1]!;
          }, 150);
        return [200, { success: true, message: 'Deployment queued', composeId: 'c1' }];
      }
      case 'GET /api/deployment.allByCompose':
        return [200, deployments];
    }
    return [404, {}];
  });
  const app = await lausche(async ({ url }) =>
    url === '/api/zustand' ? [200, { zeit: '', fassung: s.laeuft }] : [404, {}],
  );

  return {
    fassungen,
    fremd,
    digest,
    s,
    async bringe(commit: string, optionen: string[] = [], umgebung: Record<string, string> = {}) {
      const prozess = spawn(process.execPath, [SKRIPT, commit, ...optionen], {
        cwd: ort,
        env: {
          PATH: process.env.PATH,
          DOKPLOY_URL: dokploy,
          DOKPLOY_API_KEY: SCHLUESSEL,
          DOKPLOY_COMPOSE_ID: 'c1',
          APP_URL: app,
          REGISTRY_URL: registry,
          GITHUB_REPOSITORY: 'Gruppe/Club',
          DEPLOY_FRIST_S: '3',
          PRUEF_FRIST_S: '1',
          ANTWORT_FRIST_S: '1',
          TAKT_S: '0.05',
          ...umgebung,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let ausgabe = '';
      for (const strom of [prozess.stdout, prozess.stderr])
        strom.on('data', (stueck) => (ausgabe += stueck));
      const [code] = await once(prozess, 'close');
      // Das Protokoll ist öffentlich.
      for (const geheim of [SCHLUESSEL, DB_GEHEIM, dokploy, app, '127.0.0.1', 'example.org'])
        expect(ausgabe).not.toContain(geheim);
      return { gelungen: code === 0, ausgabe };
    },
  };
}

it('startet genau die Images dieses Commits und lässt alle anderen Einstellungen stehen', async () => {
  const { s, bringe, digest, fassungen } = await welt();
  const vorher = structuredClone(s.compose);
  const [, , neu] = fassungen;

  expect((await bringe(neu)).gelungen).toBe(true);

  expect(s.laeuft).toBe(neu);
  const { composeFile, ...uebrige } = s.compose;
  expect(uebrige).toEqual({ ...vorher, composeFile: undefined });
  const image = (teil: string) => ({
    image: `ghcr.io/gruppe/club/${teil}@${digest(teil, neu)}`,
  });
  expect(load(composeFile)).toEqual({
    'x-fassung': neu,
    services: { app: image('app'), server: image('server'), sicherung: image('sicherung') },
  });
});

it.each<[string, Verlauf, RegExp]>([
  ['einen Fehler meldet', 'scheitert', /Dokploy meldet/],
  ['zu lange braucht', 'haengt', /zu lange/],
  ['fertig ist, aber die alte Fassung läuft', 'alte App', /Prüfadresse/],
  ['nicht antwortet', 'antwortet nie', /antwortet nicht/],
])('scheitert, wenn Dokploy %s', async (_, verlauf, meldung) => {
  const { s, bringe, fassungen } = await welt();
  s.verlauf = verlauf;
  const { gelungen, ausgabe } = await bringe(fassungen[2]);
  expect(gelungen).toBe(false);
  expect(ausgabe).toMatch(meldung);
});

it('scheitert, wenn Dokploy nicht erreichbar ist oder den Schlüssel ablehnt', async () => {
  const { bringe, fassungen } = await welt();
  const weg = await bringe(fassungen[2], [], { DOKPLOY_URL: 'http://127.0.0.1:1' });
  expect(weg).toMatchObject({ gelungen: false, ausgabe: expect.stringMatching(/antwortet nicht/) });
  const falsch = await bringe(fassungen[2], [], { DOKPLOY_API_KEY: 'falsch' });
  expect(falsch).toMatchObject({ gelungen: false, ausgabe: expect.stringMatching(/401/) });
});

it('überschreibt nie einen neueren Stand, auch wenn der gescheitert ist', async () => {
  const { s, bringe, fassungen } = await welt();
  const [, mittel, neu] = fassungen;
  s.verlauf = 'scheitert';
  await bringe(neu);
  s.verlauf = 'gelingt';

  const { gelungen, ausgabe } = await bringe(mittel);
  expect(gelungen).toBe(true);
  expect(ausgabe).toMatch(/neuere/);
  expect(s.deploys).toBe(1);
  expect(s.compose.composeFile).toContain(`x-fassung: '${neu}'`);

  // Derselbe Stand noch einmal darf laufen.
  expect((await bringe(neu)).gelungen).toBe(true);
  expect(s.laeuft).toBe(neu);
});

it('startet auf Wunsch eine frühere Fassung, danach wieder die nächste neue', async () => {
  const { s, bringe, fassungen, digest } = await welt();
  const [alt, mittel, neu] = fassungen;
  await bringe(mittel);

  expect((await bringe(alt.slice(0, 7), ['--zurueck'])).gelungen).toBe(true);
  expect(s.laeuft).toBe(alt);
  expect(s.compose.composeFile).toContain(digest('server', alt));
  // Auch die Compose-Datei ist die von damals.
  expect(s.compose.composeFile).toContain('# eins');

  await bringe(neu);
  expect(s.laeuft).toBe(neu);
});

it('fasst Dokploy nicht an, wenn es den Stand nicht starten kann', async () => {
  const { s, bringe, fremd, fassungen } = await welt();
  const unveraendert = structuredClone(s);
  for (const falsch of [fremd, 'gibtsnicht', '0000000'])
    expect((await bringe(falsch, ['--zurueck'])).gelungen).toBe(false);
  expect(s).toEqual(unveraendert);

  s.compose.sourceType = 'github';
  const { gelungen, ausgabe } = await bringe(fassungen[2]);
  expect(gelungen).toBe(false);
  expect(ausgabe).toMatch(/Raw/);
  expect(s.deploys).toBe(0);
  expect(s.compose.composeFile).toBe('');
});

it('scheitert vor jeder Änderung, wenn ein Image fehlt', async () => {
  const { s, bringe, fassungen } = await welt();
  const { gelungen, ausgabe } = await bringe(fassungen[2], [], {
    GITHUB_REPOSITORY: 'gruppe/clubb',
  });
  expect(gelungen).toBe(false);
  expect(ausgabe).toMatch(/kein Image/);
  expect(s.compose.composeFile).toBe('');
});
