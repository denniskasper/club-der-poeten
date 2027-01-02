import {
  createRootRoute,
  createRoute,
  createRouter,
  Navigate,
  redirect,
  RouterProvider,
} from '@tanstack/react-router';
import { QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Aendern } from './app/Aendern';
import { AusgabeNeu } from './app/AusgabeNeu';
import { SICHTBAR } from './app/bereiche';
import { Chat } from './app/Chat';
import { Einladen } from './app/Einladen';
import { Einlass } from './app/Einlass';
import { Geld } from './app/Geld';
import { Geraet } from './app/Geraet';
import { Beitreten } from './app/Beitreten';
import { Installieren } from './app/Installieren';
import { Neu } from './app/Neu';
import { Profil } from './app/Profil';
import { Start } from './app/Start';
import { TerminSeite } from './app/TerminSeite';
import { starteVersionswechsel } from './app/version';
import { Wiederherstellung } from './app/Wiederherstellung';
import { abfragen } from './server/anfrage';
import './styles.css';

/** Führt zum Start, solange der Bereich noch nicht mit dem Server verbunden ist. */
const nurWenn = (bereich: keyof typeof SICHTBAR) => () => {
  if (!SICHTBAR[bereich]) throw redirect({ to: '/', replace: true });
};

const wurzel = createRootRoute({
  component: Einlass,
  notFoundComponent: () => <Navigate to="/" replace />,
});
const termin = createRoute({
  getParentRoute: () => wurzel,
  path: '/termin/$id',
  beforeLoad: nurWenn('termine'),
  component: function Termin() {
    return <TerminSeite id={termin.useParams().id} />;
  },
});
const aendern = createRoute({
  getParentRoute: () => wurzel,
  path: '/termin/$id/aendern',
  beforeLoad: nurWenn('termine'),
  component: function TerminAendern() {
    return <Aendern id={aendern.useParams().id} />;
  },
});
const ausgabe = createRoute({
  getParentRoute: () => wurzel,
  path: '/ausgabe',
  beforeLoad: nurWenn('geld'),
  validateSearch: (suche: Record<string, unknown>): { termin?: string } =>
    typeof suche.termin === 'string' ? { termin: suche.termin } : {},
  component: function Ausgabe() {
    return <AusgabeNeu terminId={ausgabe.useSearch().termin} />;
  },
});
const geraet = createRoute({
  getParentRoute: () => wurzel,
  path: '/geraet',
  beforeLoad: nurWenn('geraet'),
  validateSearch: ({ fuer }: Record<string, unknown>): { fuer?: 'mich' | 'mitglied' } =>
    fuer === 'mich' || fuer === 'mitglied' ? { fuer } : {},
  component: function GeraetHinzufuegen() {
    return <Geraet fuer={geraet.useSearch().fuer} />;
  },
});
const router = createRouter({
  routeTree: wurzel.addChildren([
    createRoute({
      getParentRoute: () => wurzel,
      path: '/',
      component: Start,
    }),
    createRoute({
      getParentRoute: () => wurzel,
      path: '/chat',
      beforeLoad: nurWenn('chat'),
      component: Chat,
    }),
    termin,
    aendern,
    ausgabe,
    createRoute({
      getParentRoute: () => wurzel,
      path: '/geld',
      beforeLoad: nurWenn('geld'),
      component: Geld,
    }),
    createRoute({
      getParentRoute: () => wurzel,
      path: '/neu',
      beforeLoad: nurWenn('termine'),
      component: Neu,
    }),
    createRoute({
      getParentRoute: () => wurzel,
      path: '/profil',
      beforeLoad: nurWenn('profil'),
      component: Profil,
    }),
    createRoute({
      getParentRoute: () => wurzel,
      path: '/einladen',
      beforeLoad: nurWenn('profil'),
      component: Einladen,
    }),
    createRoute({ getParentRoute: () => wurzel, path: '/einladung', component: Beitreten }),
    createRoute({
      getParentRoute: () => wurzel,
      path: '/installieren',
      component: Installieren,
    }),
    geraet,
    createRoute({
      getParentRoute: () => wurzel,
      path: '/wiederherstellung',
      beforeLoad: nurWenn('geraet'),
      component: Wiederherstellung,
    }),
  ]),
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

if (import.meta.env.PROD) router.subscribe('onResolved', starteVersionswechsel());

// Der Service Worker sagt, welche Push-Nachricht jemand angetippt hat.
navigator.serviceWorker?.addEventListener('message', ({ data }: MessageEvent) => {
  if (typeof data?.oeffne !== 'string') return;
  // Im Schlaf hat die App nichts mitbekommen. Sonst hieße es, den neuen Termin gebe es nicht mehr.
  void abfragen.invalidateQueries();
  router.history.push(data.oeffne);
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={abfragen}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
