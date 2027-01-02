import { pruefeWiederherstellungscode, type Pruefung } from '@cdp/regeln/wiederherstellung';
import { Link, useNavigate, useRouterState } from '@tanstack/react-router';
import { Check, Copy } from 'lucide-react';
import { useId, useState, type FormEvent, type ReactNode } from 'react';
import type { GemerkterCode } from '@/geraet/codespeicher';
import { useZugriff } from '@/server/schluessel';
import {
  erstelleNeuenCode,
  habeAufbewahrt,
  stelleWiederHer,
  useWiederherstellung,
} from '@/server/wiederherstellung';
import { SERVER_FEHLT } from '@/server/zugang';
import { beschriftung, Fehler, feldStil, Kopf } from './bausteine';
import { SPEICHERN } from './Kamera';
import { useIch } from './ich';

const TITEL = 'Wiederherstellungscode';
const ueberschrift = 'text-3xl font-bold tracking-tight text-balance';
const hauptknopf =
  'h-13 w-full rounded-full bg-accent text-lg font-semibold text-on-accent active:scale-[.98] disabled:opacity-60';

/** Zeigt den Code, oder fragt danach, wenn dieses Gerät selbst noch keinen Zugang hat. */
export function Wiederherstellung() {
  const { data, isError } = useZugriff();
  if (data) return <Seite hatZugang={!!data.schluessel} />;
  if (!isError) return null;
  return (
    <Rahmen>
      <Fehler>{SERVER_FEHLT}</Fehler>
    </Rahmen>
  );
}

function Seite({ hatZugang }: { hatZugang: boolean }) {
  // Nach dem Freischalten geht es zum Chat, ohne dass vorher noch die andere Ansicht aufblitzt.
  const [amAnfang] = useState(hatZugang);
  return amAnfang ? <Verwalten /> : <Eingeben />;
}

function Rahmen({ children }: { children: ReactNode }) {
  return (
    <>
      <Kopf titel={TITEL} />
      <div className="verlauf px-5 pt-3 pb-10 lg:pr-[calc(100%-32rem)] lg:pl-10 xl:pl-14">
        {children}
      </div>
    </>
  );
}

/** Steht über Start und Chat, bis der Code aufbewahrt oder ersetzt ist. */
export function CodeHinweis() {
  const { data } = useWiederherstellung();
  const pfad = useRouterState({ select: (s) => s.location.pathname });
  if (!['/', '/chat', '/geld'].includes(pfad) || !(data?.code || data?.zuErsetzen)) return null;
  return (
    <div className="max-h-[60%] shrink-0 overflow-y-auto px-3 pt-3 lg:px-5">
      <CodeAufgabe {...data} />
    </div>
  );
}

/** Was mit dem Code noch zu tun ist. Soll er weg, zeigt ihn die App nicht mehr zum Aufbewahren. */
export const CodeAufgabe = ({ code, zuErsetzen }: { code?: GemerkterCode; zuErsetzen: boolean }) =>
  zuErsetzen ? <Coderat /> : code && <Codekarte key={code.kennung} {...code} />;

function Coderat() {
  const { data: zugriff } = useZugriff();
  const aufDerSeite = useRouterState({
    select: (s) => s.location.pathname === '/wiederherstellung',
  });
  return (
    <section
      aria-label="Neuer Wiederherstellungscode"
      className="max-w-[32rem] rounded-3xl bg-eigene p-5"
    >
      <h2 className="text-lg leading-snug font-bold text-balance">
        Erstelle einen neuen Wiederherstellungscode
      </h2>
      <p className="mt-1 text-[15px] leading-snug">
        Der bisherige gilt noch, und vielleicht kennt ihn, wer jetzt dein abgemeldetes Gerät hat.
        {!zugriff?.schluessel && ' Schalte dieses Gerät erst frei, dann kannst du ihn ersetzen.'}
        {zugriff?.abgelehnt && ' Ersetzen kannst du ihn, sobald dieses Gerät wieder senden kann.'}
      </p>
      {!aufDerSeite && !zugriff?.abgelehnt && (
        <Link
          to="/wiederherstellung"
          className="mt-4 grid h-12 place-items-center rounded-full bg-accent px-5 font-semibold text-on-accent active:scale-[.98]"
        >
          {zugriff?.schluessel ? 'Neuen Code erstellen' : 'Gerät freischalten'}
        </Link>
      )}
    </section>
  );
}

