import { useNavigate } from '@tanstack/react-router';
import { useRef, useState } from 'react';
import { legeAn } from '@/domain/termine';
import { SERVER_FEHLT } from '@/server/zugang';
import type { Termin } from '@cdp/regeln/typen';
import { pruefeAngaben, titelFehlt, Titelfeld, useAngaben, WeitereFelder } from './Angaben';
import { Fehler, Kopf, Wahl } from './bausteine';
import { pruefeDaten, type Eingabe } from '@cdp/regeln/kalender';
import { Datumswahl } from './Datumswahl';

export function Neu() {
  const navigate = useNavigate();
  const [art, setArt] = useState<Termin['art']>('treffen');
  const [modus, setModus] = useState<'fest' | 'abstimmen'>('fest');
  const angaben = useAngaben();
  const [tage, setTage] = useState<Eingabe[]>([]);
  const [zeitraeume, setZeitraeume] = useState<Eingabe[]>([]);
  const [fehler, setFehler] = useState('');
  const [laeuft, setLaeuft] = useState(false);
  /** Was zuletzt nicht ankam. Vielleicht fehlte nur die Antwort, dann hat der Server es schon. */
  const gescheitert = useRef<{ id: string; inhalt: string }>(undefined);

  const fest = art === 'treffen' && modus === 'fest';
  const wahl =
    art === 'ausflug'
      ? ({ modus: 'zeitraeume', daten: zeitraeume, aendere: setZeitraeume } as const)
      : fest
        ? ({ modus: 'ein', daten: tage.slice(0, 1), aendere: setTage } as const)
        : ({ modus: 'tage', daten: tage, aendere: setTage } as const);

  async function anlegen() {
    if (laeuft) return;
    const fehlt = titelFehlt(angaben.felder);
    if (fehlt) return setFehler(fehlt);
    const geprueft = pruefeDaten(wahl.daten, wahl.modus);
    if (typeof geprueft === 'string') return setFehler(geprueft);
    if (art === 'treffen' && !fest && geprueft.length < 2)
      return setFehler('Wähle mindestens zwei Tage, damit es etwas abzustimmen gibt.');
    const eingetragen = pruefeAngaben(angaben.felder);
    if (typeof eingetragen === 'string') return setFehler(eingetragen);
    const { von: tag, uhrzeit } = geprueft[0]!;
    const neu = {
      ...eingetragen,
      ...(fest ? { tag, uhrzeit: uhrzeit! } : { art, zeitraeume: geprueft }),
    };
    const inhalt = JSON.stringify(neu);
    const id =
      gescheitert.current?.inhalt === inhalt ? gescheitert.current.id : crypto.randomUUID();
    setLaeuft(true);
    setFehler('');
    try {
      await legeAn({ id, ...neu });
      await navigate({ to: '/termin/$id', params: { id }, replace: true });
    } catch {
      gescheitert.current = { id, inhalt };
      setFehler(SERVER_FEHLT);
    } finally {
      setLaeuft(false);
    }
  }

  return (
    <>
      <Kopf titel="Termin anlegen" />
      <form
        noValidate
        className="verlauf grid grid-cols-1 content-start gap-y-6 px-5 pt-3 pb-10 lg:grid-cols-2 lg:grid-rows-[auto_1fr] lg:gap-x-10 lg:px-10 xl:gap-x-16 xl:px-14"
        onSubmit={(e) => {
          e.preventDefault();
          void anlegen();
        }}
      >
        <div className="space-y-6">
          <Wahl
            name="Art des Termins"
            wert={art}
            waehle={setArt}
            optionen={[
              { wert: 'treffen', text: 'Treffen' },
              { wert: 'ausflug', text: 'Ausflug' },
            ]}
          />
          <Titelfeld
            {...angaben}
            placeholder={art === 'ausflug' ? 'Wochenende am See' : 'Pizza essen'}
          />
        </div>
        <div className="space-y-6 lg:col-start-2 lg:row-span-2 lg:row-start-1">
          {art === 'treffen' && (
            <Wahl
              name="Datum"
              className="h-11 text-[15px]"
              wert={modus}
              waehle={setModus}
              optionen={[
                { wert: 'fest', text: 'Datum steht fest' },
                { wert: 'abstimmen', text: 'Datum abstimmen' },
              ]}
            />
          )}
          <Datumswahl key={art} {...wahl} />
        </div>
        <div className="space-y-6">
          <WeitereFelder {...angaben} />
          {fehler && <Fehler>{fehler}</Fehler>}
          <button
            disabled={laeuft}
            className="h-13 w-full rounded-full bg-accent text-lg font-semibold text-on-accent active:scale-[.98] disabled:opacity-60 lg:w-fit lg:px-10"
          >
            {art === 'ausflug' ? 'Ausflug anlegen' : 'Treffen anlegen'}
          </button>
        </div>
      </form>
    </>
  );
}
