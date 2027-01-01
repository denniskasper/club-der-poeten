const ergebnis = <T>(anfrage: IDBRequest<T>) =>
  new Promise<T>((fertig, fehler) => {
    anfrage.onsuccess = () => fertig(anfrage.result);
    anfrage.onerror = () => fehler(anfrage.error);
  });

/** Ein Fach in einer eigenen IndexedDB. Was darin liegt, übersteht auch einen Absturz. */
export const neuesFach =
  (datenbank: string, name: string, optionen?: IDBObjectStoreParameters) =>
  async <T>(modus: IDBTransactionMode, tu: (fach: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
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
  };
