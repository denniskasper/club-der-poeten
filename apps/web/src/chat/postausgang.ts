import { zeitIso } from '@cdp/regeln/datum';
import {
  stelleImChat,
  type Dateiverweis,
  type Fotoinhalt,
  type GesendeteNachricht,
  type Nachrichteninhalt,
  type Verschluesselt,
} from '@cdp/regeln/schnittstelle';
import type { MitgliedId, Nachricht } from '@cdp/regeln/typen';
import {
  entschluessle,
  entschluessleDatei,
  verschluessle,
  type Gruppenschluessel,
} from '@cdp/regeln/verschluesselung';
import { useEffect, useSyncExternalStore } from 'react';
import type { Bilddatei } from '@/foto';
import { fotoablage } from '@/geraet/fotoablage';
import { schluesselspeicher } from '@/geraet/schluesselspeicher';
import { sende, zeitgrenze } from '@/server/anfrage';
import { ladeHoch, packe } from '@/server/dateien';
import { aktuellerSchluessel } from '@/server/schluessel';
import { nimmAuf } from './nachrichten';

// Eigene Nachrichten, die der Server noch nicht bestätigt hat. Sie überstehen auch das Schließen der
// App. Auf dem Gerät liegen sie verschlüsselt, so wie sie der Server bekommt.

export interface Ungesendet {
  nachricht: Nachricht;
  foto?: Bilddatei;
  /** Wann sie geschrieben wurde, in Millisekunden. */
  um: number;
  gescheitert: boolean;
}

/**
 * So liegt sie auf dem Gerät, ihr Foto daneben in der `fotoablage`. Der Inhalt lässt sich nur
 * zusammen mit `antwortAuf` entschlüsseln.
 */
interface Abgelegt {
  um: number;
  inhalt: Verschluesselt;
  antwortAuf?: string;
}

let liste: Ungesendet[] = [];
let zuletzt: string | undefined;
/** Was jemand zuletzt auf diesem Gerät geschrieben hat, seit die App offen ist. */
export const zuletztGeschrieben = () => zuletzt;

const hoerer = new Set<() => void>();
function setze(neu: Ungesendet[]) {
  liste = neu;
  hoerer.forEach((h) => h());
}

const fach = (ich: MitgliedId, id = '') => `ungesendet/${ich}/${id}`;

/** Foto und Nachricht gehören zusammen. So räumt kein anderer Tab dazwischen auf. */
const gesperrt = <T>(tu: () => Promise<T>) => navigator.locks.request('ungesendet', tu);

async function bewahre(ich: MitgliedId, id: string, abgelegt: Abgelegt, foto?: Uint8Array) {
  // Zuerst das Foto: Liegt die Nachricht da, ist sie vollständig.
  if (foto) await fotoablage.bewahre(id, foto);
  localStorage.setItem(fach(ich, id), JSON.stringify(abgelegt));
}

/** Entfernt Fotos, zu denen keine Nachricht mehr da ist, auch nach einem Absturz. */
const raeumeFotosAuf = () =>
  gesperrt(async () => {
    const namen = Object.keys(localStorage).filter((name) => name.startsWith('ungesendet/'));
    for (const id of await fotoablage.kennungen())
      if (!namen.some((name) => name.endsWith(`/${id}`))) await fotoablage.vergiss(id);
  }).catch(() => {});

function vergiss(ids: string[]) {
  const weg = liste.filter((u) => ids.includes(u.nachricht.id));
  if (!weg.length) return;
  for (const { nachricht } of weg) localStorage.removeItem(fach(nachricht.von, nachricht.id));
  setze(liste.filter((u) => !weg.includes(u)));
  if (weg.some((u) => u.foto)) void raeumeFotosAuf();
}

const setzeGescheitert = (id: string, gescheitert: boolean) =>
  setze(liste.map((u) => (u.nachricht.id === id ? { ...u, gescheitert } : u)));

