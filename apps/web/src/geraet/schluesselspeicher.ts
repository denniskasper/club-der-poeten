import { neuesPaar, type Paar } from '@cdp/regeln/schluesselwechsel';
import type { Gruppenschluessel } from '@cdp/regeln/verschluesselung';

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
const FAECHER = {
  schluessel: { datenbank: 'club-der-poeten', optionen: { keyPath: 'version' } },
  paar: { datenbank: 'club-der-poeten-geraet', optionen: {} },
};

const ergebnis = <T>(anfrage: IDBRequest<T>) =>
  new Promise<T>((fertig, fehler) => {
    anfrage.onsuccess = () => fertig(anfrage.result);
    anfrage.onerror = () => fehler(anfrage.error);
  });

async function mitFach<T>(
  name: keyof typeof FAECHER,
  modus: IDBTransactionMode,
  tu: (fach: IDBObjectStore) => IDBRequest<T>,
) {
  const { datenbank, optionen } = FAECHER[name];
  const oeffnen = indexedDB.open(datenbank, 1);
  oeffnen.onupgradeneeded = () => oeffnen.result.createObjectStore(name, optionen);
  const db = await ergebnis(oeffnen);
  try {
    const vorgang = db.transaction(name, modus, { durability: 'strict' });
    const gespeichert = new Promise<void>((fertig, fehler) => {
      vorgang.oncomplete = () => fertig();
      vorgang.onabort = () => fehler(vorgang.error);
    });
    const [antwort] = await Promise.all([ergebnis(tu(vorgang.objectStore(name))), gespeichert]);
    return antwort;
  } finally {
    db.close();
  }
}

export const schluesselspeicher: Schluesselspeicher = {
  alle: () => mitFach<Gruppenschluessel[]>('schluessel', 'readonly', (fach) => fach.getAll()),
  async bewahre(schluessel) {
    await mitFach('schluessel', 'readwrite', (fach) => fach.put(schluessel));
    // Sonst darf der Browser den Speicher leeren, wenn der Platz knapp wird.
    void navigator.storage?.persist?.().catch(() => {});
  },
  async paar() {
    const vorhandenes = await mitFach<Paar | undefined>('paar', 'readonly', (fach) =>
      fach.get('eigenes'),
    );
    if (vorhandenes) return vorhandenes;
    const neues = await neuesPaar();
    await mitFach('paar', 'readwrite', (fach) => fach.put(neues, 'eigenes'));
    return neues;
  },
  async leere() {
    for (const name of ['schluessel', 'paar'] as const)
      await mitFach(name, 'readwrite', (fach) => fach.clear());
  },
};
