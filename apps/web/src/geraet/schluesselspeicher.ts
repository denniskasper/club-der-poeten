import { neuesPaar, type Paar } from '@cdp/regeln/schluesselwechsel';
import type { Gruppenschluessel } from '@cdp/regeln/verschluesselung';
import { neuesFach } from './fach';

/** Wo dieses Gerät seine Schlüssel aufbewahrt. Native Apps bekommen hier später ihre eigene Lösung. */
export interface Schluesselspeicher {
  alle(): Promise<Gruppenschluessel[]>;
  /** Ersetzt einen vorhandenen mit derselben Version. Danach übersteht er auch einen Absturz. */
  bewahre(schluessel: Gruppenschluessel): Promise<void>;
  /** Damit bekommt nur dieses Gerät neue Schlüssel. Entsteht beim ersten Mal und bleibt dann. */
  paar(): Promise<Paar>;
  /** Danach lässt sich hier nichts mehr lesen. */
  leere(): Promise<void>;
}

// Getrennte Datenbanken, damit auch ein Tab mit einer älteren Version der App seine noch öffnen kann.
const mitSchluesseln = neuesFach('club-der-poeten', 'schluessel', { keyPath: 'version' });
const mitPaar = neuesFach('club-der-poeten-geraet', 'paar');

export const schluesselspeicher: Schluesselspeicher = {
  alle: () => mitSchluesseln<Gruppenschluessel[]>('readonly', (fach) => fach.getAll()),
  async bewahre(schluessel) {
    await mitSchluesseln('readwrite', (fach) => fach.put(schluessel));
    // Sonst darf der Browser den Speicher leeren, wenn der Platz knapp wird.
    void navigator.storage?.persist?.().catch(() => {});
  },
  async paar() {
    const vorhandenes = await mitPaar<Paar | undefined>('readonly', (fach) => fach.get('eigenes'));
    if (vorhandenes) return vorhandenes;
    const neues = await neuesPaar();
    await mitPaar('readwrite', (fach) => fach.put(neues, 'eigenes'));
    return neues;
  },
  async leere() {
    for (const mitFach of [mitSchluesseln, mitPaar])
      await mitFach('readwrite', (fach) => fach.clear());
  },
};
