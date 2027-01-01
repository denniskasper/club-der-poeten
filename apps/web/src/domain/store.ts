import { zeitIso } from '@cdp/regeln/datum';
import type { MitgliedId, Nachricht, Termin, Sprache } from '@cdp/regeln/typen';

// Platzhalter für den Server: anfangs leer, und nach dem Neuladen ist alles weg. Jeder Bereich
// ersetzt seinen Teil durch Anfragen an den Server, bevor er in `bereiche.ts` sichtbar wird.
// Termine lädt schon `termine.ts`, ihre Kommentare `kommentare.ts`, Ausgaben `ausgaben.ts` und
// Zahlungen `zahlungen.ts`.
interface Zustand {
  termine: Termin[];
  nachrichten: Nachricht[];
}

let zustand: Zustand = {
  termine: [],
  nachrichten: [],
};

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
  zustand = {
    ...zustand,
    nachrichten: [
      ...zustand.nachrichten,
      { id, von: ich, zeit: zeitIso(new Date()), reaktionen: {}, ...inhalt },
    ],
  };
}
