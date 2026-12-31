import {
  createRootRoute,
  createRoute,
  createRouter,
  Navigate,
  RouterProvider,
} from '@tanstack/react-router';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { AusgabeNeu } from './app/AusgabeNeu';
import { Chat } from './app/Chat';
import { Geld } from './app/Geld';
import { Neu } from './app/Neu';
import { Geraet, Profil } from './app/Profil';
import { Rahmen } from './app/Rahmen';
import { Start } from './app/Start';
import { TerminSeite } from './app/TerminSeite';
import './styles.css';

const wurzel = createRootRoute({
  component: Rahmen,
  notFoundComponent: () => <Navigate to="/" replace />,
});
const termin = createRoute({
  getParentRoute: () => wurzel,
  path: '/termin/$id',
  component: function Termin() {
    return <TerminSeite id={termin.useParams().id} />;
  },
});
const ausgabe = createRoute({
  getParentRoute: () => wurzel,
  path: '/ausgabe',
  validateSearch: (suche: Record<string, unknown>): { termin?: string } =>
    typeof suche.termin === 'string' ? { termin: suche.termin } : {},
  component: function Ausgabe() {
    return <AusgabeNeu terminId={ausgabe.useSearch().termin} />;
  },
});
const router = createRouter({
  routeTree: wurzel.addChildren([
    createRoute({ getParentRoute: () => wurzel, path: '/', component: Start }),
    createRoute({ getParentRoute: () => wurzel, path: '/chat', component: Chat }),
    termin,
    ausgabe,
    createRoute({ getParentRoute: () => wurzel, path: '/geld', component: Geld }),
    createRoute({ getParentRoute: () => wurzel, path: '/neu', component: Neu }),
    createRoute({ getParentRoute: () => wurzel, path: '/profil', component: Profil }),
    createRoute({ getParentRoute: () => wurzel, path: '/geraet', component: Geraet }),
  ]),
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);