/** Eine nach der anderen, damit die Reihenfolge stimmt. */
let schlange: Promise<void> = Promise.resolve();

async function versuche({ nachricht, foto, um }: Ungesendet) {
  const { id, von, text = '', antwortAuf } = nachricht;
  const verschluesselt = async () => {
    const paket = foto && (await packe(id, foto.blob));
    const klar: Nachrichteninhalt = {
      text,
      ...(foto && paket && { foto: alsFotoinhalt(foto, paket.datei) }),
    };
    const stelle = stelleImChat(id, von, antwortAuf);
    const inhalt = await verschluessle(aktuellerSchluessel(), stelle, klar);
    // Ohne Platz übersteht sie nur das Schließen der App nicht.
    await gesperrt(() => bewahre(von, id, { um, inhalt, antwortAuf }, paket?.geheim)).catch(
      () => {},
    );
    return { inhalt, paket };
  };
  // Verschlüsselt und aufbewahrt wird sofort, auch wenn davor noch andere warten.
  const bereit = Promise.all([verschluesselt(), schlange]);
  const gesendet = bereit.then(async ([{ inhalt, paket }]) => {
    if (foto && paket) await ladeHoch(paket, foto.blob);
    // Mit derselben `id` kommt sie nur einmal an, auch wenn beim ersten Mal die Antwort fehlte.
    return sende<GesendeteNachricht>(
      'POST',
      '/nachrichten',
      { id, inhalt, antwortAuf, datei: paket?.datei.id },
      { signal: zeitgrenze() },
    );
  });
  schlange = gesendet.then(
    () => {},
    () => {},
  );
  try {
    await nimmAuf(await gesendet);
    vergiss([id]);
    // Stand sie schon vorher im Verlauf, ist sie aus der Liste verschwunden, aber neu abgelegt.
    localStorage.removeItem(fach(von, id));
    if (foto) void raeumeFotosAuf();
  } catch {
    setzeGescheitert(id, true);
  }
}

const alsFotoinhalt = ({ breite, hoehe }: Bilddatei, datei: Dateiverweis): Fotoinhalt => ({
  datei,
  breite,
  hoehe,
});

/** Das Foto trägt dieselbe Kennung wie die Nachricht. So gehört auch ein zweiter Versuch dazu. */
export function sendeNachricht(
  ich: MitgliedId,
  { text, foto, antwortAuf }: { text: string; foto?: Bilddatei; antwortAuf?: string },
) {
  const um = Date.now();
  const id = crypto.randomUUID();
  const nachricht: Nachricht = {
    id,
    von: ich,
    zeit: zeitIso(new Date(um)),
    text: text || undefined,
    foto:
      foto &&
      alsFotoinhalt(foto, { id, version: aktuellerSchluessel().version, typ: foto.blob.type }),
    antwortAuf,
    reaktionen: {},
  };
  const neu = { nachricht, foto, um, gescheitert: false };
  zuletzt = id;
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

async function liesFoto(
  schluessel: Gruppenschluessel[],
  { datei, breite, hoehe }: Fotoinhalt,
): Promise<Bilddatei> {
  const passender = schluessel.find((s) => s.version === datei.version)!;
  const geheim = (await fotoablage.lies(datei.id))!;
  const klar = await entschluessleDatei(passender, datei.id, geheim);
  return { blob: new Blob([klar], { type: datei.typ }), breite, hoehe };
}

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
        const klar = await entschluessle<Nachrichteninhalt>(passender, stelle, inhalt);
        const nachricht: Nachricht = {
          id,
          von: ich,
          zeit: zeitIso(new Date(um)),
          text: klar.text || undefined,
          foto: klar.foto,
          antwortAuf,
          reaktionen: {},
        };
        const foto = klar.foto && (await liesFoto(schluessel, klar.foto));
        return { nachricht, foto, um, gescheitert: true };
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
    void raeumeFotosAuf();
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
