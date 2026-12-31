import { useSyncExternalStore } from 'react';
import { zeitIso } from './datum';
import { startdaten } from './seed';
import type { Schuld } from './geld';
import type {
  Antwort,
  Ausgabe,
  Foto,
  MitgliedId,
  Stimme,
  Termin,
  Zahlung,
  Zeitraum,
  Sprache,
} from './types';

// Ersetzt im Designtest den Server. Alles bleibt in diesem Browser.
const SCHLUESSEL = 'cdp-designtest-5';
type Zustand = ReturnType<typeof startdaten>;

function lade(): Zustand {
  try {
    const roh = localStorage.getItem(SCHLUESSEL);
    // Felder, die ein älterer Stand noch nicht kennt, kommen aus den Startdaten.
    if (roh) {
      const stand = { ...startdaten(), ...(JSON.parse(roh) as Partial<Zustand>) };
      // Früher hieß eine ungeklärte Zahlung „abgelehnt“.
      const zahlungen = stand.zahlungen.map((z): Zahlung =>
        (z.status as string) === 'abgelehnt' ? { ...z, status: 'ungeklaert', ablehnungen: 1 } : z,
      );
      return { ...stand, zahlungen };
    }
  } catch {
    // Ohne Speicher startet der Prototyp mit den Beispieldaten.
  }
  return startdaten();
}

let zustand = lade();
const hoerer = new Set<() => void>();

