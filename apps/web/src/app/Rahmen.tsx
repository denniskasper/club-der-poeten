import { Link, Outlet, useRouterState } from '@tanstack/react-router';
import { CalendarDays, MessageCircle, Plus, Wallet } from 'lucide-react';
import { zuKlaeren } from '@cdp/regeln/geld';
import { useUngelesen } from '@/chat/gelesen';
import { MITGLIEDER, mitglied, useMitglieder } from '@/domain/mitglieder';
import { useZahlungen } from '@/domain/zahlungen';
import { useZugriff } from '@/server/schluessel';
import { Bild } from './bausteine';
import { SICHTBAR } from './bereiche';
import { useBreit } from './breit';
import { Fusszeile } from './Fusszeile';
import { Sendehinweis } from './Geraet';
import { useJetzt } from './heute';
import { useIch } from './ich';
import { Verbindungshinweis } from './Verbindung';
import { useTastatur } from './tastatur';
import { CodeHinweis } from './Wiederherstellung';

/** Navigation und Platz für die Seite, am Handy untereinander, am Computer nebeneinander. */
export function Rahmen() {
  const breit = useBreit();
  // Auf dem Gerät des ersten Mitglieds entsteht dabei der Schlüssel, egal welche Seite offen ist.
  useZugriff();
  return (
    <main className="relative h-dvh w-full overflow-hidden min-[1441px]:bg-aussen">
      {/* Erst wenn das Fenster breiter ist als die App, sieht man Hintergrund und Außenkanten. */}
      <div className="mx-auto flex h-full max-w-[640px] flex-col bg-ground min-[1441px]:border-x min-[1441px]:border-line lg:max-w-[1440px] lg:flex-row">
        {breit && <Seitenleiste />}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <Verbindungshinweis />
          <Sendehinweis />
          <CodeHinweis />
          <Outlet />
        </div>
        {!breit && <Leiste />}
      </div>
      <TabTitel />
    </main>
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
  const neu = useUngelesen();
  const { data: zahlungen } = useZahlungen();
  // Geht jemand, entscheidet man über eine offene Zahlung allein.
  useMitglieder();
  const klaeren = zuKlaeren(zahlungen ?? [], ich, useJetzt(), MITGLIEDER).length;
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
        {SICHTBAR.chat && (
          <Link to="/chat" className={punkt} aria-label={chatName}>
            <MessageCircle size={21} />
            Chat
            {zahl(neu)}
          </Link>
        )}
        {SICHTBAR.geld && (
          <Link to="/geld" className={punkt} aria-label={geldName}>
            <Wallet size={21} />
            Geld
            {zahl(klaeren)}
          </Link>
        )}
        {SICHTBAR.profil && (
          <Link to="/profil" className={punkt} aria-label={`Profil von ${ich.name}`}>
            {/* Etwas größer als die Icons, nimmt aber nur deren Platz ein. */}
            <Bild m={ich} className="-mx-0.5 size-[25px] text-[10px]" />
            Profil
          </Link>
        )}
      </div>
      {SICHTBAR.termine && (
        <Link
          to="/neu"
          className="mt-6 flex h-11 shrink-0 items-center justify-center gap-2 rounded-full bg-eigene font-semibold hover:bg-tint/25 active:scale-[.98]"
        >
          <Plus size={20} />
          Termin anlegen
        </Link>
      )}
      <Fusszeile className="mt-auto px-3 pt-6" />
    </nav>
  );
}

function Leiste() {
  const pfad = useRouterState({ select: (s) => s.location.pathname });
  const { neu, klaeren, chatName, geldName } = useZahlen();
  const schreibt = useTastatur();
  if (schreibt || !['/', '/chat', '/geld'].includes(pfad)) return null;
  const punkt =
    'flex h-14 flex-1 flex-col items-center justify-center gap-0.5 text-xs font-semibold text-soft aria-[current=page]:text-accent';
  return (
    <nav className="flex shrink-0 items-center border-t border-line px-4 pb-[env(safe-area-inset-bottom)]">
      <Link to="/" className={punkt}>
        <CalendarDays size={23} />
        Start
      </Link>
      {SICHTBAR.chat && (
        <Link to="/chat" className={punkt} aria-label={chatName}>
          <span className="relative">
            <MessageCircle size={23} />
            <Zaehler anzahl={neu} />
          </span>
          Chat
        </Link>
      )}
      {SICHTBAR.geld && (
        <Link to="/geld" className={punkt} aria-label={geldName}>
          <span className="relative">
            <Wallet size={23} />
            <Zaehler anzahl={klaeren} />
          </span>
          Geld
        </Link>
      )}
      {SICHTBAR.termine && (
        <Link
          to="/neu"
          aria-label="Termin anlegen"
          className="ml-2 grid h-11 w-16 place-items-center rounded-full bg-accent text-on-accent active:scale-95"
        >
          <Plus size={24} />
        </Link>
      )}
    </nav>
  );
}
