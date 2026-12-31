import type { Gruppenschluessel } from '@cdp/regeln/verschluesselung';

/** Wo dieses Gerät seine Schlüssel aufbewahrt. Native Apps bekommen hier später ihre eigene Lösung. */
export interface Schluesselspeicher {
  alle(): Promise<Gruppenschluessel[]>;
  /** Ersetzt einen vorhandenen mit derselben Version. Danach übersteht er auch einen Absturz. */
  bewahre(schluessel: Gruppenschluessel): Promise<void>;
}

const FACH = 'schluessel';

const ergebnis = <T>(anfrage: IDBRequest<T>) =>
  new Promise<T>((fertig, fehler) => {
    anfrage.onsuccess = () => fertig(anfrage.result);
    anfrage.onerror = () => fehler(anfrage.error);
  });

async function mitFach<T>(modus: IDBTransactionMode, tu: (fach: IDBObjectStore) => IDBRequest<T>) {
  const oeffnen = indexedDB.open('club-der-poeten', 1);
  oeffnen.onupgradeneeded = () => oeffnen.result.createObjectStore(FACH, { keyPath: 'version' });
  const db = await ergebnis(oeffnen);
  try {
    const vorgang = db.transaction(FACH, modus, { durability: 'strict' });
    const gespeichert = new Promise<void>((fertig, fehler) => {
      vorgang.oncomplete = () => fertig();
      vorgang.onabort = () => fehler(vorgang.error);
    });
    const [antwort] = await Promise.all([ergebnis(tu(vorgang.objectStore(FACH))), gespeichert]);
    return antwort;
  } finally {
    db.close();
  }
}

export const schluesselspeicher: Schluesselspeicher = {
  alle: () => mitFach<Gruppenschluessel[]>('readonly', (fach) => fach.getAll()),
  async bewahre(schluessel) {
    await mitFach('readwrite', (fach) => fach.put(schluessel));
    // Sonst darf der Browser den Speicher leeren, wenn der Platz knapp wird.
    void navigator.storage?.persist?.().catch(() => {});
  },
};
