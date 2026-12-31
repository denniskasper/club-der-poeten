// Der Service Worker. Er öffnet die App auch ohne Netz.
//
// Er speichert nur die Dateien der App, die beim Bauen feststehen. Was der Server unter `/api`
// antwortet, geht an ihm vorbei. So liegt hier nie etwas von der Gruppe, auch nichts Entschlüsseltes.

export {};
declare const self: ServiceWorkerGlobalScope;
/** Setzt `vite.config.ts` beim Bauen ein. Ändert sich die App, ändert sich der Name. */
declare const __CACHE__: string;
declare const __DATEIEN__: string[];

const CACHE = __CACHE__;
const DATEIEN = __DATEIEN__;

self.addEventListener('install', (e) => {
  // Offene Seiten laufen mit ihrer Version weiter und laden selbst neu, siehe `app/version.ts`.
  void self.skipWaiting();
  e.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(DATEIEN.map((d) => new Request(d, { cache: 'reload' })))),
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    (async () => {
      const alle = (await caches.keys()).filter((name) => name.startsWith('app-'));
      // Die Version davor bleibt für Seiten, die noch mit ihr laufen.
      const alte = alle.filter((name) => name !== CACHE).slice(0, -1);
      await Promise.all(alte.map((name) => caches.delete(name)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (e) => {
  const { method, mode, url } = e.request;
  const { origin, pathname } = new URL(url);
  if (method !== 'GET' || origin !== location.origin || pathname.startsWith('/api/')) return;
  // Jede Adresse der App ist dieselbe Seite, und zwar die zu diesem Service Worker passende.
  if (mode === 'navigate')
    e.respondWith(
      caches
        .open(CACHE)
        .then((cache) => cache.match('/'))
        .then((seite) => seite ?? fetch(e.request)),
    );
  else if (DATEIEN.includes(pathname) || pathname.startsWith('/assets/'))
    e.respondWith(caches.match(pathname).then((datei) => datei ?? fetch(e.request)));
});
