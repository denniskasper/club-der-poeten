import { Link, useRouter } from '@tanstack/react-router';
import { ArrowLeft, CircleAlert, MapPin } from 'lucide-react';
import { useState, type ComponentProps, type ReactNode } from 'react';
import { aufzaehlung, zeitraumText } from '@cdp/regeln/datum';
import { MITGLIEDER, mitglied } from '@/domain/mitglieder';
import { suchlink } from '@cdp/regeln/ort';
import { antworte, legeFest, stimmeAb } from '@/domain/termine';
import { Ablehnung } from '@/server/anfrage';
import { SERVER_FEHLT } from '@/server/zugang';
import { antwortVon, besterZeitraum, rueckmeldungen, zaehle } from '@cdp/regeln/termine';
import type { Antwort, Ausgabe, Mitglied, Stimme, Termin, Zeitraum } from '@cdp/regeln/typen';
import { useDarfFestlegen } from './heute';
import { useIch } from './ich';

export const beschriftung = 'mb-1.5 block text-[15px] font-semibold';
export const feldStil = 'h-12 w-full min-w-0 rounded-xl bg-tint/6 px-4 placeholder:text-soft';

/** Was das Mitglied wollte, hat nicht geklappt. */
export function Fehler({
  id,
  className = '',
  children,
}: {
  id?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={`flex items-start gap-2.5 rounded-2xl bg-fehler/12 px-4 py-3 text-left text-[15px] leading-snug font-semibold ${className}`}
    >
      <CircleAlert size={20} aria-hidden className="shrink-0 text-fehler" />
      <p id={id} role="alert">
        {children}
      </p>
    </div>
  );
}

/** Es gibt sechs Farben, danach beginnen sie von vorn. */
export const farbeVon = (id: string) =>
  `var(--m${(MITGLIEDER.findIndex((m) => m.id === id) % 6) + 1})`;

export function Bild({ m, className = 'size-9 text-[13px]' }: { m: Mitglied; className?: string }) {
  const farbe = farbeVon(m.id);
  return (
    <span
      aria-hidden
      className={`grid shrink-0 place-items-center rounded-full font-bold ${className}`}
      style={{ color: farbe, background: `color-mix(in srgb, ${farbe} 16%, transparent)` }}
    >
      {m.kuerzel}
    </span>
  );
}

export function Kopf({ titel }: { titel: string }) {
  const router = useRouter();
  return (
    <header className="flex h-14 shrink-0 items-center gap-1 px-2 lg:mt-3 lg:px-7 xl:px-11">
      <button
        className="grid size-11 place-items-center rounded-full hover:bg-surface active:bg-surface"
        aria-label="Zurück"
        onClick={() =>
          router.history.canGoBack() ? router.history.back() : void router.navigate({ to: '/' })
        }
      >
        <ArrowLeft size={22} />
      </button>
      <p className="font-semibold">{titel}</p>
    </header>
  );
}

/** Wofür das Geld war, soweit dieses Gerät es lesen kann. */
export const Ausgabentitel = ({ ausgabe: a }: { ausgabe: Ausgabe }) =>
  a.unlesbar ? <span className="font-normal text-soft italic">Titel nicht lesbar</span> : a.titel;

/** Der eigene Weg zum Profil. Am Computer steht er in der Seitenleiste. */
export function Profilbild() {
  const m = mitglied(useIch());
  return (
    <Link
      to="/profil"
      aria-label={`Profil von ${m.name}`}
      className="-mr-1 grid size-11 place-items-center"
    >
      <Bild m={m} />
    </Link>
  );
}

/** Öffnet die Karte in einem neuen Tab. */
export function Ort({ termin: { ort, kartenlink } }: { termin: Termin }) {
  const link = kartenlink ?? (ort && suchlink(ort));
  if (!link) return null;
  // Der Rahmen hält den Abstand, obwohl die Tippfläche höher ist als die Zeile.
  return (
    <div className="flex">
      <a
        href={link}
        target="_blank"
        rel="noreferrer"
        className="-my-2 flex min-h-11 w-fit max-w-full items-center gap-1.5 font-semibold text-accent underline decoration-accent/40 underline-offset-4"
      >
        <MapPin size={18} className="shrink-0" />
        <span className="min-w-0 wrap-anywhere">{ort ?? 'Karte öffnen'}</span>
      </a>
    </div>
  );
}

