import { Link } from '@tanstack/react-router';
import { nochTageText, teile, wannText, zeitraumText } from '@cdp/regeln/datum';
import { useMitglieder } from '@/domain/mitglieder';
import { useTermine } from '@/domain/termine';
import { SERVER_FEHLT } from '@/server/zugang';
import type { Termin } from '@cdp/regeln/typen';
import {
  antwortVon,
  festgelegterZeitraum,
  hatOffeneAntwort,
  uebersicht,
} from '@cdp/regeln/termine';
import { Abstimmung, Antwortknoepfe, Ort, Profilbild, Rueckmeldung } from './bausteine';
import { useHeute } from './heute';
import { useIch } from './ich';
import { InstallierenHinweis } from './Installieren';
import { Verbindungshinweis } from './Verbindung';

/** Was auf mich wartet, steht vor dem, was schon beantwortet ist. */
function useUebersicht(termine: Termin[]) {
  const ich = useIch();
  const { naechster, weitere, inAbstimmung } = uebersicht(termine, useHeute());
  const abstimmungen = [...inAbstimmung].sort(
    (a, b) => Number(hatOffeneAntwort(b, ich)) - Number(hatOffeneAntwort(a, ich)),
  );
  return { naechster, weitere, abstimmungen };
}

export function Start() {
  const { data: termine, isError } = useTermine();
  return (
    <div className="verlauf px-5 pb-10 lg:px-10 lg:pt-8 xl:px-14">
      <header className="flex h-16 items-center justify-between lg:hidden">
        <p className="font-bold">Club der Poeten</p>
        <Profilbild />
      </header>
      <InstallierenHinweis className="mt-2" />
      <Verbindungshinweis className="mt-4" />
      {termine ? <Uebersicht termine={termine} /> : isError && <Fehlt />}
    </div>
  );
}

const Fehlt = () => (
  <p role="alert" className="pt-6 text-[17px] text-soft">
    {SERVER_FEHLT}
  </p>
);

function Uebersicht({ termine }: { termine: Termin[] }) {
  const ich = useIch();
  // Kommt jemand dazu, fehlt eine Antwort mehr.
  useMitglieder();
  const { naechster, weitere, abstimmungen } = useUebersicht(termine);
  return (
    <div className="grid grid-cols-1 gap-y-14 lg:grid-cols-2 lg:grid-rows-[auto_1fr] lg:gap-x-10 xl:grid-cols-[minmax(0,1fr)_minmax(0,26rem)] xl:gap-x-16">
      {naechster ? (
        <section className="space-y-6 pt-6">
          <Naechster
            termin={naechster}
            titelStil="text-[44px] leading-[1.02] tracking-[-0.035em] xl:text-[64px]"
          />
        </section>
      ) : (
        <h1 className="pt-6 text-4xl font-bold tracking-tight">
          Nichts geplant. Leg das nächste Treffen an.
        </h1>
      )}

      {abstimmungen.length > 0 && (
        <div className="space-y-14 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:pt-6">
          {abstimmungen.map((t) => {
            const offen = hatOffeneAntwort(t, ich);
            return (
              <section key={t.id} className="space-y-5">
                <Link to="/termin/$id" params={{ id: t.id }} className="block">
                  <h2 className="text-2xl font-bold tracking-tight">{t.titel}</h2>
                  <span className="text-soft">
                    {offen ? 'Wann kannst du?' : 'Du hast abgestimmt. Stand ansehen'}
                  </span>
                </Link>
                {offen && <Abstimmung termin={t} nurOffene />}
              </section>
            );
          })}
        </div>
      )}

      {weitere.length > 0 && (
        <section>
          <h2 className="mb-2 text-2xl font-bold tracking-tight">Danach</h2>
          {weitere.map((t) => (
            <TerminZeile key={t.id} termin={t} />
          ))}
        </section>
      )}
    </div>
  );
}

