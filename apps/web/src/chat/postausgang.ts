import { zeitIso } from '@cdp/regeln/datum';
import {
  stelleImChat,
  type Dateiverweis,
  type Fotoinhalt,
  type GesendeteNachricht,
  type Nachrichteninhalt,
  type Sprachinhalt,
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
import { dateiablage } from '@/geraet/dateiablage';
import { schluesselspeicher } from '@/geraet/schluesselspeicher';
import { sende, zeitgrenze } from '@/server/anfrage';
import { ladeHoch, packe } from '@/server/dateien';
import { aktuellerSchluessel, mitSchluessel } from '@/server/schluessel';
import { nimmAuf } from './nachrichten';
import type { Tondatei } from './useAufnahme';

// Eigene Nachrichten, die der Server noch nicht bestätigt hat. Sie überstehen auch das Schließen der
// App. Auf dem Gerät liegen sie verschlüsselt, so wie sie der Server bekommt.

export interface Ungesendet {
  nachricht: Nachricht;
  foto?: Bilddatei;
  ton?: Tondatei;
  /** Wann sie geschrieben wurde, in Millisekunden. */
  um: number;
  gescheitert: boolean;
}

/**
 * So liegt sie auf dem Gerät, Foto oder Aufnahme daneben in der `dateiablage`. Der Inhalt
 * lässt sich nur zusammen mit `antwortAuf` entschlüsseln.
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

/** Datei und Nachricht gehören zusammen. So räumt kein anderer Tab dazwischen auf. */
const gesperrt = <T>(tu: () => Promise<T>) => navigator.locks.request('ungesendet', tu);

async function bewahre(ich: MitgliedId, id: string, abgelegt: Abgelegt, datei?: Uint8Array) {
  // Zuerst die Datei: Liegt die Nachricht da, ist sie vollständig.
  if (datei) await dateiablage.bewahre(id, datei);
  localStorage.setItem(fach(ich, id), JSON.stringify(abgelegt));
}

/** Entfernt Dateien, zu denen keine Nachricht mehr da ist, auch nach einem Absturz. */
const raeumeDateienAuf = () =>
  gesperrt(async () => {
    const namen = abgelegte();
    for (const id of await dateiablage.kennungen())
      if (!namen.some((name) => name.endsWith(`/${id}`))) await dateiablage.vergiss(id);
  }).catch(() => {});

function vergiss(ids: string[]) {
  const weg = liste.filter((u) => ids.includes(u.nachricht.id));
  if (!weg.length) return;
  for (const { nachricht } of weg) localStorage.removeItem(fach(nachricht.von, nachricht.id));
  setze(liste.filter((u) => !weg.includes(u)));
  if (weg.some((u) => u.foto ?? u.ton)) void raeumeDateienAuf();
}

const setzeGescheitert = (id: string, gescheitert: boolean) =>
  setze(liste.map((u) => (u.nachricht.id === id ? { ...u, gescheitert } : u)));

/** Eine nach der anderen, damit die Reihenfolge stimmt. */
let schlange: Promise<void> = Promise.resolve();

async function versuche({ nachricht, foto, ton, um }: Ungesendet) {
  const { id, von, text = '', antwortAuf } = nachricht;
  const blob = (foto ?? ton)?.blob;
  const verschluesselt = async (schluessel: Gruppenschluessel) => {
    const paket = blob && (await packe(schluessel, id, blob));
    const klar: Nachrichteninhalt = {
      text,
      ...(foto && paket && { foto: alsFotoinhalt(foto, paket.datei) }),
      ...(ton && paket && { sprache: alsSprachinhalt(ton, paket.datei) }),
    };
    const stelle = stelleImChat(id, von, antwortAuf);
    const inhalt = await verschluessle(schluessel, stelle, klar);
    // Ohne Platz übersteht sie nur das Schließen der App nicht.
    await gesperrt(() => bewahre(von, id, { um, inhalt, antwortAuf }, paket?.geheim)).catch(
      () => {},
    );
    return { inhalt, paket };
  };
  const davor = schlange;
  // Wechselt der Schlüssel, auch zwischen Datei und Nachricht, geht beides mit dem neuen noch einmal los.
  const gesendet = mitSchluessel(async (schluessel) => {
    // Verschlüsselt und aufbewahrt wird sofort, auch wenn davor noch andere warten.
    const [{ inhalt, paket }] = await Promise.all([verschluesselt(schluessel), davor]);
    if (blob && paket) await ladeHoch(paket, blob);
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
    if (blob) void raeumeDateienAuf();
  } catch {
    setzeGescheitert(id, true);
  }
}

const alsFotoinhalt = ({ breite, hoehe }: Bilddatei, datei: Dateiverweis): Fotoinhalt => ({
  datei,
  breite,
  hoehe,
});

const alsSprachinhalt = ({ dauer, pegel }: Tondatei, datei: Dateiverweis): Sprachinhalt => ({
  datei,
  dauer,
  pegel,
});

/**
 * Foto oder Aufnahme tragen dieselbe Kennung wie die Nachricht. So gehört auch ein zweiter Versuch
 * dazu.
 */
export function sendeNachricht(
  ich: MitgliedId,
  {
    text,
    foto,
    ton,
    antwortAuf,
  }: { text?: string; foto?: Bilddatei; ton?: Tondatei; antwortAuf?: string },
) {
  const um = Date.now();
  const id = crypto.randomUUID();
  const verweis = (blob: Blob): Dateiverweis => ({
    id,
    version: aktuellerSchluessel().version,
    typ: blob.type,
  });
  const nachricht: Nachricht = {
    id,
    von: ich,
    zeit: zeitIso(new Date(um)),
    text: text || undefined,
    foto: foto && alsFotoinhalt(foto, verweis(foto.blob)),
    sprache: ton && alsSprachinhalt(ton, verweis(ton.blob)),
    antwortAuf,
    reaktionen: {},
  };
  const neu = { nachricht, foto, ton, um, gescheitert: false };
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

const abgelegte = () => Object.keys(localStorage).filter((name) => name.startsWith('ungesendet/'));

/** Wie viele Nachrichten auf diesem Gerät warten, auch solche, für die kein Platz war. */
export const anzahlUngesendet = () =>
  new Set([...abgelegte(), ...liste.map(({ nachricht: { id, von } }) => fach(von, id))]).size;

/** Nach dem Abmelden bleibt nichts davon auf dem Gerät, auch keine Fotos und Aufnahmen. */
export const verwirfAlle = () =>
  gesperrt(async () => {
    for (const name of abgelegte()) localStorage.removeItem(name);
    setze([]);
    await dateiablage.leere();
  }).catch(() => {});

async function liesDatei(schluessel: Gruppenschluessel[], datei: Dateiverweis): Promise<Blob> {
  const passender = schluessel.find((s) => s.version === datei.version)!;
  const geheim = (await dateiablage.lies(datei.id))!;
  const klar = await entschluessleDatei(passender, datei.id, geheim);
  return new Blob([klar], { type: datei.typ });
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
          sprache: klar.sprache,
          antwortAuf,
          reaktionen: {},
        };
        const { foto, sprache } = klar;
        const verweis = (foto ?? sprache)?.datei;
        const blob = verweis && (await liesDatei(schluessel, verweis));
        return {
          nachricht,
          foto: foto && blob && { ...foto, blob },
          ton: sprache && blob && { ...sprache, blob },
          um,
          gescheitert: true,
        };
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
    void raeumeDateienAuf();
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
