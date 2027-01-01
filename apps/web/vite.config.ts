import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const pfad = (relativ: string) => fileURLToPath(new URL(relativ, import.meta.url));

/** Die Version vom Bau auf GitHub, sonst der kurze Commit. Leer, wenn es hier kein Git gibt. */
function version() {
  if (process.env.APP_VERSION) return process.env.APP_VERSION;
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      cwd: pfad('.'),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return '';
  }
}

/** Sagt dem Service Worker, welche Dateien zu dieser Version der App gehören. */
const appDateien = (): Plugin => ({
  name: 'app-dateien',
  apply: 'build',
  enforce: 'post',
  generateBundle(_optionen, bundle) {
    const sw = bundle['sw.js'];
    if (sw?.type !== 'chunk') throw new Error('sw.js fehlt');
    const icon = '/favicon.svg';
    const summe = createHash('sha256').update(readFileSync(pfad(`./public${icon}`)));
    const dateien = ['/', icon];
    for (const [name, datei] of Object.entries(bundle).sort(([a], [b]) => (a < b ? -1 : 1))) {
      summe.update(name).update(datei.type === 'chunk' ? datei.code : datei.source);
      if (name !== 'sw.js' && name !== 'index.html') dateien.push(`/${name}`);
    }
    sw.code = sw.code
      .replace('__CACHE__', JSON.stringify(`app-${summe.digest('hex').slice(0, 12)}`))
      .replace('__DATEIEN__', JSON.stringify(dateien));
  },
});

export default defineConfig({
  plugins: [react(), tailwindcss(), appDateien()],
  define: { __VERSION__: JSON.stringify(version()) },
  resolve: { alias: { '@': pfad('./src') } },
  build: {
    rollupOptions: {
      input: { index: pfad('./index.html'), sw: pfad('./src/sw.ts') },
      output: {
        // Der Service Worker braucht immer dieselbe Adresse.
        entryFileNames: ({ name }) => (name === 'sw' ? 'sw.js' : 'assets/[name]-[hash].js'),
      },
    },
  },
});
