import { ArrowUp, LoaderCircle, Pause, Play, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Sprachinhalt } from '@cdp/regeln/schnittstelle';
import { useAdresse, useDatei } from '@/server/dateien';
import { useNah } from './Foto';
import { HOECHSTENS, zuBalken, type Aufnahmestand } from './useAufnahme';

const zeitText = (sekunden: number) =>
  `${Math.floor(sekunden / 60)}:${String(Math.floor(sekunden) % 60).padStart(2, '0')}`;

/** Die Lautstärke über die Zeit. Was schon gelaufen ist, ist blau. */
function Balken({ pegel, anteil }: { pegel: number[]; anteil: number }) {
  return (
    <span className="flex h-8 min-w-0 flex-1 items-center justify-between gap-[2px]" aria-hidden>
      {pegel.map((p, i) => (
        <span
          key={i}
          className={`max-w-1 min-w-px flex-1 rounded-full ${i < anteil * pegel.length ? 'bg-accent' : 'bg-soft/50'}`}
          style={{ height: `${Math.max(12, p)}%` }}
        />
      ))}
    </span>
  );
}

/** Was zuletzt gestartet wurde. Nur das darf noch loslegen, wenn es erst laden musste. */
let dran: HTMLAudioElement | null = null;

/** Es läuft immer nur eine, und beim Aufnehmen keine. */
export function halteAlleAn() {
  dran = null;
  document.querySelectorAll('audio').forEach((a) => a.pause());
}

/** Der runde Knopf spielt ab, der Rest öffnet wie bei jeder Nachricht das Menü. */
export function Abspieler({
  sprache,
  inhalt,
  gesperrt,
  fest,
  offen,
  umschalten,
}: {
  sprache: Sprachinhalt;
  /** Gesetzt, solange sie nur auf diesem Gerät liegt. */
  inhalt?: Blob;
  gesperrt: boolean;
  /** Noch nicht gesendet, dann gibt es darauf auch keine Aktionen. */
  fest: boolean;
  offen: boolean;
  umschalten: () => void;
}) {
  const ton = useRef<HTMLAudioElement>(null);
  const [laeuft, setLaeuft] = useState(false);
  const [stelle, setStelle] = useState(0);
  const [fehler, setFehler] = useState(false);
  /** Angetippt, aber die Aufnahme lädt noch. */
  const [wartet, setWartet] = useState(false);
  const { datei, dauer, pegel } = sprache;
  // Schon vor dem Antippen geladen: Das iPhone spielt nur ab, was direkt danach beginnt.
  const [platz, nah] = useNah<HTMLDivElement>();
  const { data, isError, failureCount } = useDatei(datei, nah && !inhalt);
  const src = useAdresse(inhalt ?? data);
  const laedt = wartet && !src && !isError;

  async function spiele() {
    try {
      await ton.current!.play();
      setFehler(false);
    } catch (grund) {
      // Schnelles Pausieren bricht das Starten ab, und nach langem Laden will der Browser noch
      // einmal angetippt werden. Beides ist kein Fehler.
      const name = grund instanceof DOMException ? grund.name : '';
      if (!['AbortError', 'NotAllowedError'].includes(name)) setFehler(true);
    }
  }

  function schalte() {
    const el = ton.current!;
    if (!el.paused) return el.pause();
    const wartetNoch = laedt && dran === el;
    halteAlleAn();
    if (wartetNoch) return setWartet(false);
    dran = el;
    if (src) void spiele();
    else setWartet(true);
  }

  useEffect(() => {
    if (!src || !wartet) return;
    setWartet(false);
    if (dran === ton.current) void spiele();
  }, [src, wartet]);

  const hinweis = isError
    ? 'Diese Sprachnachricht lässt sich nicht abspielen.'
    : fehler
      ? 'Dieser Browser kann die Aufnahme nicht abspielen.'
      : wartet && failureCount > 0 && 'Die Sprachnachricht lädt, sobald das Netz besser ist.';

  return (
    <div ref={platz} className="w-68 max-w-full">
      <div className="flex items-center">
        <button
          type="button"
          aria-label={laeuft ? 'Pause' : 'Sprachnachricht abspielen'}
          aria-busy={laedt}
          disabled={gesperrt}
          className="m-2 mr-0 grid size-11 shrink-0 place-items-center rounded-full bg-accent text-on-accent active:scale-95 disabled:opacity-40"
          onClick={schalte}
        >
          {laeuft ? (
            <Pause size={20} fill="currentColor" />
          ) : laedt ? (
            <LoaderCircle size={20} className="animate-spin" />
          ) : (
            <Play size={20} fill="currentColor" className="ml-0.5" />
          )}
        </button>
        <button
          type="button"
          disabled={fest}
          aria-haspopup={fest ? undefined : 'dialog'}
          aria-expanded={fest ? undefined : offen}
          aria-label={`Sprachnachricht, ${dauer} ${dauer === 1 ? 'Sekunde' : 'Sekunden'}`}
          className="flex h-15 min-w-0 flex-1 items-center gap-3 pr-4 pl-3 enabled:hover:bg-tint/8"
          onClick={umschalten}
        >
          <Balken pegel={pegel} anteil={stelle / dauer} />
          <span className="text-[15px] text-soft tabular-nums">
            {zeitText(stelle > 0 ? Math.min(stelle, dauer) : dauer)}
          </span>
        </button>
      </div>
      {hinweis && (
        <p role="alert" className="px-4 pb-3 text-[15px]">
          {hinweis}
        </p>
      )}
      <audio
        ref={ton}
        src={src}
        onPlay={() => setLaeuft(true)}
        onPause={() => setLaeuft(false)}
        onTimeUpdate={(e) => setStelle(e.currentTarget.currentTime)}
        onEnded={() => {
          setLaeuft(false);
          setStelle(0);
        }}
      />
    </div>
  );
}