function Codekarte({ kennung, code, ersetzt }: GemerkterCode) {
  const ich = useIch();
  const [kopiert, setKopiert] = useState(false);
  const [fehler, setFehler] = useState(false);

  async function kopiere() {
    try {
      await navigator.clipboard.writeText(code);
      setKopiert(true);
      setFehler(false);
    } catch {
      setFehler(true);
    }
  }

  return (
    <section aria-label={TITEL} className="max-w-[32rem] rounded-3xl bg-eigene p-5">
      <h2 className="text-lg leading-snug font-bold text-balance">
        Bewahre deinen {ersetzt && 'neuen '}Wiederherstellungscode auf
      </h2>
      <p className="mt-1 text-[15px] leading-snug">
        Damit liest du alle Nachrichten wieder, auch wenn du kein Gerät mehr hast. Schreib ihn auf
        oder leg ihn in deinen Passwortmanager, nicht nur auf dieses Gerät.
        {ersetzt && ' Der alte gilt nicht mehr.'}
      </p>
      <p
        data-testid="code"
        className="mt-4 grid grid-cols-3 gap-y-1 text-center text-[26px] leading-tight font-bold tracking-[0.04em] tabular-nums select-all"
      >
        {code.split('-').map((block, i) => (
          <span key={i}>
            {block}
            {/* Beim Markieren und Vorlesen gehört der Strich dazu, zu sehen ist nur die Lücke. */}
            {i < 5 && <span className="sr-only">-</span>}
          </span>
        ))}
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        <button
          className="h-12 flex-[2_0_auto] rounded-full bg-accent px-5 font-semibold text-on-accent active:scale-[.98]"
          onClick={() => habeAufbewahrt(ich, kennung)}
        >
          Ich habe ihn aufbewahrt
        </button>
        <button
          className="flex h-12 flex-1 items-center justify-center gap-2 rounded-full bg-tint/12 px-4 font-semibold hover:bg-tint/20 active:scale-[.98]"
          onClick={() => void kopiere()}
        >
          {kopiert ? <Check size={20} /> : <Copy size={20} />}
          <span aria-live="polite">{kopiert ? 'Kopiert' : 'Kopieren'}</span>
        </button>
      </div>
      {fehler && (
        <Fehler className="mt-3">
          Dein Browser erlaubt das Kopieren nicht. Schreib den Code ab.
        </Fehler>
      )}
    </section>
  );
}

function Verwalten() {
  const ich = useIch();
  const { data, isError } = useWiederherstellung();
  const { data: zugriff } = useZugriff();
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState('');

  async function erstelle() {
    setLaeuft(true);
    setFehler('');
    try {
      await erstelleNeuenCode(ich);
    } catch {
      setFehler(
        zugriff?.abgelehnt
          ? 'Dieses Gerät kann gerade keinen neuen Code erstellen. Der bisherige gilt weiter.'
          : SERVER_FEHLT,
      );
    } finally {
      setLaeuft(false);
    }
  }

  return (
    <Rahmen>
      <h1 className={ueberschrift}>Dein Weg zurück, wenn alle Geräte weg sind</h1>
      <p className="mt-3 text-[17px] text-soft">
        Melde dich auf einem neuen Gerät an und gib dort deinen Wiederherstellungscode ein. Dann
        siehst du wieder alle Nachrichten.
      </p>
      {(data?.code || data?.zuErsetzen) && (
        <div className="mt-6">
          <CodeAufgabe {...data} />
        </div>
      )}
      <h2 className="mt-10 text-xl font-bold tracking-tight">Code verloren?</h2>
      <p className="mt-1.5 text-[17px] text-soft">
        Hast du ihn einmal aufbewahrt, zeigt ihn die App nicht wieder. Erstelle dann einen neuen,
        auch wenn ihn jemand Fremdes gesehen hat. Der bisherige gilt dann nicht mehr.
      </p>
      <button
        disabled={laeuft}
        className="mt-5 h-13 w-full rounded-full bg-tint/12 text-lg font-semibold hover:bg-tint/20 active:scale-[.98] disabled:opacity-60"
        onClick={() => void erstelle()}
      >
        Neuen Code erstellen
      </button>
      {(fehler || (isError && !data)) && <Fehler className="mt-4">{fehler || SERVER_FEHLT}</Fehler>}
    </Rahmen>
  );
}

