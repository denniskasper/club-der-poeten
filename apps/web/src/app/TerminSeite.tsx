import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { nochTageText, wannText, zeitraumText } from '@cdp/regeln/datum';
import { MITGLIEDER, mitglied, useMitglieder } from '@/domain/mitglieder';
import { oeffne, sageAb, schlageVor, useTermine } from '@/domain/termine';
import { SERVER_FEHLT } from '@/server/zugang';
import {
  darfOrganisieren,
  festgelegterZeitraum,
  rueckmeldungen,
  stehtZurWahl,
} from '@cdp/regeln/termine';
import type { Mitglied, Termin } from '@cdp/regeln/typen';
import {
  Abstimmung,
  Antwortknoepfe,
  Bild,
  Fehler,
  Kopf,
  Ort,
  useSenden,
  warumNicht,
} from './bausteine';
import { pruefeDaten, type Eingabe } from '@cdp/regeln/kalender';
import { IM_TERMIN, SICHTBAR } from './bereiche';
import { Datumswahl } from './Datumswahl';
import { TerminGeld } from './Geld';
import { useHeute } from './heute';
import { useIch } from './ich';
import { Kommentare } from './Kommentare';

export function TerminSeite({ id }: { id: string }) {
  const ich = useIch();
  const { data: termine, isError, isFetching } = useTermine();
  useHeute();
  // Kommt jemand dazu, fehlt eine Antwort mehr. Geht der Organisator, dürfen alle ändern.
  useMitglieder();
  const termin = termine?.find((t) => t.id === id);
  if (!termin)
    return (
      <>
        <Kopf titel="Termin" />
        <p role="status" className="px-5 pt-6 lg:px-10 xl:px-14">
          {/* Einen gerade angelegten Termin kennt die App erst nach dem Laden. */}
          {isError ? SERVER_FEHLT : termine && !isFetching && 'Diesen Termin gibt es nicht mehr.'}
        </p>
      </>
    );
  const zeitraum = festgelegterZeitraum(termin);
  const organisator = mitglied(termin.organisator);
  const organisiert = darfOrganisieren(organisator, ich);
  return (
    <>
      <Kopf titel={termin.art === 'ausflug' ? 'Ausflug' : 'Treffen'} />
      <div className="verlauf px-5 pb-10 lg:grid lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:grid-rows-[auto_1fr] lg:gap-x-10 lg:px-10 xl:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] xl:gap-x-16 xl:px-14">
        <div>
          <h1 className="pt-3 text-[40px] leading-[1.04] font-bold tracking-[-0.035em] text-balance wrap-anywhere">
            {termin.titel}
          </h1>
          {zeitraum && (
            <p className="mt-2 text-lg">
              <span className="font-semibold text-accent">{wannText(zeitraum)}</span>
              {nochTageText(zeitraum.von) && (
                <span className="text-soft">, {nochTageText(zeitraum.von)}</span>
              )}
            </p>
          )}
          {organisiert ? (
            <p className="mt-1 flex min-h-11 flex-wrap items-center gap-x-4 text-soft">
              {organisator.ausgeschieden
                ? `${organisator.name} hat die Gruppe verlassen.${termin.abgesagt ? '' : ' Ihr könnt den Termin alle ändern.'}`
                : 'Du organisierst.'}
              {!termin.abgesagt && (
                <Link
                  to="/termin/$id/aendern"
                  params={{ id: termin.id }}
                  className="flex min-h-11 items-center font-semibold text-accent"
                >
                  Termin ändern
                </Link>
              )}
            </p>
          ) : (
            <p className="mt-2 text-soft">{organisator.name} organisiert.</p>
          )}
          <div className="mt-3">
            <Ort termin={termin} />
          </div>
          {termin.notiz && <p className="mt-4 max-w-prose text-[17px]">{termin.notiz}</p>}

          {termin.abgesagt ? (
            <p className="mt-8 rounded-2xl bg-surface p-4 font-semibold">
              Dieser Termin ist abgesagt.
            </p>
          ) : zeitraum ? (
            <section className="mt-8 space-y-6">
              <Antwortknoepfe termin={termin} />
              <Leute termin={termin} />
            </section>
          ) : (
            <section className="mt-10">
              <h2 className="mb-5 text-2xl font-bold tracking-tight">Wann kannst du?</h2>
              <Abstimmung termin={termin} festlegen>
                <Vorschlag termin={termin} />
              </Abstimmung>
            </section>
          )}

          {SICHTBAR.geld && <TerminGeld termin={termin} />}
        </div>
        {IM_TERMIN.kommentare && <Kommentare key={termin.id} termin={termin.id} />}
        {organisiert && !termin.abgesagt && (
          <div className="mt-14 border-t border-line pt-4 lg:col-start-1">
            {zeitraum && <Oeffnen termin={termin} />}
            <Nachfrage
              tat="Termin absagen"
              frage="Für alle absagen? Im Chat bleibt der Termin als abgesagt sichtbar."
              zurueck="Behalten"
              misslungen="Der Termin ist nicht abgesagt."
              tue={() => sageAb(termin.id)}
            />
          </div>
        )}
      </div>
    </>
  );
}

