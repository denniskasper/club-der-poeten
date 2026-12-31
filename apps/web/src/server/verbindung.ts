import { PULS_MS, type Meldung, type Zustand } from '@cdp/regeln/schnittstelle';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { abfragen, frage } from './anfrage';

type Stand = 'wartet' | 'offen' | 'getrennt' | 'offline';

const HOECHSTENS_MS = 30_000;

let stand: Stand = 'wartet';
let aktuell: WebSocket | undefined;
let versuche = 0;
let verbunden = false;
let luecke = 0;
/** Bis dahin muss sich der Server gemeldet haben, sonst gilt die Verbindung als abgebrochen. */
let frist = 0;
let naechster: ReturnType<typeof setTimeout>;
let wache: ReturnType<typeof setTimeout>;
const hoerer = new Set<() => void>();

function setze(neu: Stand) {
  stand = neu;
  hoerer.forEach((h) => h());
}

/** Lädt neu, was der Server gemeldet hat, ohne `bereich` alles. */
async function ladeNeu(bereich?: string) {
  const filter = bereich ? { queryKey: bereich.split('/') } : {};
  // Was noch zum ersten Mal lädt, ist vielleicht schon überholt. TanStack Query würde darauf warten
  // und die Meldung danach vergessen.
  await abfragen.cancelQueries({ ...filter, predicate: ({ state }) => state.data === undefined });
  await abfragen.invalidateQueries(filter);
}

/** Wann zuletzt keine Verbindung stand. Was davor geladen wurde, kann etwas verpasst haben. */
export const letzteLuecke = () => (verbunden ? luecke : Date.now());

function verbinde() {
  clearTimeout(naechster);
  verbunden = false;
  const ws = new WebSocket(`${location.origin.replace(/^http/, 'ws')}/api/ws`);
  aktuell = ws;

  const trenne = () => {
    if (ws !== aktuell) return;
    aktuell = undefined;
    verbunden = false;
    clearTimeout(wache);
    ws.close();
    setze('getrennt');
    // Vielleicht wurde dieses Gerät abgemeldet.
    void abfragen.invalidateQueries({ queryKey: ['ich'] });
    // Mit etwas Zufall, damit nach einem Neustart nicht alle im selben Moment anklopfen.
    const pause = Math.min(HOECHSTENS_MS, 1000 * 2 ** versuche++) * (0.5 + Math.random() / 2);
    naechster = setTimeout(verbinde, pause);
  };
  // Schläft das Handy oder wechselt das Netz, meldet der Browser den Abbruch oft erst nach Minuten.
  const erwarteEtwasIn = (ms: number) => {
    clearTimeout(wache);
    frist = Date.now() + ms;
    wache = setTimeout(trenne, ms);
  };

  erwarteEtwasIn(10_000);
  ws.onclose = trenne;
  ws.onopen = () => {
    if (ws !== aktuell) return;
    versuche = 0;
    verbunden = true;
    luecke = Date.now();
    erwarteEtwasIn(2.5 * PULS_MS);
    setze('offen');
    // Was sich ohne Verbindung geändert hat, hat niemand gemeldet.
    void ladeNeu();
  };
  ws.onmessage = ({ data }) => {
    if (ws !== aktuell) return;
    erwarteEtwasIn(2.5 * PULS_MS);
    const meldung = JSON.parse(data) as Meldung;
    if (meldung.art === 'aenderung') void ladeNeu(meldung.bereich);
  };
}

/**
 * Nur für angemeldete Geräte. Die Verbindung hält sich selbst, bis die zurückgegebene Funktion sie
 * beendet.
 */
export function starteVerbindung() {
  verbinde();
  const neu = () => {
    const alte = aktuell;
    verbinde();
    alte?.close();
  };
  // Nach einem Netzwechsel ist auch eine scheinbar offene Verbindung tot.
  addEventListener('online', neu);
  const beiRueckkehr = () => {
    // Im Schlaf bleiben Timer stehen, deshalb zählt hier die Uhr.
    if (!document.hidden && (!aktuell || Date.now() > frist)) neu();
  };
  document.addEventListener('visibilitychange', beiRueckkehr);
  return () => {
    removeEventListener('online', neu);
    document.removeEventListener('visibilitychange', beiRueckkehr);
    clearTimeout(naechster);
    clearTimeout(wache);
    const alte = aktuell;
    aktuell = undefined;
    verbunden = false;
    alte?.close();
    versuche = 0;
    setze('wartet');
  };
}

const useSocket = () =>
  useSyncExternalStore(
    (h) => {
      hoerer.add(h);
      return () => hoerer.delete(h);
    },
    () => stand,
  );

const useOnline = () =>
  useSyncExternalStore(
    (h) => {
      addEventListener('online', h);
      addEventListener('offline', h);
      return () => {
        removeEventListener('online', h);
        removeEventListener('offline', h);
      };
    },
    () => navigator.onLine,
  );

/** Ob gerade Neues ankommen kann. Eine kurze Unterbrechung, etwa beim Aufwachen, zählt nicht. */
export function useNetz(): 'da' | 'getrennt' | 'offline' {
  const online = useOnline();
  const getrennt = useSocket() === 'getrennt';
  const [lange, setLange] = useState(false);
  useEffect(() => {
    if (!getrennt) return;
    const frist = setTimeout(() => setLange(true), 2000);
    return () => {
      clearTimeout(frist);
      setLange(false);
    };
  }, [getrennt]);
  if (!online) return 'offline';
  return getrennt && lange ? 'getrennt' : 'da';
}

/** Erreichbar ist der Server erst, wenn auch seine Datenbank antwortet. */
export function useVerbindung(): Stand {
  const online = useOnline();
  const socket = useSocket();
  const zustand = useQuery({
    queryKey: ['zustand'],
    queryFn: () => frage<Zustand>('/zustand'),
    retry: false,
    refetchInterval: ({ state }) => (state.status === 'error' ? 5000 : 30_000),
  });
  if (!online) return 'offline';
  if (socket === 'getrennt' || zustand.isError) return 'getrennt';
  return socket === 'offen' && zustand.isSuccess ? 'offen' : 'wartet';
}
