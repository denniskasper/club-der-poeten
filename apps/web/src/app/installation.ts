import { useSyncExternalStore } from 'react';

/** Chrome bietet damit an, die App zu installieren. In den Typen des Browsers fehlt es. */
interface Angebot extends Event {
  prompt: () => Promise<unknown>;
}

const { userAgent, maxTouchPoints } = navigator;

/** Ein iPad gibt sich als Mac aus, aber kein Mac hat einen Touchscreen. */
export const GERAET = /iPhone|iPad|iPod/.test(userAgent)
  ? 'apple'
  : /Android/.test(userAgent)
    ? 'android'
    : /Macintosh/.test(userAgent) && maxTouchPoints > 1
      ? 'apple'
      : 'computer';

/** Die App läuft gerade vom Startbildschirm, ohne Browserleiste. */
export const IN_DER_APP =
  matchMedia('(display-mode: standalone)').matches ||
  (navigator as { standalone?: boolean }).standalone === true;

// Der Browser verrät einer Webseite nicht, ob sie installiert ist. Deshalb merkt er es sich hier.
const MERKER = 'installiert';
let angebot: Angebot | undefined;
const hoerer = new Set<() => void>();
const melde = () => hoerer.forEach((h) => h());

export function merkeInstalliert(installiert: boolean) {
  if (installiert) localStorage.setItem(MERKER, 'ja');
  else localStorage.removeItem(MERKER);
  melde();
}

// Auf Android teilen sich App und Browser den Speicher.
if (IN_DER_APP) merkeInstalliert(true);

addEventListener('beforeinstallprompt', (e) => {
  // Sonst zeigt Chrome zusätzlich seinen eigenen Hinweis.
  e.preventDefault();
  angebot = e as Angebot;
  // Das kommt nur, wenn die App nicht oder nicht mehr installiert ist.
  merkeInstalliert(false);
});
addEventListener('appinstalled', () => {
  angebot = undefined;
  merkeInstalliert(true);
});

/** Jedes Angebot gilt nur einmal. */
function installiere() {
  void angebot?.prompt();
  angebot = undefined;
  melde();
}

const abonniere = (h: () => void) => {
  hoerer.add(h);
  return () => hoerer.delete(h);
};

export function useInstallation() {
  const installiert = useSyncExternalStore(abonniere, () => localStorage.getItem(MERKER) === 'ja');
  const kann = useSyncExternalStore(abonniere, () => !!angebot);
  return { installiert, installiere: kann ? installiere : undefined };
}
