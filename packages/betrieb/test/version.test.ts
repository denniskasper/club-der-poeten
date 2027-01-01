// Berechnet Versionen in echten Repos und führt den Schritt aus, der auf GitHub die Images baut.
import { execFile } from 'node:child_process';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { load } from 'js-yaml';
import { expect, it } from 'vitest';
import { ordner } from './hilfe.ts';

const ausfuehren = promisify(execFile);
const SKRIPT = fileURLToPath(new URL('../version.ts', import.meta.url));
const WORKFLOW = new URL('../../../.github/workflows/pruefung.yml', import.meta.url);

async function repo() {
  const ort = await ordner();
  const git = async (...argumente: string[]) =>
    (await ausfuehren('git', argumente, { cwd: ort })).stdout.trim();
  await git('init', '--quiet', '--initial-branch=main');
  await git('config', 'user.name', 'Merle');
  await git('config', 'user.email', 'merle@example.org');
  return {
    ort,
    git,
    committe: (nachricht: string) =>
      git('commit', '--quiet', '--allow-empty', '--message', nachricht),
    /** Schreibt die `package.json`, ohne zu committen. */
    async setze(inhalt: object) {
      await writeFile(join(ort, 'package.json'), JSON.stringify(inhalt));
      await git('add', 'package.json');
    },
    version: async (cwd = ort) =>
      (await ausfuehren(process.execPath, [SKRIPT], { cwd })).stdout.trim(),
  };
}

it.each([
  ['feat(chat)!: Neuer Schlüssel', '0.2.0', '2.0.0'],
  ['fix!: Neuer Schlüssel', '0.2.0', '2.0.0'],
  ['fix: Neuer Schlüssel\n\nBREAKING CHANGE: Alte Geräte neu hinzufügen', '0.2.0', '2.0.0'],
  ['feat: Fotos im Chat', '0.2.0', '1.5.0'],
  ['feat(chat): Fotos im Chat (#60)', '0.2.0', '1.5.0'],
  ['fix: Kein Blau hinter der Tastatur', '0.1.4', '1.4.3'],
  ['chore(deps): bump vite', '0.1.4', '1.4.3'],
  ['Merge pull request #29', '0.1.4', '1.4.3'],
  // Was im Text der Commits steht, aus denen ein Merge entstand, zählt nicht.
  ['fix: Fotos\n\n* feat: Fotos drehen\n\n* feat!: Fotos weg', '0.1.4', '1.4.3'],
  ['Revert "feat: Fotos im Chat"', '0.1.4', '1.4.3'],
  ['feature: Fotos im Chat', '0.1.4', '1.4.3'],
])('zählt nach %j', async (nachricht, abNull, abEins) => {
  const { setze, committe, version } = await repo();
  await setze({ version: '0.1.3' });
  await committe('feat: Von Hand');
  await committe(nachricht);
  expect(await version()).toBe(abNull);
  await setze({ version: '1.4.2' });
  await committe('feat: Wieder von Hand');
  await committe(nachricht);
  expect(await version()).toBe(abEins);
});

it('zählt der Reihe nach ab dem Commit, der die Version zuletzt geändert hat', async () => {
  const { setze, committe, version } = await repo();
  await setze({ name: 'club' });
  await committe('feat: Ohne Version');
  await expect(version()).rejects.toThrow(/version/);
  await setze({ name: 'club', version: '0.1.0' });
  await committe('feat: Version mit Herz');
  expect(await version()).toBe('0.1.0');

  await committe('fix: Eins');
  await committe('feat: Zwei');
  await committe('fix: Drei');
  // Eine andere Änderung in der Datei setzt nichts zurück.
  await setze({ name: 'club', version: '0.1.0', private: true });
  await committe('chore: Vier');
  expect(await version()).toBe('0.2.2');

  await committe('feat!: Nie von selbst eins');
  expect(await version()).toBe('0.3.0');
  await setze({ name: 'club', version: '1.0.0' });
  await committe('feat!: Fertig');
  expect(await version()).toBe('1.0.0');
});

it('zählt einen Merge einmal, egal wie viele Commits darin stecken', async () => {
  const { git, setze, committe, version } = await repo();
  await committe('chore: Anfang');
  await git('switch', '--quiet', '--create', 'herz');
  await setze({ version: '0.1.0' });
  await committe('feat: Version');
  await committe('feat: Herz');
  await git('switch', '--quiet', 'main');
  await committe('feat: Etwas anderes');
  await git('merge', '--quiet', '--no-ff', '--message', 'feat: Version mit Herz', 'herz');
  expect(await version()).toBe('0.1.0');

  await git('switch', '--quiet', '--create', 'fotos');
  await committe('feat: Fotos');
  await committe('feat: Fotos drehen');
  await git('switch', '--quiet', 'main');
  await git('merge', '--quiet', '--no-ff', '--message', 'fix: Fotos', 'fotos');
  expect(await version()).toBe('0.1.1');
});

it('rät nicht, wenn die Geschichte fehlt', async () => {
  const { ort, setze, committe, version } = await repo();
  await setze({ version: '0.1.0' });
  await committe('feat: Version');
  await committe('feat: Fotos');
  const flach = join(await ordner(), 'flach');
  await ausfuehren('git', ['clone', '--quiet', '--depth=1', `file://${ort}`, flach]);
  await expect(version(flach)).rejects.toThrow(/Geschichte/);
});

it('baut auf GitHub jedes Image mit der Version dieses Commits', async () => {
  const { jobs } = load(await readFile(WORKFLOW, 'utf8')) as {
    jobs: Record<string, { steps: { run?: string; uses?: string; with?: object }[] }>;
  };
  const { steps } = jobs.images!;
  // Ohne die ganze Geschichte ließe sich nichts zählen.
  const checkout = steps.find(({ uses }) => uses?.startsWith('actions/checkout@'))!;
  expect(checkout.with).toMatchObject({ 'fetch-depth': 0 });

  const { ort, git, setze, committe } = await repo();
  await setze({ version: '0.1.0' });
  await mkdir(join(ort, 'packages/betrieb'), { recursive: true });
  await writeFile(join(ort, 'packages/betrieb/version.ts'), await readFile(SKRIPT));
  await git('add', '.');
  await committe('feat: Version');
  await committe('feat: Fotos');
  await committe('fix: Fotos');
  const commit = await git('rev-parse', 'HEAD');

  // Ein Docker, das nur aufschreibt, womit es gerufen wird.
  const programme = await ordner();
  await writeFile(join(programme, 'docker'), '#!/bin/sh\necho "$*" >> "$AUFRUFE"\n');
  await chmod(join(programme, 'docker'), 0o755);
  const aufrufe = join(programme, 'aufrufe');
  const bauen = steps.find(({ run }) => run?.includes('docker build'))!.run!;
  await ausfuehren('bash', ['-e', '-c', bauen], {
    cwd: ort,
    env: {
      PATH: `${programme}:${process.env.PATH}`,
      AUFRUFE: aufrufe,
      GITHUB_SHA: commit,
      GITHUB_REPOSITORY: 'Gruppe/Club',
      GITHUB_SERVER_URL: 'https://github.example.org',
    },
  });
  const gebaut = (await readFile(aufrufe, 'utf8')).trim().split('\n');
  expect(gebaut).toHaveLength(3);
  for (const [i, teil] of ['app', 'server', 'sicherung'].entries()) {
    expect(gebaut[i]).toContain(`--target ${teil} `);
    expect(gebaut[i]).toContain('--build-arg APP_VERSION=0.2.1 ');
    expect(gebaut[i]).toContain(`--build-arg FASSUNG=${commit} `);
  }
});
