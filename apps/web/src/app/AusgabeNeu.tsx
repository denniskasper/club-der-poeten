import { Link, useRouter } from '@tanstack/react-router';
import { Check } from 'lucide-react';
import { useRef, useState } from 'react';
import { anteile, euroText, liesBetrag } from '@cdp/regeln/geld';
import { AUSGABE_HOECHSTENS } from '@cdp/regeln/schnittstelle';
import type { Bilddatei } from '@/foto';
import { trageEin } from '@/domain/ausgaben';
import { MITGLIEDER, useMitglieder } from '@/domain/mitglieder';
import { useTermine } from '@/domain/termine';
import { useZugriff } from '@/server/schluessel';
import { SERVER_FEHLT } from '@/server/zugang';
import { rueckmeldungen } from '@cdp/regeln/termine';
import type { Termin } from '@cdp/regeln/typen';
import { beschriftung, Bild, Fehler, feldStil, Kopf } from './bausteine';
import { BelegWahl } from './Beleg';
import { useIch } from './ich';

/** Wer die Gruppe verlassen hat, zahlt bei Neuem nicht mehr mit. */
const aktive = () => MITGLIEDER.filter((m) => !m.ausgeschieden);

/** Steht das Datum fest, ist nur vorausgewählt, wer dabei ist. Sonst sind es alle. */
function vorauswahl(termin?: Termin) {
  const leute = termin?.festgelegt ? rueckmeldungen(termin, aktive()).dabei : aktive();
  return leute.map((m) => m.id);
}

export function AusgabeNeu({ terminId }: { terminId?: string }) {
  const termine = useTermine();
  const zugriff = useZugriff();
  return (
    <>
      <Kopf titel="Ausgabe eintragen" />
      {zugriff.data && !zugriff.data.schluessel ? (
        <OhneZugang />
      ) : termine.data && zugriff.data ? (
        <Formular termine={termine.data} terminId={terminId} />
      ) : (
        (termine.isError || zugriff.isError) && (
          <p role="alert" className="px-5 pt-3 text-[17px] text-soft lg:px-10 xl:px-14">
            {SERVER_FEHLT}
          </p>
        )
      )}
    </>
  );
}

/** Ohne Schlüssel lässt sich der Titel nicht verschlüsseln. */
const OhneZugang = () => (
  <div className="verlauf px-5 pt-3 pb-10 lg:px-10 xl:px-14">
    <p className="max-w-prose text-[17px]">
      Dieses Gerät kann noch nichts eintragen. Dafür braucht es einen Code von einem anderen Gerät.
    </p>
    <Link to="/geraet" className="mt-3 flex h-11 w-fit items-center font-semibold text-accent">
      Code scannen
    </Link>
  </div>
);

