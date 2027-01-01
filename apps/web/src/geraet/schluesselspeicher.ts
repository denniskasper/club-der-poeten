import type { Gruppenschluessel } from '@cdp/regeln/verschluesselung';
import { neuesFach } from './fach';

/** Wo dieses Gerät seine Schlüssel aufbewahrt. Native Apps bekommen hier später ihre eigene Lösung. */
export interface Schluesselspeicher {
  alle(): Promise<Gruppenschluessel[]>;
  /** Ersetzt einen vorhandenen mit derselben Version. Danach übersteht er auch einen Absturz. */
  bewahre(schluessel: Gruppenschluessel): Promise<void>;
}

const mitFach = neuesFach('club-der-poeten', 'schluessel', { keyPath: 'version' });

export const schluesselspeicher: Schluesselspeicher = {
  alle: () => mitFach<Gruppenschluessel[]>('readonly', (fach) => fach.getAll()),
  async bewahre(schluessel) {
    await mitFach('readwrite', (fach) => fach.put(schluessel));
    // Sonst darf der Browser den Speicher leeren, wenn der Platz knapp wird.
    void navigator.storage?.persist?.().catch(() => {});
  },
};
