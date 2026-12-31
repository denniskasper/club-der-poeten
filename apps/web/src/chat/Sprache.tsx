import { ArrowUp, Pause, Play, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import type { Sprache } from '@cdp/regeln/typen';
import { HOECHSTENS, zuBalken } from './useAufnahme';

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

/** Der runde Knopf spielt ab, der Rest öffnet wie bei jeder Nachricht das Menü. */
export function Abspieler({
  sprache,
  offen,
  umschalten,
}: {
  sprache: Sprache;
  offen: boolean;
  umschalten: () => void;
}) {
  const ton = useRef<HTMLAudioElement>(null);
  const [laeuft, setLaeuft] = useState(false);
  const [stelle, setStelle] = useState(0);
  const [fehler, setFehler] = useState(false);
  const { src, dauer, pegel } = sprache;

  async function schalte() {
    const el = ton.current!;
    if (!el.paused) return el.pause();
    // Es spricht immer nur eine Person.
    document.querySelectorAll('audio').forEach((a) => a !== el && a.pause());
    try {
      await el.play();
      setFehler(false);
    } catch (grund) {
      // Schnelles Pausieren bricht das Starten ab, das ist kein Fehler.
      if (!(grund instanceof DOMException && grund.name === 'AbortError')) setFehler(true);
    }
  }

  return (
    <div className="w-68 max-w-full">
      <div className="flex items-center">
        <button
          type="button"
          aria-label={laeuft ? 'Pause' : 'Sprachnachricht abspielen'}
          className="m-2 mr-0 grid size-11 shrink-0 place-items-center rounded-full bg-accent text-on-accent active:scale-95"
          onClick={schalte}
        >
          {laeuft ? (
            <Pause size={20} fill="currentColor" />
          ) : (
            <Play size={20} fill="currentColor" className="ml-0.5" />
          )}
        </button>
        <button
          type="button"
          aria-expanded={offen}
          aria-label={`Sprachnachricht, ${dauer} ${dauer === 1 ? 'Sekunde' : 'Sekunden'}`}
          className="flex h-15 min-w-0 flex-1 items-center gap-3 pr-4 pl-3 hover:bg-tint/8"
          onClick={umschalten}
        >
          <Balken pegel={pegel} anteil={stelle / dauer} />
          <span className="text-[15px] text-soft tabular-nums">
            {zeitText(stelle > 0 ? Math.min(stelle, dauer) : dauer)}
          </span>
        </button>
      </div>
      {fehler && (
        <p role="alert" className="px-4 pb-3 text-[15px]">
          Dieser Browser kann die Aufnahme nicht abspielen.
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
  stand: { sekunden: number; pegel: number[]; voll: boolean };
  verwirf: () => void;
  sende: () => void;
  feld: string;
  senden: string;
}) {
  const leer = Array.from({ length: 36 - stand.pegel.length }, () => 0);
  // Fester Maßstab, sonst sähe auch Stille laut aus.
  const pegel = stand.pegel.length ? stand.pegel.map((p) => Math.min(100, p * 400)) : zuBalken([]);
  return (
    <div data-entwurf>
      {stand.voll && (
        <p role="status" className="pb-2 text-[15px]">
          Mehr als {HOECHSTENS / 60} Minuten gehen nicht. Schick die Aufnahme ab oder lösche sie.
        </p>
      )}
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
          role="group"
          aria-label="Aufnahme läuft"
          className={`flex h-11 min-w-0 flex-1 items-center gap-3 ${feld}`}
        >
          <span
            className={`size-2.5 shrink-0 rounded-full bg-aufnahme ${stand.voll ? '' : 'animate-pulse'}`}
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