const pille = (an: boolean) =>
  `rounded-full font-semibold transition-colors active:scale-[.98] ${an ? 'bg-accent text-on-accent' : 'bg-tint/12 hover:bg-tint/20'}`;

export function Wahl<T extends string>({
  name,
  optionen,
  wert,
  waehle,
  className = 'h-12',
}: {
  name: string;
  optionen: { wert: T; text: string }[];
  wert?: T;
  waehle: (wert: T) => void;
  className?: string;
}) {
  return (
    <div className="flex gap-2" role="group" aria-label={name}>
      {optionen.map((o) => (
        <button
          key={o.wert}
          type="button"
          aria-pressed={o.wert === wert}
          className={`flex-1 ${pille(o.wert === wert)} ${className}`}
          onClick={() => waehle(o.wert)}
        >
          {o.text}
        </button>
      ))}
    </div>
  );
}

/** Ein Segment je Mitglied: gefüllt nach Antwort, leer umrandet, wenn sie fehlt. */
function Stand({ teile }: { teile: { anzahl: number; farbe: string }[] }) {
  return (
    <div className="flex h-2 gap-1" aria-hidden>
      {teile.flatMap(({ anzahl, farbe }, i) =>
        Array.from({ length: anzahl }, (_, j) => (
          <span key={`${i}-${j}`} className={`flex-1 rounded-full transition-colors ${farbe}`} />
        )),
      )}
    </div>
  );
}

const LEER = 'border border-nein';
const namen = (liste: Mitglied[]) => aufzaehlung(liste.map((m) => m.name));

export function Rueckmeldung({ termin }: { termin: Termin }) {
  const { dabei, nichtDabei, offen } = rueckmeldungen(termin, MITGLIEDER);
  return (
    <div className="space-y-2">
      <Stand
        teile={[
          { anzahl: dabei.length, farbe: 'bg-ja' },
          { anzahl: nichtDabei.length, farbe: 'bg-nein' },
          { anzahl: offen.length, farbe: LEER },
        ]}
      />
      <p className="text-[15px] text-soft">
        {dabei.length ? `${namen(dabei)} dabei` : 'Noch niemand dabei'}
        {nichtDabei.length > 0 && `, ${namen(nichtDabei)} nicht`}
        {offen.length > 0 && `, ${offen.length}\u00a0offen`}
      </p>
    </div>
  );
}

/** Warum eine Änderung nicht ankam. Was jetzt gilt, lädt die App dann von selbst nach. */
export const warumNicht = (grund: unknown) =>
  grund instanceof Ablehnung && grund.status < 500
    ? 'Hier hat sich gerade etwas geändert. Sieh dir den neuen Stand an.'
    : SERVER_FEHLT;

/** Für Knöpfe, die etwas zum Server schicken: höchstens eins auf einmal, und mit dem Grund, wenn es nicht klappt. */
export function useSenden() {
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState('');
  async function sende(tu: () => Promise<unknown>) {
    if (laeuft) return false;
    setLaeuft(true);
    setFehler('');
    try {
      await tu();
      return true;
    } catch (grund) {
      setFehler(warumNicht(grund));
      return false;
    } finally {
      setLaeuft(false);
    }
  }
  return { laeuft, fehler, sende };
}

/** Zeigt sofort, was gewählt ist, und nimmt es zurück, wenn es nicht ankommt. */
function GesendeteWahl<T extends string>({
  sende,
  wert,
  misslungen,
  ...wahl
}: Omit<ComponentProps<typeof Wahl<T>>, 'waehle'> & {
  sende: (wert: T) => Promise<void>;
  /** Was nicht geklappt hat, als Satz vor dem Grund. */
  misslungen: string;
}) {
  const [unterwegs, setUnterwegs] = useState<T>();
  const [fehler, setFehler] = useState('');

  async function waehle(neu: T) {
    if (unterwegs) return;
    setUnterwegs(neu);
    setFehler('');
    try {
      await sende(neu);
    } catch (grund) {
      setFehler(warumNicht(grund));
    } finally {
      setUnterwegs(undefined);
    }
  }

  return (
    <div>
      <Wahl {...wahl} wert={unterwegs ?? wert} waehle={(neu) => void waehle(neu)} />
      {fehler && (
        <Fehler className="mt-3">
          {misslungen} {fehler}
        </Fehler>
      )}
    </div>
  );
}

