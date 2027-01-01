import type { Pushempfaenger } from '@cdp/regeln/schnittstelle';
import { GERAET, IN_DER_APP } from '@/app/installation';

/** Push-Nachrichten auf diesem Gerät. Native Apps bekommen hier später ihre eigene Lösung. */
export interface Push {
  /** Auf iPhone und iPad gibt es sie nur in der installierten App. */
  geht: () => 'ja' | 'nurInstalliert' | 'nein';
  /** Die Adresse, unter der dieses Gerät gerade erreichbar ist. Fehlt sie, zeigt es nichts an. */
  endpunkt: () => Promise<string | undefined>;
  /**
   * Fragt das Mitglied um Erlaubnis, wenn es sie noch nicht gegeben hat. Gehört direkt an den Anfang
   * eines Klicks, sonst fragt Safari nicht. `schluessel` ist der aus `Pushstand`.
   */
  schalteEin: (schluessel: string) => Promise<Pushempfaenger | 'gesperrt' | 'abgelehnt'>;
  schalteAus: () => Promise<void>;
}

async function dienst() {
  // `ready` wartet ewig, wenn es keinen Service Worker gibt, etwa mit `pnpm dev`.
  const zuLange = new Promise<never>((_, fehler) =>
    setTimeout(() => fehler(new Error('Kein Service Worker')), 10_000),
  );
  return Promise.race([navigator.serviceWorker.ready, zuLange]);
}

const abo = async () =>
  (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();

export const push: Push = {
  geht() {
    if (GERAET === 'apple' && !IN_DER_APP) return 'nurInstalliert';
    const alles = 'serviceWorker' in navigator && 'PushManager' in window;
    return alles && 'Notification' in window ? 'ja' : 'nein';
  },
  endpunkt: async () =>
    Notification.permission === 'granted' ? (await abo())?.endpoint : undefined,
  async schalteEin(schluessel) {
    const erlaubt = await Notification.requestPermission();
    if (erlaubt !== 'granted') return erlaubt === 'denied' ? 'gesperrt' : 'abgelehnt';
    const { pushManager } = await dienst();
    // Ein altes gilt vielleicht für einen anderen Schlüssel. Dann gäbe es kein neues.
    await (await pushManager.getSubscription())?.unsubscribe();
    const neu = await pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: schluessel,
    });
    const { p256dh, auth } = neu.toJSON().keys as { p256dh: string; auth: string };
    return { endpunkt: neu.endpoint, p256dh, auth };
  },
  async schalteAus() {
    await (await abo())?.unsubscribe();
  },
};
