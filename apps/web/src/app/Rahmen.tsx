import { Link, Outlet, useRouterState } from '@tanstack/react-router';
import { CalendarDays, MessageCircle, Plus, Wallet } from 'lucide-react';
import { useEffect, useState } from 'react';
import { zeitIso } from '@/domain/datum';
import { zuKlaeren } from '@/domain/geld';
import { MITGLIEDER, mitglied } from '@/domain/seed';
import { setzeZurueck, ungelesene, useZustand } from '@/domain/store';
import { Bild } from './bausteine';
import { useBreit } from './breit';
import { IchKontext, useIch } from './ich';

const EINSTELLUNGEN = 'cdp-designtest-einstellungen';
const standard = {
  ich: 'jonte',
  dunkel: matchMedia('(prefers-color-scheme: dark)').matches,
  leiste: true,
};

function lade(): typeof standard {
  try {
    return { ...standard, ...JSON.parse(localStorage.getItem(EINSTELLUNGEN) ?? '{}') };
  } catch {
    return standard;
  }
}

/** Die App, darüber die Testleiste. Sie gehört nicht zum Design. */
export function Rahmen() {
  const [e, setE] = useState(lade);
  const [runde, setRunde] = useState(0);
  const breit = useBreit();
  useEffect(() => {
    try {
      localStorage.setItem(EINSTELLUNGEN, JSON.stringify(e));
    } catch {
      // Ohne Speicher gelten die Einstellungen bis zum Neuladen.
    }
  }, [e]);
  const aendere = (teil: Partial<typeof standard>) => setE((alt) => ({ ...alt, ...teil }));
  const feld = 'h-9 rounded bg-neutral-700 px-3 text-white';
  return (
    <div className="flex h-dvh flex-col bg-neutral-300">
      {e.leiste ? (
        <div className="flex items-center gap-1.5 bg-neutral-900 px-2 py-1.5 font-sans text-[13px] text-white">
          <select
            aria-label="Ansicht als"
            className={feld}
            value={e.ich}
            onChange={(ev) => aendere({ ich: ev.target.value })}
          >
            {MITGLIEDER.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
          <button className={feld} onClick={() => aendere({ dunkel: !e.dunkel })}>
            {e.dunkel ? 'Hell' : 'Dunkel'}
          </button>
          <button
            className={feld}
            aria-label="Beispieldaten zurücksetzen"
            onClick={() => {
              setzeZurueck();
              setRunde((r) => r + 1);
            }}
          >
            Reset
          </button>
          <button
            className={`${feld} ml-auto`}
            aria-label="Testleiste ausblenden"
            onClick={() => aendere({ leiste: false })}
          >
            ✕
          </button>
        </div>
      ) : (
        <button
          className="h-5 shrink-0 bg-neutral-900 text-[11px] leading-none text-neutral-300"
          onClick={() => aendere({ leiste: true })}
        >
          Testleiste
        </button>
      )}
      <div className="flex min-h-0 flex-1 justify-center">
        <main
          key={`${e.ich}-${runde}`}
          data-thema={e.dunkel ? 'dunkel' : 'hell'}
          className="relative h-full w-full overflow-hidden"
        >
          <IchKontext value={e.ich}>
            <div className="mx-auto flex h-full max-w-[640px] flex-col lg:max-w-[1440px] lg:flex-row">
              {breit && <Seitenleiste />}
              <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                <Outlet />
              </div>
              {!breit && <Leiste />}
            </div>
            <TabTitel />
          </IchKontext>
        </main>
      </div>
    </div>
  );
}

function Zaehler({ anzahl }: { anzahl: number }) {
  if (!anzahl) return null;
  return (
    <span className="absolute -top-1.5 -right-3 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-accent px-1 text-[11px] text-on-accent tabular-nums">
      {anzahl}
    </span>
  );
}

/** Was in der Navigation hinter Chat und Geld als Zahl steht. */
function useZahlen() {
  const ich = useIch();
  const zustand = useZustand();
  const neu = ungelesene(zustand, ich).length;
  const klaeren = zuKlaeren(zustand.zahlungen, ich, zeitIso(new Date())).length;
  return {
    neu,
    klaeren,
    chatName: neu ? `Chat, ${neu} ungelesen` : 'Chat',
    geldName: klaeren ? `Geld, ${klaeren} zu klären` : 'Geld',
  };
}

/** Ungelesenes sieht man so auch, wenn gerade ein anderer Tab offen ist. */
function TabTitel() {
  const { neu, klaeren } = useZahlen();
  const anzahl = neu + klaeren;
  return <title>{anzahl ? `(${anzahl}) Club der Poeten` : 'Club der Poeten'}</title>;
}

/** Am Computer ersetzt sie die Leiste unten und ist auf jeder Seite da. */
function Seitenleiste() {
  const ich = mitglied(useIch());
  const { neu, klaeren, chatName, geldName } = useZahlen();
  const punkt =
    'flex h-11 items-center gap-3 rounded-xl px-3 font-semibold text-soft hover:text-ink aria-[current=page]:bg-surface aria-[current=page]:text-accent';
  const zahl = (n: number) =>
    n > 0 && (
      <span className="ml-auto grid h-6 min-w-6 place-items-center rounded-full bg-accent px-1.5 text-[13px] text-on-accent tabular-nums">
        {n}
      </span>
    );
  return (
    <nav className="flex w-60 shrink-0 flex-col overflow-y-auto border-r border-line p-4">
      <p className="flex h-12 items-center gap-2.5 px-2 text-lg font-bold tracking-tight">
        <img src="/favicon.svg" alt="" className="size-8" />
        Club der Poeten
      </p>
      <div className="mt-6 space-y-1">
        <Link to="/" className={punkt}>
          <CalendarDays size={21} />
          Start
        </Link>
        <Link to="/chat" className={punkt} aria-label={chatName}>
          <MessageCircle size={21} />
          Chat
          {zahl(neu)}
        </Link>
        <Link to="/geld" className={punkt} aria-label={geldName}>
          <Wallet size={21} />
          Geld
          {zahl(klaeren)}
        </Link>
      </div>
      <Link
        to="/neu"
        className="mt-6 flex h-11 shrink-0 items-center justify-center gap-2 rounded-full bg-eigene font-semibold hover:bg-tint/25 active:scale-[.98]"
      >
        <Plus size={20} />
        Termin anlegen
      </Link>
      <Link
        to="/profil"
        aria-label={`Profil von ${ich.name}`}
        className={`${punkt} mt-auto h-13 shrink-0`}
      >
        <Bild m={ich} />
        {ich.name}
      </Link>
    </nav>
  );
}

function Leiste() {
  const pfad = useRouterState({ select: (s) => s.location.pathname });
  const { neu, klaeren, chatName, geldName } = useZahlen();
  if (!['/', '/chat', '/geld'].includes(pfad)) return null;
  const punkt =
    'flex h-14 flex-1 flex-col items-center justify-center gap-0.5 text-xs font-semibold text-soft aria-[current=page]:text-accent';
  return (
    <nav className="flex shrink-0 items-center border-t border-line px-4 pb-[env(safe-area-inset-bottom)]">
      <Link to="/" className={punkt}>
        <CalendarDays size={23} />
        Start
      </Link>
      <Link to="/chat" className={punkt} aria-label={chatName}>
        <span className="relative">
          <MessageCircle size={23} />
          <Zaehler anzahl={neu} />
        </span>
        Chat
      </Link>
      <Link to="/geld" className={punkt} aria-label={geldName}>
        <span className="relative">
          <Wallet size={23} />
          <Zaehler anzahl={klaeren} />
        </span>
        Geld
      </Link>
      <Link
        to="/neu"
        aria-label="Termin anlegen"
        className="ml-2 grid h-11 w-16 place-items-center rounded-full bg-accent text-on-accent active:scale-95"
      >
        <Plus size={24} />
      </Link>
    </nav>
  );
}