function Formular({ termine, terminId: anfang }: { termine: Termin[]; terminId?: string }) {
  const ich = useIch();
  const router = useRouter();
  // Wer gerade beigetreten ist, steht sofort zur Wahl, und wer gerade geht, nicht mehr.
  useMitglieder();
  const finde = (id: string) => termine.find((t) => t.id === id);
  const [terminId, setTerminId] = useState(finde(anfang ?? '')?.id ?? '');
  const [titel, setTitel] = useState('');
  const [eingabe, setEingabe] = useState('');
  const [zahler, setBezahltVon] = useState(ich);
  const [gewaehlt, setFuer] = useState(() => vorauswahl(finde(terminId)));
  const leute = aktive();
  const bezahltVon = leute.some((m) => m.id === zahler) ? zahler : ich;
  const fuer = gewaehlt.filter((id) => leute.some((m) => m.id === id));
  const [beleg, setBeleg] = useState<Bilddatei>();
  /** Der Beleg wird noch verkleinert. Vorher abgeschickt, fehlte er. */
  const [belegKommt, setBelegKommt] = useState(false);
  const [fehler, setFehler] = useState('');
  const [laeuft, setLaeuft] = useState(false);
  const formular = useRef<HTMLFormElement>(null);
  /** Was zuletzt nicht ankam. Vielleicht fehlte nur die Antwort, dann hat der Server es schon. */
  const gescheitert = useRef<{ id: string; inhalt: string; beleg?: Bilddatei }>(undefined);

  const betrag = liesBetrag(eingabe);
  const geteilt = betrag && fuer.length ? anteile({ betrag, fuer, bezahltVon }) : [];
  const kleinster = geteilt.at(-1)?.betrag ?? 0;
  const ungleich = geteilt.some((t) => t.betrag !== kleinster);

  async function speichern() {
    if (laeuft || belegKommt) return;
    if (!betrag) return setFehler('Gib einen Betrag ein, zum Beispiel 48,50.');
    if (betrag > AUSGABE_HOECHSTENS.betrag)
      return setFehler(`Mehr als ${euroText(AUSGABE_HOECHSTENS.betrag)} gehen nicht auf einmal.`);
    if (!titel.trim()) return setFehler('Schreib dazu, wofür das Geld war.');
    if (!fuer.length) return setFehler('Wähle mindestens eine Person aus.');
    if (fuer.length === 1 && fuer[0] === bezahltVon)
      return setFehler('Wähle noch jemanden aus, sonst gibt es nichts zu teilen.');
    const ausgabe = {
      titel: titel.trim(),
      betrag,
      bezahltVon,
      // Wer zuerst angetippt wurde, ist egal. Sonst gälte dieselbe Ausgabe unten als eine andere.
      fuer: [...fuer].sort(),
      terminId: terminId || undefined,
    };
    const inhalt = JSON.stringify(ausgabe);
    const vorher = gescheitert.current;
    const dieselbe = vorher?.inhalt === inhalt && vorher.beleg === beleg;
    const id = dieselbe ? vorher.id : crypto.randomUUID();
    setLaeuft(true);
    setFehler('');
    try {
      await trageEin(ich, { id, beleg, ...ausgabe });
    } catch {
      gescheitert.current = { id, inhalt, beleg };
      setLaeuft(false);
      return setFehler(`Die Ausgabe ist nicht eingetragen. ${SERVER_FEHLT}`);
    }
    // Ein Beleg braucht bei schlechtem Netz lange. Wer inzwischen woanders ist, bleibt dort.
    if (!formular.current) return;
    if (router.history.canGoBack()) router.history.back();
    else void router.navigate({ to: '/geld' });
  }

  return (
    <form
      ref={formular}
      noValidate
      className="verlauf grid grid-cols-1 content-start gap-y-6 px-5 pt-3 pb-10 lg:grid-cols-2 lg:grid-rows-[auto_1fr] lg:gap-x-10 lg:px-10 xl:gap-x-16 xl:px-14"
      onSubmit={(e) => {
        e.preventDefault();
        void speichern();
      }}
    >
      <div className="space-y-6">
        <label className="block">
          <span className={beschriftung}>Betrag</span>
          <span className="flex items-baseline gap-2 text-[44px] leading-tight font-bold tracking-[-0.035em]">
            <input
              inputMode="decimal"
              value={eingabe}
              placeholder="0,00"
              className="w-full min-w-0 flex-1 bg-transparent tabular-nums placeholder:text-soft/60"
              onChange={(e) => setEingabe(e.target.value)}
            />
            €
          </span>
        </label>
        <label className="block">
          <span className={beschriftung}>Wofür</span>
          <input
            className={feldStil}
            value={titel}
            maxLength={AUSGABE_HOECHSTENS.titel}
            placeholder="Hotel"
            onChange={(e) => setTitel(e.target.value)}
          />
        </label>
        <label className="block">
          <span className={beschriftung}>Termin (freiwillig)</span>
          <select
            className={feldStil}
            value={terminId}
            onChange={(e) => {
              setTerminId(e.target.value);
              setFuer(vorauswahl(finde(e.target.value)));
            }}
          >
            <option value="">Kein Termin</option>
            {termine.map((t) => (
              <option key={t.id} value={t.id}>
                {t.titel}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className={beschriftung}>Bezahlt von</span>
          <select
            className={feldStil}
            value={bezahltVon}
            onChange={(e) => setBezahltVon(e.target.value)}
          >
            {leute.map((m) => (
              <option key={m.id} value={m.id}>
                {m.id === ich ? `${m.name} (du)` : m.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="space-y-6 lg:col-start-2 lg:row-span-2 lg:row-start-1">
        <fieldset>
          <legend className={beschriftung}>Teilen unter</legend>
          <div className="grid grid-cols-2 gap-2">
            {leute.map((m) => {
              const an = fuer.includes(m.id);
              return (
                <button
                  key={m.id}
                  type="button"
                  aria-pressed={an}
                  className={`flex h-13 items-center gap-2.5 rounded-2xl px-3 font-semibold ${an ? 'bg-eigene' : 'bg-tint/5 text-soft'}`}
                  onClick={() =>
                    setFuer((alt) => (an ? alt.filter((id) => id !== m.id) : [...alt, m.id]))
                  }
                >
                  <Bild m={m} className="size-8 text-xs" />
                  <span className="flex-1 text-left">{m.name}</span>
                  {an && <Check size={18} className="text-accent" />}
                </button>
              );
            })}
          </div>
          <p className="mt-3 min-h-6 text-soft" aria-live="polite">
            {geteilt.length > 0 &&
              `${ungleich ? 'Rund ' : ''}${euroText(kleinster)} pro Person bei ${fuer.length} ${fuer.length === 1 ? 'Person' : 'Leuten'}`}
          </p>
        </fieldset>
        <BelegWahl beleg={beleg} setBeleg={setBeleg} setKommt={setBelegKommt} />
      </div>
      <div className="space-y-6">
        {fehler && <Fehler>{fehler}</Fehler>}
        <button
          disabled={laeuft || belegKommt}
          className="h-13 w-full rounded-full bg-accent text-lg font-semibold text-on-accent active:scale-[.98] disabled:opacity-60 lg:w-fit lg:px-10"
        >
          Eintragen
        </button>
      </div>
    </form>
  );
}
