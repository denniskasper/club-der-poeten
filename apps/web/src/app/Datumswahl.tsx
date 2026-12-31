import { ChevronLeft, ChevronRight, Plus, X } from 'lucide-react';
import { useState } from 'react';
import { lies, monatText, tagIso, verlaufTagText, zeitraumText } from '@cdp/regeln/datum';
import { sortiert, tippeAn, type Eingabe, type Modus } from '@cdp/regeln/kalender';

/** Jede Viertelstunde von 08:00 bis 23:45, nachts trifft sich niemand. */
const UHRZEITEN = Array.from({ length: 16 * 4 }, (_, i) => {
  const stunde = String(8 + Math.floor(i / 4)).padStart(2, '0');
  return `${stunde}:${String((i % 4) * 15).padStart(2, '0')}`;
});

export function Datumswahl({
  modus,
  daten,
  aendere,
}: {
  modus: Modus;
  daten: Eingabe[];
  aendere: (daten: Eingabe[]) => void;
}) {
  const liste = sortiert(daten).filter((d) => d.bis);
  const angefangen = daten.find((d) => !d.bis);
  const gleich = liste.every((d) => d.uhrzeit === liste[0]?.uhrzeit);
  const setze = (id: number, uhrzeit: string) =>
    aendere(daten.map((d) => (d.id === id ? { ...d, uhrzeit } : d)));

  const hinweis = angefangen
    ? `Ab ${zeitraumText({ von: angefangen.von, bis: angefangen.von })}. Wähle jetzt den letzten Tag.`
    : modus === 'zeitraeume'
      ? liste.length
        ? 'Für einen weiteren Zeitraum wähle wieder den ersten Tag.'
        : 'Wähle den ersten und dann den letzten Tag.'
      : modus === 'tage'
        ? 'Wähle alle Tage, die infrage kommen.'
        : 'Wähle den Tag.';

  return (
    <div>
      <Kalender daten={daten} waehle={(tag) => aendere(tippeAn(daten, tag, modus))} />
      {(modus !== 'ein' || !liste.length) && (
        <p className="mt-3 text-[15px] text-soft" role="status">
          {hinweis}
        </p>
      )}
      {modus === 'tage' && liste.length > 1 && (
        <label className="mt-4 flex items-center justify-between gap-3">
          <span className="text-[15px]">Gleiche Uhrzeit für alle</span>
          <Uhrzeit
            wert={gleich ? liste[0]!.uhrzeit : 'verschieden'}
            verschieden={!gleich}
            waehle={(uhrzeit) => aendere(daten.map((d) => ({ ...d, uhrzeit })))}
          />
        </label>
      )}
      <ul className="mt-3 divide-y divide-line">
        {liste.map((d) => {
          const name = zeitraumText({ von: d.von, bis: d.bis });
          return (
            <li key={d.id} className="flex min-h-14 items-center gap-1">
              <span className="min-w-0 flex-1 font-semibold">{name}</span>
              {modus !== 'zeitraeume' && (
                <Uhrzeit
                  name={`Uhrzeit am ${name}`}
                  wert={d.uhrzeit}
                  pflicht={modus === 'ein'}
                  waehle={(uhrzeit) => setze(d.id, uhrzeit)}
                />
              )}
              {modus === 'tage' && (
                <button
                  type="button"
                  className="grid h-11 w-10 place-items-center text-soft"
                  aria-label={`Weitere Uhrzeit am ${name}`}
                  onClick={() =>
                    aendere([
                      ...daten,
                      { ...d, id: Math.max(...daten.map((x) => x.id)) + 1, uhrzeit: '' },
                    ])
                  }
                >
                  <Plus size={20} />
                </button>
              )}
              {modus !== 'ein' && (
                <button
                  type="button"
                  className="-mr-2 grid h-11 w-10 place-items-center text-soft"
                  aria-label={`${name} entfernen`}
                  onClick={() => aendere(daten.filter((x) => x.id !== d.id))}
                >
                  <X size={20} />
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Eine Liste, weil die Zeitauswahl des Browsers je nach Gerät AM und PM zeigt. */
function Uhrzeit({
  name,
  wert,
  waehle,
  pflicht = false,
  verschieden = false,
}: {
  name?: string;
  wert: string;
  waehle: (uhrzeit: string) => void;
  pflicht?: boolean;
  verschieden?: boolean;
}) {
  return (
    <select
      aria-label={name}
      value={wert}
      className="h-11 shrink-0 rounded-xl bg-tint/6 px-3 tabular-nums"
      onChange={(e) => waehle(e.target.value)}
    >
      {verschieden && (
        <option value="verschieden" disabled hidden>
          Verschieden
        </option>
      )}
      <option value="" hidden={pflicht} disabled={pflicht}>
        Ohne Uhrzeit
      </option>
      {UHRZEITEN.map((zeit) => (
        <option key={zeit}>{zeit}</option>
      ))}
    </select>
  );
}

const WOCHENTAGE = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
const seitMontag = (d: Date) => (d.getDay() + 6) % 7;

function Kalender({ daten, waehle }: { daten: Eingabe[]; waehle: (tag: string) => void }) {
  const jetzt = new Date();
  const heute = tagIso(jetzt);
  const [monat, setMonat] = useState(() => {
    const start = lies(sortiert(daten)[0]?.von ?? heute);
    return new Date(start.getFullYear(), start.getMonth(), 1);
  });
  const jahr = monat.getFullYear();
  const m = monat.getMonth();
  const istJetzt = jahr === jetzt.getFullYear() && m === jetzt.getMonth();
  const blaettere = (schritt: number) => setMonat(new Date(jahr, m + schritt, 1));

  // Vergangene Wochen fallen weg. Die letzte Woche läuft in den nächsten Monat weiter.
  const erster = istJetzt ? Math.max(1, jetzt.getDate() - seitMontag(jetzt)) : 1;
  const letzter = new Date(jahr, m + 1, 0);
  const ende = letzter.getDate() + 6 - seitMontag(letzter);
  const tage = Array.from({ length: ende - erster + 1 }, (_, i) => new Date(jahr, m, erster + i));

  const pfeil =
    'grid size-11 place-items-center rounded-full bg-tint/6 disabled:opacity-35 active:scale-95';
  return (
    <div role="group" aria-label="Kalender">
      <div className="mb-2 flex items-center justify-between">
        <button
          type="button"
          className={pfeil}
          aria-label="Voriger Monat"
          disabled={istJetzt}
          onClick={() => blaettere(-1)}
        >
          <ChevronLeft size={20} />
        </button>
        <p className="font-semibold" aria-live="polite">
          {monatText(monat)}
        </p>
        <button
          type="button"
          className={pfeil}
          aria-label="Nächster Monat"
          onClick={() => blaettere(1)}
        >
          <ChevronRight size={20} />
        </button>
      </div>
      <div className="grid grid-cols-7 gap-y-1 text-center">
        {WOCHENTAGE.map((t) => (
          <span key={t} className="pb-1 text-[13px] text-soft" aria-hidden>
            {t}
          </span>
        ))}
        {tage.map((d, i) => {
          const tag = tagIso(d);
          const rand = daten.some((x) => x.von === tag || x.bis === tag);
          const innen = daten.some((x) => x.bis && x.von < tag && tag < x.bis);
          return (
            <button
              key={tag}
              type="button"
              disabled={tag < heute}
              aria-label={verlaufTagText(tag)}
              aria-pressed={rand || innen}
              style={i === 0 ? { gridColumnStart: seitMontag(d) + 1 } : undefined}
              className={`h-11 tabular-nums disabled:opacity-35 ${innen && !rand ? 'bg-eigene' : ''} ${d.getMonth() === m ? '' : 'text-soft'}`}
              onClick={() => waehle(tag)}
            >
              <span
                className={`mx-auto grid size-11 place-items-center rounded-full ${rand ? 'bg-accent font-bold text-on-accent' : tag === heute ? 'font-bold ring-1 ring-soft ring-inset' : ''}`}
              >
                {d.getDate()}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