function Leute({ termin }: { termin: Termin }) {
  const { dabei, nichtDabei, offen } = rueckmeldungen(termin, MITGLIEDER);
  const gruppe = (titel: string, leute: Mitglied[]) =>
    leute.length > 0 && (
      <div>
        <h2 className="mb-2 font-semibold">
          {titel} <span className="font-normal text-soft">{leute.length}</span>
        </h2>
        <ul className="flex flex-wrap gap-x-5 gap-y-2">
          {leute.map((m) => (
            <li key={m.id} className="flex items-center gap-2">
              <Bild m={m} className="size-8 text-xs" />
              {m.name}
            </li>
          ))}
        </ul>
      </div>
    );
  return (
    <>
      {gruppe('Dabei', dabei)}
      {gruppe('Nicht dabei', nichtDabei)}
      {gruppe('Antwort fehlt', offen)}
    </>
  );
}

function Vorschlag({ termin }: { termin: Termin }) {
  const [offen, setOffen] = useState(false);
  const [daten, setDaten] = useState<Eingabe[]>([]);
  const [fehler, setFehler] = useState('');
  const [laeuft, setLaeuft] = useState(false);
  const modus = termin.art === 'ausflug' ? 'zeitraeume' : 'tage';

  async function vorschlagen() {
    if (laeuft) return;
    const ergebnis = pruefeDaten(daten, modus);
    if (typeof ergebnis === 'string') return setFehler(ergebnis);
    const doppelt = ergebnis.find((d) => stehtZurWahl(termin.zeitraeume, d));
    if (doppelt) return setFehler(`${zeitraumText(doppelt)} steht schon zur Wahl.`);
    setLaeuft(true);
    setFehler('');
    try {
      await schlageVor(termin.id, ergebnis);
      setDaten([]);
      setOffen(false);
    } catch (grund) {
      setFehler(warumNicht(grund));
    } finally {
      setLaeuft(false);
    }
  }

  if (!offen)
    return (
      <button className="h-11 font-semibold text-accent" onClick={() => setOffen(true)}>
        {termin.art === 'ausflug' ? 'Anderen Zeitraum vorschlagen' : 'Andere Tage vorschlagen'}
      </button>
    );
  return (
    <form
      noValidate
      data-entwurf
      className="space-y-4 rounded-3xl bg-surface p-5"
      onSubmit={(e) => {
        e.preventDefault();
        void vorschlagen();
      }}
    >
      <Datumswahl modus={modus} daten={daten} aendere={setDaten} />
      {fehler && <Fehler>{fehler}</Fehler>}
      <div className="flex gap-2">
        <button
          disabled={laeuft}
          className="h-12 flex-1 rounded-full bg-accent font-semibold text-on-accent disabled:opacity-60"
        >
          Vorschlagen
        </button>
        <button
          type="button"
          className="h-12 px-4 font-semibold text-soft"
          onClick={() => setOffen(false)}
        >
          Abbrechen
        </button>
      </div>
    </form>
  );
}

function Oeffnen({ termin }: { termin: Termin }) {
  const abgestimmt = termin.zeitraeume.some((z) => Object.keys(z.stimmen).length > 0);
  return (
    <Nachfrage
      tat={abgestimmt ? 'Abstimmung wieder öffnen' : 'Abstimmung öffnen'}
      frage={
        abgestimmt
          ? 'Das Datum steht dann nicht mehr fest. Die Stimmen bleiben, Zu- und Absagen verfallen.'
          : 'Das Datum steht dann nicht mehr fest, und alle können andere vorschlagen. Zu- und Absagen verfallen.'
      }
      zurueck="Abbrechen"
      misslungen="Die Abstimmung ist nicht offen."
      tue={() => oeffne(termin.id)}
    />
  );
}

/** Ein Knopf für etwas, das alle betrifft. Vorher sagt er, was es bedeutet. */
function Nachfrage({
  tat,
  frage,
  zurueck,
  misslungen,
  tue,
}: {
  tat: string;
  frage: string;
  zurueck: string;
  /** Was nicht geklappt hat, als Satz vor dem Grund. */
  misslungen: string;
  tue: () => Promise<void>;
}) {
  const [sicher, setSicher] = useState(false);
  const { laeuft, fehler, sende } = useSenden();

  if (!sicher)
    return (
      <button className="block h-11 font-semibold text-soft" onClick={() => setSicher(true)}>
        {tat}
      </button>
    );
  return (
    <div className="py-3">
      <p className="mb-3 max-w-prose">{frage}</p>
      <div className="flex gap-2">
        <button
          disabled={laeuft}
          className="h-12 flex-1 rounded-full bg-ink font-semibold text-ground disabled:opacity-60"
          onClick={() => void sende(tue)}
        >
          {tat}
        </button>
        <button className="h-12 px-4 font-semibold text-soft" onClick={() => setSicher(false)}>
          {zurueck}
        </button>
      </div>
      {fehler && (
        <Fehler className="mt-3">
          {misslungen} {fehler}
        </Fehler>
      )}
    </div>
  );
}
