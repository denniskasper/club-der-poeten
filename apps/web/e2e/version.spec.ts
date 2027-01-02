import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { APP, freierPort } from '@cdp/werkzeug/server';
import type { Page } from '@playwright/test';
import { createServer } from 'vite';
import { expect, test } from './hilfe';
import { VERSION } from './vorbereiten';

const liebe = (page: Page) => page.getByText('mit Liebe gemacht');

test('unter dem Profil stehen die Version der App und ein Herz', async ({ page }, { project }) => {
  // Was auf dem Server läuft, spielt keine Rolle.
  await page.route('**/api/zustand', (r) => r.fulfill({ json: { zeit: '', fassung: '9.9.9' } }));
  await page.goto('/');
  if (project.name === 'handy') {
    await expect(page.getByRole('navigation')).toBeVisible();
    await expect(liebe(page)).toHaveCount(0);
  }
  await page.goto('/profil');
  const version = page.getByText(VERSION);
  // Am Computer steht die Zeile nur in der Seitenleiste, nicht noch einmal auf der Profilseite.
  await expect(version).toHaveCount(1);
  await expect(liebe(page)).toHaveCount(1);
  const links = (await version.boundingBox())!;
  const herz = page.locator('svg.lucide-heart');
  await expect(herz).toHaveCSS('fill', 'rgb(211, 32, 58)');
  await expect(version).toHaveCSS('color', 'rgb(85, 97, 122)');
  await expect(version).toHaveCSS('font-size', '13px');
  await expect(version).toHaveText(`Version v${VERSION}`);
  // Ein Screenreader liest den Satz einmal, ohne das sichtbare „v“ und „mit gemacht“ daneben.
  await expect(page.getByRole('paragraph').filter({ has: version })).toMatchAriaSnapshot(
    `- paragraph: /^Version ${VERSION.replaceAll('.', '\\.')} ?mit Liebe gemacht$/`,
  );
  const rechts = (await herz.boundingBox())!;
  const darueber = (await (
    project.name === 'handy'
      ? page.getByRole('button', { name: 'Abmelden' })
      : page.getByRole('link', { name: 'Profil von Merle' })
  ).boundingBox())!;
  expect(links.y).toBeGreaterThanOrEqual(darueber.y + darueber.height);
  expect(rechts.x).toBeGreaterThan(links.x + links.width);
  // Ganz unten, mit etwas Rand.
  expect(links.y + links.height).toBeGreaterThan(page.viewportSize()!.height - 60);
  await expect(version).toBeInViewport({ ratio: 1 });
});

test('am Handy im Querformat bleibt die Zeile unter dem Abmelden', async ({ page }, {
  project,
}) => {
  test.skip(project.name !== 'handy');
  await page.setViewportSize({ width: 800, height: 360 });
  await page.goto('/profil');
  const version = page.getByText(VERSION);
  await version.scrollIntoViewIfNeeded();
  const knopf = (await page.getByRole('button', { name: 'Abmelden' }).boundingBox())!;
  expect((await version.boundingBox())!.y).toBeGreaterThan(knopf.y + knopf.height);
});

test.describe('in der Entwicklung', () => {
  /** Öffnet das Profil in derselben App aus dem Quelltext, mit dem Server dieses Tests. */
  async function entwicklung(
    page: Page,
    server: string,
    umgebung: Record<string, string>,
    pruefe: () => Promise<void>,
  ) {
    const vorher = { ...process.env };
    // Eigener Cache, denn mehrere Tests laufen zugleich. Nur innerhalb des Repos liefert Vite ihn aus.
    const cacheDir = await mkdtemp(join(APP, 'node_modules/.vite-e2e-'));
    // Der Bau vor den Tests setzt `production`, und Vite liest das auch nach dem Start noch.
    Object.assign(process.env, { NODE_ENV: 'development' }, umgebung);
    try {
      const app = await createServer({
        root: APP,
        cacheDir,
        logLevel: 'error',
        server: {
          host: '127.0.0.1',
          port: await freierPort(),
          proxy: { '/api': { target: server, ws: true } },
        },
      });
      try {
        await app.listen();
        await page.goto(`${app.resolvedUrls!.local[0]}profil`);
        // Beim ersten Öffnen übersetzt Vite alles.
        await expect(liebe(page)).toHaveCount(1, { timeout: 30_000 });
        await pruefe();
      } finally {
        await app.close();
      }
    } finally {
      process.env = vorher;
      await rm(cacheDir, { recursive: true, force: true });
    }
  }

  test('steht dort der kurze Commit', async ({ page, baseURL }) => {
    test.setTimeout(60_000);
    const commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' });
    await entwicklung(page, baseURL!, {}, () =>
      expect(page.getByText(commit.trim())).toBeVisible(),
    );
  });

  test('bleibt das Herz, wenn nichts bekannt ist', async ({ page, baseURL }) => {
    test.setTimeout(60_000);
    await entwicklung(page, baseURL!, { GIT_DIR: '/gibt-es-nicht' }, () =>
      expect(page.getByText(/^Version/)).toHaveCount(0),
    );
  });
});