const BLOCK = ['ersten', 'zweiten', 'dritten', 'vierten', 'fünften', 'sechsten'];

function tippfehler(p: Exclude<Pruefung, { code: string }>): string {
  if (p.fehler === 'block')
    return `Im ${BLOCK[p.block - 1]} Block stimmt etwas nicht. Vergleiche ihn noch einmal.`;
  if (!p.zeichen) return 'Gib deinen Wiederherstellungscode ein.';
  return `Der Code hat 24 Zeichen, hier sind es ${p.zeichen}. Vergleiche ihn noch einmal.`;
}

const ABGELEHNT = {
  falsch: 'Dieser Code gilt nicht. Hast du später einen neuen erstellt, gilt nur der neueste.',
  ohneCode:
    'Für dich gibt es noch keinen Wiederherstellungscode. Scanne stattdessen einen QR-Code.',
};

function Eingeben() {
  const ich = useIch();
  const navigate = useNavigate();
  const hinweis = useId();
  const [eingabe, setEingabe] = useState('');
  const [fehler, setFehler] = useState('');
  const [laeuft, setLaeuft] = useState(false);

  async function schalteFrei(e: FormEvent) {
    e.preventDefault();
    if (laeuft) return;
    const pruefung = pruefeWiederherstellungscode(eingabe);
    if ('fehler' in pruefung) return setFehler(tippfehler(pruefung));
    setLaeuft(true);
    setFehler('');
    try {
      const ergebnis = await stelleWiederHer(ich, pruefung.code);
      if (ergebnis === 'offen') void navigate({ to: '/chat', replace: true });
      else setFehler(ABGELEHNT[ergebnis]);
    } catch (f) {
      // Der Speicher des Geräts wirft eine `DOMException`, eine gescheiterte Anfrage nicht.
      setFehler(f instanceof DOMException ? SPEICHERN : SERVER_FEHLT);
    } finally {
      setLaeuft(false);
    }
  }

  return (
    <Rahmen>
      <h1 className={ueberschrift}>Gib deinen Wiederherstellungscode ein</h1>
      <p className="mt-3 text-[17px] text-soft">
        Danach siehst du auf diesem Gerät alle Nachrichten, auch die alten. Groß oder klein, mit
        oder ohne Striche ist egal.
      </p>
      <form noValidate className="mt-8 space-y-6" onSubmit={(e) => void schalteFrei(e)}>
        <label className="block">
          <span className={beschriftung}>{TITEL}</span>
          <input
            autoComplete="off"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            aria-invalid={!!fehler}
            aria-describedby={fehler ? hinweis : undefined}
            className={`${feldStil} h-14 font-semibold tabular-nums`}
            value={eingabe}
            onChange={(e) => {
              setEingabe(e.target.value);
              setFehler('');
            }}
          />
        </label>
        {fehler && <Fehler id={hinweis}>{fehler}</Fehler>}
        <button disabled={laeuft} className={hauptknopf}>
          Gerät freischalten
        </button>
      </form>
      <p className="mt-8 text-soft">
        Wiederherstellungscode nicht zur Hand? Auch ein anderes Mitglied kann dir helfen.
      </p>
      <Link to="/geraet" className="flex min-h-11 w-fit items-center font-semibold text-accent">
        Stattdessen QR-Code scannen
      </Link>
    </Rahmen>
  );
}
