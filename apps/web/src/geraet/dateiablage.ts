import { neuesFach } from './fach';

/**
 * Fotos und Aufnahmen ungesendeter Nachrichten, verschlüsselt wie für den Server. In `localStorage`
 * ist für sie kein Platz. Die Datenbank ist eine eigene, damit die der Schlüssel bleibt, wie sie ist.
 * Ihr Fach heißt weiter `fotos`, denn auf manchen Geräten liegt darin schon etwas.
 */
const mitFach = neuesFach('club-der-poeten-ungesendet', 'fotos');

export const dateiablage = {
  kennungen: () => mitFach('readonly', (fach) => fach.getAllKeys()) as Promise<string[]>,
  lies: (id: string) =>
    mitFach<Uint8Array<ArrayBuffer> | undefined>('readonly', (fach) => fach.get(id)),
  bewahre: (id: string, geheim: Uint8Array) => mitFach('readwrite', (fach) => fach.put(geheim, id)),
  vergiss: (id: string) => mitFach('readwrite', (fach) => fach.delete(id)),
  leere: () => mitFach('readwrite', (fach) => fach.clear()),
};
