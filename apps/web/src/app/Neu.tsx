import { useNavigate } from '@tanstack/react-router';
import { useRef, useState } from 'react';
import { istKartenlink, nameAusLink } from '@cdp/regeln/ort';
import { TERMIN_HOECHSTENS } from '@cdp/regeln/schnittstelle';
import { legeAn } from '@/domain/termine';
import { SERVER_FEHLT } from '@/server/zugang';
import type { Termin } from '@cdp/regeln/typen';
import { feldStil, Kopf, Wahl } from './bausteine';
import { pruefeDaten, type Eingabe } from '@cdp/regeln/kalender';
import { IM_TERMIN } from './bereiche';
import { Datumswahl } from './Datumswahl';

export function Neu() {
  const navigate = useNavigate();
  const [art, setArt] = useState<Termin['art']>('treffen');
  const [modus, setModus] = useState<'fest' | 'abstimmen'>('fest');
  const [titel, setTitel] = useState('');
  const [ort, setOrt] = useState('');
  const [kartenlink, setKartenlink] = useState('');
  const [notiz, setNotiz] = useState('');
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
    if (!titel.trim()) return setFehler('Gib dem Termin einen Titel.');
    const geprueft = pruefeDaten(wahl.daten, wahl.modus);
    if (typeof geprueft === 'string') return setFehler(geprueft);
    if (art === 'treffen' && !fest && geprueft.length < 2)
      return setFehler('Wähle mindestens zwei Tage, damit es etwas abzustimmen gibt.');
    const link = kartenlink.trim();
    if (link && !istKartenlink(link))
      return setFehler('Füge als Kartenlink nur einen Link ein, der mit https:// beginnt.');
    if (link.length > TERMIN_HOECHSTENS.kartenlink)
      return setFehler('Der Kartenlink ist zu lang. Kopiere ihn in Google Maps über „Teilen“.');
    const { von: tag, uhrzeit } = geprueft[0]!;
    const treffen = {
      titel: titel.trim(),
      tag,
      uhrzeit: uhrzeit!,
      ort: ort.trim() || undefined,
      kartenlink: link || undefined,
      notiz: notiz.trim() || undefined,
    };
    const inhalt = JSON.stringify(treffen);
    const id =
      gescheitert.current?.inhalt === inhalt ? gescheitert.current.id : crypto.randomUUID();
    setLaeuft(true);
    setFehler('');
    try {
      await legeAn({ id, ...treffen });
      await navigate({ to: '/termin/$id', params: { id }, replace: true });
    } catch {
      gescheitert.current = { id, inhalt };
      setFehler(SERVER_FEHLT);
    } finally {
      setLaeuft(false);
    }
  }

  const beschriftung = 'mb-1.5 block text-[15px] font-semibold';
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
          {IM_TERMIN.ausflug && (
            <Wahl
              name="Art des Termins"
              wert={art}
              waehle={setArt}
              optionen={[
                { wert: 'treffen', text: 'Treffen' },
                { wert: 'ausflug', text: 'Ausflug' },
              ]}
            />
          )}
          <label className="block">
            <span className={beschriftung}>Titel</span>
            <input
              className={feldStil}
              value={titel}
              maxLength={TERMIN_HOECHSTENS.titel}
              placeholder={art === 'ausflug' ? 'Wochenende am See' : 'Pizza essen'}
              onChange={(e) => setTitel(e.target.value)}
            />
          </label>
        </div>
        <div className="space-y-6 lg:col-start-2 lg:row-span-2 lg:row-start-1">
          {IM_TERMIN.abstimmen && art === 'treffen' && (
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
          <label className="block">
            <span className={beschriftung}>Ort (freiwillig)</span>
            <input
              className={feldStil}
              value={ort}
              maxLength={TERMIN_HOECHSTENS.ort}
              onChange={(e) => setOrt(e.target.value)}
            />
          </label>
          <label className="block">
            <span className={beschriftung}>Google-Maps-Link (freiwillig)</span>
            <input
              type="url"
              autoComplete="off"
              className={feldStil}
              value={kartenlink}
              placeholder="https://maps.app.goo.gl/…"
              onChange={(e) => {
                const link = e.target.value;
                setKartenlink(link);
                if (!ort.trim())
                  setOrt(nameAusLink(link.trim())?.slice(0, TERMIN_HOECHSTENS.ort) ?? ort);
              }}
            />
          </label>
          <label className="block">
            <span className={beschriftung}>Notiz (freiwillig)</span>
            <textarea
              rows={3}
              className={`${feldStil} h-auto resize-none py-3`}
              value={notiz}
              maxLength={TERMIN_HOECHSTENS.notiz}
              onChange={(e) => setNotiz(e.target.value)}
            />
          </label>
          {fehler && (
            <p role="alert" className="font-semibold">
              {fehler}
            </p>
          )}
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
