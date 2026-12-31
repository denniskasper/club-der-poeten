import { Link } from '@tanstack/react-router';
import { ChevronRight, LogOut, Smartphone, UserPlus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { mitglied } from '@/domain/mitglieder';
import { meldeAb, SERVER_FEHLT, useAngemeldet } from '@/server/zugang';
import { Bild, Kopf } from './bausteine';
import { SICHTBAR } from './bereiche';
import { useIch } from './ich';

export function Profil() {
  const m = mitglied(useIch());
  const { data: ich } = useAngemeldet();
  const [fehler, setFehler] = useState('');
  const zeile = 'flex min-h-14 w-full items-center gap-3 text-left';
  return (
    <>
      <Kopf titel="Profil" />
      <div className="verlauf px-5 pt-3 pb-10 lg:pr-[calc(100%-32rem)] lg:pl-10 xl:pl-14">
        <div className="flex items-center gap-4">
          <Bild m={m} className="size-16 text-2xl" />
          <div className="min-w-0">
            <h1 className="text-3xl font-bold tracking-tight wrap-anywhere">{m.name}</h1>
            <p className="wrap-anywhere text-soft">{ich?.email}</p>
          </div>
        </div>
        <div className="mt-10 divide-y divide-line border-y border-line">
          <Link to="/einladen" className={zeile}>
            <UserPlus size={22} className="text-accent" />
            <span className="flex-1 font-semibold">Leute einladen</span>
            <ChevronRight size={20} className="text-soft" />
          </Link>
          {SICHTBAR.geraet && (
            <Link to="/geraet" className={zeile}>
              <Smartphone size={22} className="text-accent" />
              <span className="flex-1 font-semibold">Gerät hinzufügen</span>
              <ChevronRight size={20} className="text-soft" />
            </Link>
          )}
          <button
            className={zeile}
            onClick={() => void meldeAb().catch(() => setFehler(SERVER_FEHLT))}
          >
            <LogOut size={22} className="text-accent" />
            <span className="font-semibold">Abmelden</span>
          </button>
        </div>
        {fehler && (
          <p role="alert" className="mt-4 font-semibold">
            {fehler}
          </p>
        )}
      </div>
    </>
  );
}

const SEKUNDEN = 60;
const GROESSE = 25;

/** Sieht aus wie ein QR-Code, enthält aber nichts. */
function attrappe(): [number, number][] {
  const ecke = (x: number, y: number) => {
    for (const [ex, ey] of [
      [0, 0],
      [GROESSE - 7, 0],
      [0, GROESSE - 7],
    ] as const) {
      const dx = x - ex;
      const dy = y - ey;
      if (dx < -1 || dy < -1 || dx > 7 || dy > 7) continue;
      const ring = Math.max(Math.abs(dx - 3), Math.abs(dy - 3));
      return ring === 3 || ring <= 1;
    }
    return undefined;
  };
  const felder: [number, number][] = [];
  for (let y = 0; y < GROESSE; y++)
    for (let x = 0; x < GROESSE; x++) if (ecke(x, y) ?? Math.random() < 0.48) felder.push([x, y]);
  return felder;
}

export function Geraet() {
  const [felder, setFelder] = useState(attrappe);
  const [rest, setRest] = useState(SEKUNDEN);
  useEffect(() => {
    const t = setInterval(() => setRest((r) => Math.max(0, r - 1)), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <>
      <Kopf titel="Gerät hinzufügen" />
      <div className="verlauf px-5 pt-3 pb-10 lg:pr-[calc(100%-32rem)] lg:pl-10 xl:pl-14">
        <h1 className="text-3xl font-bold tracking-tight text-balance">
          Scanne den Code mit dem neuen Gerät
        </h1>
        <div className="mx-auto mt-8 grid aspect-square w-full max-w-72 place-items-center rounded-3xl bg-white p-6 text-[#0a1428] ring-1 ring-line">
          {rest > 0 ? (
            <svg
              viewBox={`0 0 ${GROESSE} ${GROESSE}`}
              className="w-full"
              shapeRendering="crispEdges"
              role="img"
              aria-label="QR-Code (Attrappe)"
            >
              {felder.map(([x, y]) => (
                <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill="currentColor" />
              ))}
            </svg>
          ) : (
            <button
              className="h-12 rounded-full bg-[#0b4dff] px-6 font-semibold text-white"
              onClick={() => {
                setFelder(attrappe());
                setRest(SEKUNDEN);
              }}
            >
              Neuen Code zeigen
            </button>
          )}
        </div>
        <p className="mt-4 text-center text-soft tabular-nums">
          {rest > 0 ? `Verschwindet in ${rest} Sekunden` : 'Der Code ist ausgeblendet.'}
        </p>
        <ol className="mt-8 list-decimal space-y-2 pl-5 text-[17px] marker:text-soft">
          <li>Öffne CDP auf dem neuen Gerät und melde dich an.</li>
          <li>Tippe dort auf „Code scannen“.</li>
          <li>Halte die Kamera auf diesen Code.</li>
        </ol>
        <p className="mt-6 text-soft">
          Scanne in der App, nicht mit der Kamera-App. Zeig den Code nur Leuten aus dem Club.
        </p>
      </div>
    </>
  );
}
