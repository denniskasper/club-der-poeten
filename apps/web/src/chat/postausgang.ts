import { zeitIso } from '@cdp/regeln/datum';
import {
  stelleImChat,
  type GesendeteNachricht,
  type Nachrichteninhalt,
  type Verschluesselt,
} from '@cdp/regeln/schnittstelle';
import type { MitgliedId, Nachricht } from '@cdp/regeln/typen';
import { entschluessle, verschluessle } from '@cdp/regeln/verschluesselung';
import { useEffect, useSyncExternalStore } from 'react';
import { schluesselspeicher } from '@/geraet/schluesselspeicher';
import { sende, zeitgrenze } from '@/server/anfrage';
import { aktuellerSchluessel } from '@/server/schluessel';
import { nimmAuf } from './nachrichten';

// Eigene Nachrichten, die der Server noch nicht bestätigt hat. Sie überstehen auch das Schließen der
// App. Auf dem Gerät liegen sie verschlüsselt, so wie sie der Server bekommt.

export interface Ungesendet {
  nachricht: Nachricht;
  /** Wann sie geschrieben wurde, in Millisekunden. */
  um: number;
  gescheitert: boolean;
}

/** So liegt sie auf dem Gerät. Der Inhalt lässt sich nur zusammen mit `antwortAuf` entschlüsseln. */
interface Abgelegt {
  um: number;
  inhalt: Verschluesselt;
  antwortAuf?: string;
}

let liste: Ungesendet[] = [];
const hoerer = new Set<() => void>();
function setze(neu: Ungesendet[]) {
  liste = neu;
  hoerer.forEach((h) => h());
}

const fach = (ich: MitgliedId, id = '') => `ungesendet/${ich}/${id}`;

function vergiss(ids: string[]) {
  const weg = liste.filter((u) => ids.includes(u.nachricht.id));
  if (!weg.length) return;
  for (const { nachricht } of weg) localStorage.removeItem(fach(nachricht.von, nachricht.id));
  setze(liste.filter((u) => !weg.includes(u)));
}

const setzeGescheitert = (id: string, gescheitert: boolean) =>
  setze(liste.map((u) => (u.nachricht.id === id ? { ...u, gescheitert } : u)));

/** Eine nach der anderen, damit die Reihenfolge stimmt. */
let schlange: Promise<void> = Promise.resolve();

async function versuche({ nachricht: { id, von, text = '', antwortAuf }, um }: Ungesendet) {
  const verschluesselt = async () => {
    const stelle = stelleImChat(id, von, antwortAuf);
    const inhalt = await verschluessle(aktuellerSchluessel(), stelle, {
      text,
    } satisfies Nachrichteninhalt);
    try {
      localStorage.setItem(
        fach(von, id),
        JSON.stringify({ um, inhalt, antwortAuf } satisfies Abgelegt),
      );
    } catch {
      // Kein Platz. Dann übersteht sie nur das Schließen der App nicht.
    }
    return inhalt;
  };
  // Verschlüsselt und aufbewahrt wird sofort, auch wenn davor noch andere warten.
  const bereit = Promise.all([verschluesselt(), schlange]);
  const gesendet = bereit.then(([inhalt]) =>
    // Mit derselben `id` kommt sie nur einmal an, auch wenn beim ersten Mal die Antwort fehlte.
    sende<GesendeteNachricht>(
      'POST',
      '/nachrichten',
      { id, inhalt, antwortAuf },
      { signal: zeitgrenze() },
    ),
  );
  schlange = gesendet.then(
    () => {},
    () => {},
  );
  try {
    await nimmAuf(await gesendet);
    vergiss([id]);
    // Stand sie schon vorher im Verlauf, ist sie aus der Liste verschwunden, aber neu abgelegt.
    localStorage.removeItem(fach(von, id));
  } catch {
    setzeGescheitert(id, true);
  }
}

export function sendeText(ich: MitgliedId, text: string, antwortAuf?: string) {
  const um = Date.now();
  const zeit = zeitIso(new Date(um));
  const nachricht = { id: crypto.randomUUID(), von: ich, zeit, text, antwortAuf, reaktionen: {} };
  const neu = { nachricht, um, gescheitert: false };
  setze([...liste, neu]);
  void versuche(neu);
}

export function sendeErneut(id: string) {
  const eintrag = liste.find((u) => u.nachricht.id === id);
  if (!eintrag?.gescheitert) return;
  setzeGescheitert(id, false);
  void versuche(eintrag);
}

/** Ob eine Nachricht beim Neuladen verloren ginge, weil auf dem Gerät kein Platz für sie war. */
export const nichtAufbewahrt = () =>
  liste.some(({ nachricht: { id, von } }) => localStorage.getItem(fach(von, id)) === null);

export const verwirf = (id: string) => vergiss([id]);

/** Holt, was beim letzten Mal liegen blieb. */
async function ladeLiegengebliebene(ich: MitgliedId) {
  const schluessel = await schluesselspeicher.alle();
  const kennungen = Object.keys(localStorage)
    .filter((name) => name.startsWith(fach(ich)))
    .map((name) => name.slice(fach(ich).length));
  const gelesen = await Promise.all(
    kennungen.map(async (id): Promise<Ungesendet | undefined> => {
      try {
        const abgelegt = JSON.parse(localStorage.getItem(fach(ich, id))!) as Abgelegt;
        const { um, inhalt, antwortAuf } = abgelegt;
        const passender = schluessel.find((s) => s.version === inhalt.version)!;
        const stelle = stelleImChat(id, ich, antwortAuf);
        const { text } = await entschluessle<Nachrichteninhalt>(passender, stelle, inhalt);
        const zeit = zeitIso(new Date(um));
        const nachricht = { id, von: ich, zeit, text, antwortAuf, reaktionen: {} };
        return { nachricht, um, gescheitert: true };
      } catch {
        return undefined;
      }
    }),
  );
  const neue = gelesen.filter(
    (u) => u && !liste.some(({ nachricht }) => nachricht.id === u.nachricht.id),
  ) as Ungesendet[];
  if (neue.length) setze([...liste, ...neue].sort((a, b) => a.um - b.um));
}

/** Was noch nicht im Verlauf steht. Ist eine Nachricht doch angekommen, verschwindet sie hier. */
export function useUngesendete(ich: MitgliedId, nachrichten: Nachricht[]): Ungesendet[] {
  const alle = useSyncExternalStore(
    (h) => {
      hoerer.add(h);
      return () => hoerer.delete(h);
    },
    () => liste,
  );
  useEffect(() => {
    void ladeLiegengebliebene(ich);
    // In einem anderen Tab gesendet oder verworfen.
    const beiAenderung = ({ key, newValue }: StorageEvent) => {
      if (key?.startsWith(fach(ich)) && newValue === null) vergiss([key.slice(fach(ich).length)]);
    };
    addEventListener('storage', beiAenderung);
    return () => removeEventListener('storage', beiAenderung);
  }, [ich]);

  const angekommen = alle
    .map((u) => u.nachricht.id)
    .filter((id) => nachrichten.some((n) => n.id === id));
  useEffect(() => vergiss(angekommen), [angekommen.join()]);
  return alle.filter(({ nachricht: { id, von } }) => von === ich && !angekommen.includes(id));
}
