import { useSyncExternalStore } from 'react';
import { zeitIso } from '@cdp/regeln/datum';
import type { MitgliedId, Nachricht, Termin, Sprache } from '@cdp/regeln/typen';

// Platzhalter für den Server: anfangs leer, und nach dem Neuladen ist alles weg. Jeder Bereich
// ersetzt seinen Teil durch Anfragen an den Server, bevor er in `bereiche.ts` sichtbar wird.
// Termine lädt schon `termine.ts`, ihre Kommentare `kommentare.ts`, Ausgaben `ausgaben.ts` und
// Zahlungen `zahlungen.ts`.
interface Zustand {
  termine: Termin[];
  nachrichten: Nachricht[];
  gelesenBis: Record<MitgliedId, string>;
}

let zustand: Zustand = {
  termine: [],
  nachrichten: [],
  gelesenBis: {},
};
const hoerer = new Set<() => void>();

function setze(neu: Zustand) {
  zustand = neu;
  hoerer.forEach((h) => h());
}

export function useZustand(): Zustand {
  return useSyncExternalStore(
    (h) => {
      hoerer.add(h);
      return () => hoerer.delete(h);
    },
    () => zustand,
  );
}

export const leseZustand = () => zustand;

/** Kann der Server noch nicht, siehe `IM_GELD`. */
export const stelleInChat = (ich: MitgliedId, id: string) => sende(ich, { zahlungId: id });

export function sende(
  ich: MitgliedId,
  inhalt: {
    text?: string;
    sprache?: Sprache;
    antwortAuf?: string;
    terminId?: string;
    zahlungId?: string;
  },
) {
  const id = `n${crypto.randomUUID()}`;
  // Wer von anderswo etwas in den Chat stellt, hat Ungelesenes damit noch nicht gelesen.
  const allesGelesen = zustand.gelesenBis[ich] === zustand.nachrichten.at(-1)?.id;
  setze({
    ...zustand,
    nachrichten: [
      ...zustand.nachrichten,
      { id, von: ich, zeit: zeitIso(new Date()), reaktionen: {}, ...inhalt },
    ],
    gelesenBis: allesGelesen ? { ...zustand.gelesenBis, [ich]: id } : zustand.gelesenBis,
  });
}

export function allesGelesen(ich: MitgliedId) {
  const letzte = zustand.nachrichten.at(-1)?.id;
  if (letzte && zustand.gelesenBis[ich] !== letzte) {
    setze({ ...zustand, gelesenBis: { ...zustand.gelesenBis, [ich]: letzte } });
  }
}

export function ungelesene(z: Zustand, ich: MitgliedId) {
  const bis = z.nachrichten.findIndex((n) => n.id === z.gelesenBis[ich]);
  return z.nachrichten.slice(bis + 1).filter((n) => n.von !== ich);
}