/** Die Termine neben dem Chat. Abgestimmt wird im Chat selbst oder auf der Terminseite. */
export function TermineSpalte() {
  const { data: termine, isError } = useTermine();
  const { naechster, weitere, abstimmungen } = useUebersicht(termine ?? []);
  const ich = useIch();
  useMitglieder();
  return (
    <aside
      aria-label="Termine"
      className="flex w-80 shrink-0 flex-col border-l border-line xl:w-[360px]"
    >
      <h2 className="flex h-14 shrink-0 items-center border-b border-line px-5 text-xl font-bold tracking-tight">
        Termine
      </h2>
      <div className="verlauf space-y-9 px-5 py-6">
        {naechster && (
          <section className="space-y-4">
            <Naechster termin={naechster} titelStil="text-[28px] leading-[1.1] tracking-tight" />
          </section>
        )}
        {abstimmungen.length > 0 && (
          <section>
            <h3 className="mb-1 font-bold">In Abstimmung</h3>
            {abstimmungen.map((t) => (
              <Link
                key={t.id}
                to="/termin/$id"
                params={{ id: t.id }}
                className={`${zeilenStil} justify-between`}
              >
                <span className="min-w-0 truncate font-semibold">{t.titel}</span>
                {hatOffeneAntwort(t, ich) ? (
                  <span className="shrink-0 text-[15px] font-semibold text-accent">Abstimmen</span>
                ) : (
                  <span className="shrink-0 text-[15px] text-soft">Abgestimmt</span>
                )}
              </Link>
            ))}
          </section>
        )}
        {weitere.length > 0 && (
          <section>
            <h3 className="mb-1 font-bold">Danach</h3>
            {weitere.map((t) => (
              <TerminZeile key={t.id} termin={t} />
            ))}
          </section>
        )}
        {!termine && isError && <Fehlt />}
        {termine && !naechster && !abstimmungen.length && (
          <p className="text-soft">Nichts geplant. Leg das nächste Treffen an.</p>
        )}
      </div>
    </aside>
  );
}

const zeilenStil = '-mx-3 flex items-center gap-4 rounded-xl px-3 py-3 hover:bg-surface';

function Naechster({ termin, titelStil }: { termin: Termin; titelStil: string }) {
  const ich = useIch();
  const zeitraum = festgelegterZeitraum(termin)!;
  const noch = nochTageText(zeitraum.von);
  return (
    <>
      <Link to="/termin/$id" params={{ id: termin.id }} className="block">
        <h1 className={`font-bold text-balance wrap-anywhere ${titelStil}`}>{termin.titel}</h1>
        <span className="mt-2 block text-lg font-semibold text-accent">
          {wannText(zeitraum)}
          {noch && <span className="font-normal text-soft">, {noch}</span>}
        </span>
        {termin.notiz && <span className="mt-3 block text-[17px] text-soft">{termin.notiz}</span>}
      </Link>
      <Ort termin={termin} />
      <Rueckmeldung termin={termin} />
      {hatOffeneAntwort(termin, ich) ? (
        <Antwortknoepfe termin={termin} />
      ) : (
        <p className="flex items-center justify-between gap-3">
          {antwortVon(termin, ich) === 'dabei' ? 'Du bist dabei.' : 'Du bist nicht dabei.'}
          <Link
            to="/termin/$id"
            params={{ id: termin.id }}
            aria-label={`Antwort zu ${termin.titel} ändern`}
            className="flex min-h-11 items-center font-semibold text-accent"
          >
            Ändern
          </Link>
        </p>
      )}
    </>
  );
}

function TerminZeile({ termin: t }: { termin: Termin }) {
  const ich = useIch();
  const z = festgelegterZeitraum(t)!;
  const d = teile(z.von);
  const meine = antwortVon(t, ich);
  return (
    <Link to="/termin/$id" params={{ id: t.id }} className={zeilenStil}>
      <span className="w-11 shrink-0 text-center leading-tight">
        <span className="block text-2xl font-bold tabular-nums">{d.tag}</span>
        <span className="block text-sm text-soft">{d.monatKurz}</span>
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold">{t.titel}</span>
        <span className="block text-[15px] text-soft">
          {z.von === z.bis ? [d.wochentag, z.uhrzeit].filter(Boolean).join(', ') : zeitraumText(z)}
        </span>
      </span>
      <span
        className={`shrink-0 text-[15px] font-semibold ${meine === 'nichtDabei' ? 'text-soft' : 'text-accent'}`}
      >
        {meine === 'dabei' ? 'Dabei' : meine ? 'Nicht dabei' : 'Antworten'}
      </span>
    </Link>
  );
}