/** Ersetzt beim Aufnehmen das Textfeld. */
export function Aufnahmeleiste({
  stand,
  verwirf,
  sende,
  feld,
  senden,
}: {
  stand: Aufnahmestand;
  verwirf: () => void;
  sende: () => void;
  feld: string;
  senden: string;
}) {
  const leiste = useRef<HTMLDivElement>(null);
  // Der Mikrofonknopf ist gerade verschwunden. Mit Tastatur und Screenreader geht es hier weiter.
  useEffect(() => leiste.current?.focus({ preventScroll: true }), []);
  const leer = Array.from({ length: 36 - stand.pegel.length }, () => 0);
  // Fester Maßstab, sonst sähe auch Stille laut aus.
  const pegel = stand.pegel.length ? stand.pegel.map((p) => Math.min(100, p * 400)) : zuBalken([]);
  return (
    <div data-entwurf>
      <p role="status" className="text-[15px] not-empty:pb-2">
        {stand.ende === 'voll'
          ? `Mehr als ${HOECHSTENS / 60} Minuten gehen nicht. Schick die Aufnahme ab oder lösche sie.`
          : stand.ende === 'unterbrochen' &&
            'Die Aufnahme wurde unterbrochen. Schick sie ab oder lösche sie.'}
      </p>
      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-label="Aufnahme löschen"
          className="grid size-11 shrink-0 place-items-center rounded-full text-soft"
          onClick={verwirf}
        >
          <Trash2 size={22} />
        </button>
        <div
          ref={leiste}
          role="group"
          tabIndex={-1}
          aria-label={stand.ende ? 'Aufnahme beendet' : 'Aufnahme läuft'}
          className={`flex h-11 min-w-0 flex-1 items-center gap-3 outline-none ${feld}`}
        >
          <span
            className={`size-2.5 shrink-0 rounded-full bg-aufnahme ${stand.ende ? '' : 'animate-pulse'}`}
          />
          <span className="tabular-nums">{zeitText(stand.sekunden)}</span>
          <Balken pegel={[...leer, ...pegel].slice(-36)} anteil={0} />
        </div>
        <button
          type="button"
          aria-label="Sprachnachricht senden"
          className={`grid size-11 shrink-0 place-items-center ${senden}`}
          onClick={sende}
        >
          <ArrowUp size={20} />
        </button>
      </div>
    </div>
  );
}