function setze(neu: Zustand) {
  zustand = neu;
  try {
    localStorage.setItem(SCHLUESSEL, JSON.stringify(neu));
  } catch {
    // Speicher voll, etwa durch viele Fotos: der Stand hält dann nur bis zum Neuladen.
  }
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

function aendereTermin(id: string, aendere: (t: Termin) => Termin) {
  setze({ ...zustand, termine: zustand.termine.map((t) => (t.id === id ? aendere(t) : t)) });
}

export function antworte(terminId: string, ich: MitgliedId, antwort: Antwort) {
  aendereTermin(terminId, (t) => ({ ...t, antworten: { ...t.antworten, [ich]: antwort } }));
}

export function stimmeAb(terminId: string, zeitraumId: string, ich: MitgliedId, stimme: Stimme) {
  aendereTermin(terminId, (t) => ({
    ...t,
    zeitraeume: t.zeitraeume.map((z) =>
      z.id === zeitraumId ? { ...z, stimmen: { ...z.stimmen, [ich]: stimme } } : z,
    ),
  }));
}

export type NeuesDatum = Pick<Zeitraum, 'von' | 'bis' | 'uhrzeit'>;

/** Wer etwas vorschlägt, kann dann auch. */
const alsVorschlag = (d: NeuesDatum, ich: MitgliedId): Zeitraum => ({
  ...d,
  id: crypto.randomUUID(),
  stimmen: { [ich]: 'ja' },
});

export function schlageVor(terminId: string, ich: MitgliedId, daten: NeuesDatum[]) {
  aendereTermin(terminId, (t) => ({
    ...t,
    zeitraeume: [...t.zeitraeume, ...daten.map((d) => alsVorschlag(d, ich))],
  }));
}

export function legeFest(terminId: string, zeitraumId: string) {
  aendereTermin(terminId, (t) => ({ ...t, festgelegt: zeitraumId }));
}

export function sageAb(terminId: string) {
  aendereTermin(terminId, (t) => ({ ...t, abgesagt: true }));
}

export function kommentiere(terminId: string, ich: MitgliedId, text: string) {
  aendereTermin(terminId, (t) => ({
    ...t,
    kommentare: [
      ...t.kommentare,
      { id: crypto.randomUUID(), von: ich, text, zeit: zeitIso(new Date()) },
    ],
  }));
}

/** Legt den Termin an und stellt seine Karte in den Chat. */
export function legeAn(
  ich: MitgliedId,
  neu: Pick<Termin, 'art' | 'titel' | 'ort' | 'kartenlink' | 'notiz'> & {
    daten: NeuesDatum[];
    fest: boolean;
  },
): string {
  const { daten, fest, ...rest } = neu;
  const zeitraeume = daten.map((d) => alsVorschlag(d, ich));
  const id = crypto.randomUUID();
  setze({
    ...zustand,
    termine: [
      ...zustand.termine,
      {
        ...rest,
        id,
        organisator: ich,
        zeitraeume,
        festgelegt: fest ? zeitraeume[0]?.id : undefined,
        antworten: {},
        kommentare: [],
      },
    ],
  });
  sende(ich, { terminId: id });
  return id;
}

/** Trägt die Ausgabe ein und meldet sie im Chat. */
export function trageEin(ich: MitgliedId, neu: Omit<Ausgabe, 'id' | 'eingetragenVon' | 'zeit'>) {
  const ausgabe = {
    ...neu,
    id: crypto.randomUUID(),
    eingetragenVon: ich,
    zeit: zeitIso(new Date()),
  };
  setze({ ...zustand, ausgaben: [...zustand.ausgaben, ausgabe] });
  sende(ich, { ausgabeId: ausgabe.id });
}

export function loescheAusgabe(id: string) {
  setze({ ...zustand, ausgaben: zustand.ausgaben.filter((a) => a.id !== id) });
}

export function begleiche(
  ich: MitgliedId,
  { von, an, betrag }: Schuld,
  wie: Pick<Zahlung, 'art' | 'artText'>,
) {
  const id = crypto.randomUUID();
  // Wer das Geld bekommen hat, bestätigt es schon durch das Eintragen.
  const status = ich === an ? undefined : ('offen' as const);
  const zahlung = {
    id,
    ...wie,
    status,
    von,
    an,
    betrag,
    eingetragenVon: ich,
    zeit: zeitIso(new Date()),
  };
  setze({ ...zustand, zahlungen: [...zustand.zahlungen, zahlung] });
}

function aendereZahlung(id: string, aendere: (z: Zahlung) => Partial<Zahlung>) {
  setze({
    ...zustand,
    zahlungen: zustand.zahlungen.map((z) => (z.id === id ? { ...z, ...aendere(z) } : z)),
  });
}

/** Ohne Betrag gilt alles, sonst der Teilbetrag, auf den sich beide geeinigt haben. */
export function bestaetige(id: string, betrag?: number) {
  aendereZahlung(id, (z) => ({
    status: undefined,
    wiederAb: undefined,
    angekommen: undefined,
    betrag: betrag ?? z.betrag,
    eingetragen: betrag && betrag !== z.betrag ? z.betrag : undefined,
  }));
}

export function frageSpaeter(id: string, dochJetzt = false) {
  const inZweiTagen = new Date();
  inZweiTagen.setDate(inZweiTagen.getDate() + 2);
  aendereZahlung(id, () => ({ wiederAb: dochJetzt ? undefined : zeitIso(inZweiTagen) }));
}

export function meldeNichts(id: string) {
  aendereZahlung(id, (z) => ({
    status: 'ungeklaert',
    wiederAb: undefined,
    ablehnungen: (z.ablehnungen ?? 0) + 1,
  }));
}

export function meldeTeilbetrag(id: string, angekommen: number) {
  aendereZahlung(id, (z) => ({
    status: 'teilbetrag',
    wiederAb: undefined,
    angekommen,
    ablehnungen: (z.ablehnungen ?? 0) + 1,
  }));
}

export function frageErneut(id: string, nachweis?: Foto) {
  aendereZahlung(id, () => ({ status: 'offen', angekommen: undefined, nachweis }));
}

export function stelleInChat(ich: MitgliedId, id: string) {
  aendereZahlung(id, () => ({ imChat: true }));
  sende(ich, { zahlungId: id });
}

export function nimmZahlungZurueck(id: string) {
  setze({ ...zustand, zahlungen: zustand.zahlungen.filter((z) => z.id !== id) });
}

export function sende(
  ich: MitgliedId,
  inhalt: {
    text?: string;
    foto?: Foto;
    sprache?: Sprache;
    antwortAuf?: string;
    terminId?: string;
    ausgabeId?: string;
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

export function reagiere(nachrichtId: string, ich: MitgliedId, emoji: string) {
  setze({
    ...zustand,
    nachrichten: zustand.nachrichten.map((n) => {
      if (n.id !== nachrichtId) return n;
      const bisher = n.reaktionen[emoji] ?? [];
      const neu = bisher.includes(ich) ? bisher.filter((m) => m !== ich) : [...bisher, ich];
      const { [emoji]: _, ...andere } = n.reaktionen;
      return { ...n, reaktionen: neu.length ? { ...n.reaktionen, [emoji]: neu } : andere };
    }),
  });
}

/** Für alle bleibt ein Hinweis stehen, Text, Foto und Reaktionen verschwinden. */
export function loescheFuerAlle(nachrichtId: string) {
  setze({
    ...zustand,
    nachrichten: zustand.nachrichten.map((n) =>
      n.id === nachrichtId
        ? { id: n.id, von: n.von, zeit: n.zeit, reaktionen: {}, geloescht: true }
        : n,
    ),
  });
}

export function loescheFuerMich(nachrichtId: string, ich: MitgliedId) {
  const bisher = zustand.versteckt[ich] ?? [];
  setze({ ...zustand, versteckt: { ...zustand.versteckt, [ich]: [...bisher, nachrichtId] } });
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

export const setzeZurueck = () => setze(startdaten());
