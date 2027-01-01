import { pruefeDaten, type Eingabe } from '@cdp/regeln/kalender';
import { darfOrganisieren, festgelegterZeitraum, stehtZurWahl } from '@cdp/regeln/termine';
import type { Termin } from '@cdp/regeln/typen';
import { Navigate, useRouter } from '@tanstack/react-router';
import { useState } from 'react';
import { mitglied, useMitglieder } from '@/domain/mitglieder';
import { aendere, useTermine } from '@/domain/termine';
import { SERVER_FEHLT } from '@/server/zugang';
import {
  nurGeaendertes,
  pruefeAngaben,
  titelFehlt,
  Titelfeld,
  useAngaben,
  WeitereFelder,
} from './Angaben';
import { Fehler, Kopf, warumNicht } from './bausteine';
import { Datumswahl } from './Datumswahl';
import { useIch } from './ich';

export function Aendern({ id }: { id: string }) {
  const ich = useIch();
  const { data: termine, isError } = useTermine();
  useMitglieder();
  const termin = termine?.find((t) => t.id === id);
  const darf = termin && !termin.abgesagt && darfOrganisieren(mitglied(termin.organisator), ich);
  // Wer nicht ändern darf, sieht den Termin, oder dass es ihn nicht gibt.
  if (termine && !darf) return <Navigate to="/termin/$id" params={{ id }} replace />;
  return (
    <>
      <Kopf titel="Termin ändern" />
      {termin ? (
        <Formular termin={termin} />
      ) : (
        <p role="status" className="px-5 pt-6 lg:px-10 xl:px-14">
          {isError && SERVER_FEHLT}
        </p>
      )}
    </>
  );
}

function Formular({ termin }: { termin: Termin }) {
  const router = useRouter();
  const angaben = useAngaben(termin);
  const fest = festgelegterZeitraum(termin);
  // Bis der Organisator selbst eines wählt, gilt das Datum, das gerade feststeht.
  const [gewaehlt, setGewaehlt] = useState<Eingabe[]>();
  const daten =
    gewaehlt ??
    (fest ? [{ id: 1, von: fest.von, bis: fest.bis, uhrzeit: fest.uhrzeit ?? '' }] : []);
  const [fehler, setFehler] = useState('');
  const [laeuft, setLaeuft] = useState(false);

  const modus = termin.art === 'ausflug' ? 'zeitraum' : 'ein';
  const stehtFest = (daten: Eingabe[]) =>
    !!fest &&
    daten.some(({ von, bis, uhrzeit }) =>
      stehtZurWahl([fest], { von, bis, uhrzeit: uhrzeit || undefined }),
    );
  const neuesDatum = !!fest && !stehtFest(daten);

  async function speichern() {
    if (laeuft) return;
    const fehlt = titelFehlt(angaben.felder);
    if (fehlt) return setFehler(fehlt);
    const datum = neuesDatum ? pruefeDaten(daten, modus) : [];
    if (typeof datum === 'string') return setFehler(datum);
    const geprueft = pruefeAngaben(angaben.felder);
    if (typeof geprueft === 'string') return setFehler(geprueft);
    const hier = router.history.location;
    setLaeuft(true);
    setFehler('');
    try {
      await aendere(termin.id, { ...nurGeaendertes(geprueft, termin), datum: datum[0] });
      // Wer inzwischen selbst weitergegangen ist, bleibt dort.
      if (router.history.location !== hier) return;
      if (router.history.canGoBack()) router.history.back();
      else await router.navigate({ to: '/termin/$id', params: { id: termin.id }, replace: true });
    } catch (grund) {
      setFehler(warumNicht(grund));
    } finally {
      setLaeuft(false);
    }
  }

  return (
    <form
      noValidate
      className="verlauf grid grid-cols-1 content-start gap-y-6 px-5 pt-3 pb-10 lg:grid-cols-2 lg:grid-rows-[auto_1fr] lg:gap-x-10 lg:px-10 xl:gap-x-16 xl:px-14"
      onSubmit={(e) => {
        e.preventDefault();
        void speichern();
      }}
    >
      <Titelfeld {...angaben} />
      {fest && (
        <div className="lg:col-start-2 lg:row-span-2 lg:row-start-1">
          <Datumswahl
            modus={modus}
            daten={daten}
            aendere={(neu) => setGewaehlt(stehtFest(neu) ? undefined : neu)}
          />
        </div>
      )}
      <div className="space-y-6">
        <WeitereFelder {...angaben} />
        <div role="status">
          {neuesDatum && (
            <p className="rounded-2xl bg-surface p-4">
              <span className="block font-semibold">Alle müssen neu antworten.</span>
              Mit dem neuen Datum verfallen die bisherigen Antworten.
            </p>
          )}
        </div>
        {fehler && <Fehler>{fehler}</Fehler>}
        <button
          disabled={laeuft}
          className="h-13 w-full rounded-full bg-accent text-lg font-semibold text-on-accent active:scale-[.98] disabled:opacity-60 lg:w-fit lg:px-10"
        >
          {neuesDatum ? 'Speichern und alle neu fragen' : 'Änderungen speichern'}
        </button>
      </div>
    </form>
  );
}
