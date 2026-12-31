import { useRouter } from '@tanstack/react-router';
import { Check } from 'lucide-react';
import { useState } from 'react';
import { anteile, euroText, liesBetrag } from '@cdp/regeln/geld';
import { MITGLIEDER } from '@/domain/mitglieder';
import { trageEin, useZustand } from '@/domain/store';
import { rueckmeldungen } from '@cdp/regeln/termine';
import type { Foto, Termin } from '@cdp/regeln/typen';
import { Bild, feldStil, Kopf } from './bausteine';
import { BelegWahl } from './Beleg';
import { useIch } from './ich';

/** Vorausgewählt ist, wer dabei ist. Steht das noch nicht fest, sind es alle. */
function vorauswahl(termin?: Termin) {
  const dabei = termin?.festgelegt ? rueckmeldungen(termin, MITGLIEDER).dabei : [];
  return (dabei.length ? dabei : MITGLIEDER).map((m) => m.id);
}

export function AusgabeNeu({ terminId: anfang }: { terminId?: string }) {
  const ich = useIch();
  const router = useRouter();
  const { termine } = useZustand();
  const finde = (id: string) => termine.find((t) => t.id === id);
  const [terminId, setTerminId] = useState(finde(anfang ?? '')?.id ?? '');
  const [titel, setTitel] = useState('');
  const [eingabe, setEingabe] = useState('');
  const [bezahltVon, setBezahltVon] = useState(ich);
  const [fuer, setFuer] = useState(() => vorauswahl(finde(terminId)));
  const [beleg, setBeleg] = useState<Foto>();
  const [fehler, setFehler] = useState('');

  const betrag = liesBetrag(eingabe);
  const geteilt = betrag && fuer.length ? anteile({ betrag, fuer, bezahltVon }) : [];
  const kleinster = geteilt.at(-1)?.betrag ?? 0;
  const ungleich = geteilt.some((t) => t.betrag !== kleinster);

  function speichern() {
    if (!betrag) return setFehler('Gib einen Betrag ein, zum Beispiel 48,50.');
    if (!titel.trim()) return setFehler('Schreib dazu, wofür das Geld war.');
    if (!fuer.length) return setFehler('Wähle mindestens eine Person aus.');
    if (fuer.length === 1 && fuer[0] === bezahltVon)
      return setFehler('Wähle noch jemanden aus, sonst gibt es nichts zu teilen.');
    trageEin(ich, {
      titel: titel.trim(),
      betrag,
      bezahltVon,
      fuer,
      terminId: terminId || undefined,
      beleg,
    });
    if (router.history.canGoBack()) router.history.back();
    else void router.navigate({ to: '/geld' });
  }

  const beschriftung = 'mb-1.5 block text-[15px] font-semibold';
  return (
    <>
      <Kopf titel="Ausgabe eintragen" />
      <form
        noValidate
        className="verlauf grid grid-cols-1 content-start gap-y-6 px-5 pt-3 pb-10 lg:grid-cols-2 lg:grid-rows-[auto_1fr] lg:gap-x-10 lg:px-10 xl:gap-x-16 xl:px-14"
        onSubmit={(e) => {
          e.preventDefault();
          speichern();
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
              {MITGLIEDER.map((m) => (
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
              {MITGLIEDER.map((m) => {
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
          <BelegWahl beleg={beleg} setBeleg={setBeleg} />
        </div>
        <div className="space-y-6">
          {fehler && (
            <p role="alert" className="font-semibold">
              {fehler}
            </p>
          )}
          <button className="h-13 w-full rounded-full bg-accent text-lg font-semibold text-on-accent active:scale-[.98] lg:w-fit lg:px-10">
            Eintragen
          </button>
        </div>
      </form>
    </>
  );
}