export function Antwortknoepfe({ termin }: { termin: Termin }) {
  const ich = useIch();
  return (
    <GesendeteWahl<Antwort>
      name={`Antwort zu ${termin.titel}`}
      wert={antwortVon(termin, ich)}
      sende={(antwort) => antworte(termin.id, antwort, termin.festgelegt)}
      misslungen="Deine Antwort ist nicht angekommen."
      optionen={[
        { wert: 'dabei', text: 'Dabei' },
        { wert: 'nichtDabei', text: 'Nicht dabei' },
      ]}
    />
  );
}

function Festlegen({ termin, zeitraum }: { termin: Termin; zeitraum: Zeitraum }) {
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState('');

  async function festlegen() {
    setLaeuft(true);
    setFehler('');
    try {
      await legeFest(termin.id, zeitraum.id);
    } catch (grund) {
      setFehler(warumNicht(grund));
    } finally {
      setLaeuft(false);
    }
  }

  const text = termin.art === 'ausflug' ? 'Zeitraum festlegen' : 'Datum festlegen';
  return (
    <div>
      <button
        disabled={laeuft}
        aria-label={`${text}: ${zeitraumText(zeitraum)}`}
        className="h-11 w-full rounded-full border border-line text-[15px] font-semibold text-accent disabled:opacity-60"
        onClick={() => void festlegen()}
      >
        {text}
      </button>
      {fehler && <Fehler className="mt-3">{fehler}</Fehler>}
    </div>
  );
}

const STIMMEN: { wert: Stimme; text: string }[] = [
  { wert: 'ja', text: 'Ja' },
  { wert: 'zurNot', text: 'Zur Not' },
  { wert: 'nein', text: 'Nein' },
];

export function Abstimmung({
  termin,
  hoechstens = Infinity,
  festlegen = false,
  nurOffene = false,
  children,
}: {
  termin: Termin;
  hoechstens?: number;
  /** Zeigt den Knopf zum Festlegen allen, die es schon dürfen. */
  festlegen?: boolean;
  /** Wo schon abgestimmt ist, steht statt der Knöpfe nur die eigene Stimme. */
  nurOffene?: boolean;
  children?: ReactNode;
}) {
  const ich = useIch();
  const darf = useDarfFestlegen(termin);
  const bester = besterZeitraum(termin, MITGLIEDER);
  return (
    <div className="space-y-7">
      {termin.zeitraeume.slice(0, hoechstens).map((z) => {
        const s = zaehle(z, MITGLIEDER);
        const meine = STIMMEN.find((x) => x.wert === z.stimmen[ich]);
        const fehlt = [
          s.nein.length > 0 && `${namen(s.nein)} ${s.nein.length === 1 ? 'kann' : 'können'} nicht`,
          s.offen.length > 0 && `offen: ${namen(s.offen)}`,
        ].filter(Boolean);
        return (
          <div key={z.id} className="space-y-2">
            <div className="flex items-baseline justify-between gap-2">
              <p className="font-semibold">{zeitraumText(z)}</p>
              {z === bester && termin.zeitraeume.length > 1 && (
                <p className="shrink-0 text-sm font-semibold text-accent">Passt am besten</p>
              )}
            </div>
            <Stand
              teile={[
                { anzahl: s.ja.length, farbe: 'bg-ja' },
                { anzahl: s.zurNot.length, farbe: 'bg-zur-not' },
                { anzahl: s.nein.length, farbe: 'bg-nein' },
                { anzahl: s.offen.length, farbe: LEER },
              ]}
            />
            <p className="pb-1 text-sm text-soft">
              {fehlt.length ? `${fehlt.join(', ')}`.replace(/^o/, 'O') : 'Alle können.'}
            </p>
            {nurOffene && meine ? (
              <p className="flex items-center justify-between gap-3">
                Deine Stimme: {meine.text}
                <Link
                  to="/termin/$id"
                  params={{ id: termin.id }}
                  aria-label={`Stimme für ${zeitraumText(z)} ändern`}
                  className="flex min-h-11 items-center font-semibold text-accent"
                >
                  Ändern
                </Link>
              </p>
            ) : (
              <GesendeteWahl
                name={zeitraumText(z)}
                className="h-11 text-[15px]"
                optionen={STIMMEN}
                wert={z.stimmen[ich]}
                sende={(stimme) => stimmeAb(termin.id, z.id, stimme)}
                misslungen="Deine Stimme ist nicht angekommen."
              />
            )}
            {festlegen && darf && <Festlegen termin={termin} zeitraum={z} />}
          </div>
        );
      })}
      {children}
    </div>
  );
}
