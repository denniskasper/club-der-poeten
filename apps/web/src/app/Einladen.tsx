import { tagText, uhrzeit, zeitIso } from '@cdp/regeln/datum';
import type { Einladung, NeueEinladung } from '@cdp/regeln/schnittstelle';
import { useQuery } from '@tanstack/react-query';
import { Check, Copy, Share } from 'lucide-react';
import { useRef, useState } from 'react';
import { mitglied } from '@/domain/mitglieder';
import { abfragen, Ablehnung, frage, sende } from '@/server/anfrage';
import { SERVER_FEHLT } from '@/server/zugang';
import { beschriftung, Bild, Kopf } from './bausteine';
import { useIch } from './ich';

/** „Gilt bis morgen um 18:30“ */
function giltBis({ laeuftAb }: Einladung) {
  const zeit = zeitIso(new Date(laeuftAb));
  const tag = tagText(zeit).replace(/^(Heute|Morgen)$/, (t) => t.toLowerCase());
  return `Gilt bis ${tag} um ${uhrzeit(zeit)}`;
}

export function Einladen() {
  const ich = useIch();
  const { data: offen = [], isSuccess } = useQuery({
    queryKey: ['einladungen'],
    queryFn: () => frage<Einladung[]>('/einladungen'),
  });
  const [neu, setNeu] = useState<NeueEinladung>();
  const [fehler, setFehler] = useState('');
  const [laeuft, setLaeuft] = useState(false);
  // Benutzt oder zurückgezogen: Dann nützt der Link niemandem mehr.
  const zeigeNeu = neu && offen.some((e) => e.id === neu.id);

  async function versuche(aktion: () => Promise<void>) {
    if (laeuft) return;
    setLaeuft(true);
    setFehler('');
    try {
      await aktion();
    } catch (f) {
      setFehler(
        f instanceof Ablehnung && f.status === 409
          ? 'Der Link wurde gerade benutzt oder ist abgelaufen.'
          : SERVER_FEHLT,
      );
    } finally {
      // Auch ohne offene Verbindung stimmt danach die Liste.
      await abfragen.invalidateQueries({ queryKey: ['einladungen'] });
      setLaeuft(false);
    }
  }

  return (
    <>
      <Kopf titel="Leute einladen" />
      <div className="verlauf px-5 pt-3 pb-10 lg:pr-[calc(100%-32rem)] lg:pl-10 xl:pl-14">
        <h1 className="text-3xl font-bold tracking-tight text-balance">
          Schick einen Link, und jemand Neues ist dabei
        </h1>
        <p className="mt-3 text-[17px] text-soft">
          Jeder Link gilt für eine Person und sieben Tage.
        </p>
        {zeigeNeu && <NeuerLink key={neu.id} token={neu.token} />}
        <button
          disabled={laeuft}
          className={`mt-6 h-13 w-full rounded-full text-lg font-semibold active:scale-[.98] disabled:opacity-60 ${zeigeNeu ? 'bg-tint/12 hover:bg-tint/20' : 'bg-accent text-on-accent'}`}
          onClick={() =>
            void versuche(async () => setNeu(await sende<NeueEinladung>('POST', '/einladungen')))
          }
        >
          {zeigeNeu ? 'Noch einen Link erstellen' : 'Einladungslink erstellen'}
        </button>
        {fehler && (
          <p role="alert" className="mt-4 font-semibold">
            {fehler}
          </p>
        )}
        {isSuccess && offen.length > 0 && (
          <section className="mt-12">
            <h2 id="offen" className="mb-2 text-2xl font-bold tracking-tight">
              Offene Einladungen
            </h2>
            <ul aria-labelledby="offen" className="divide-y divide-line">
              {offen.map((e) => (
                <li key={e.id} className="flex min-h-16 items-center gap-3 py-2">
                  <Bild m={mitglied(e.von)} />
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold wrap-anywhere">
                      Von {e.von === ich ? 'dir' : mitglied(e.von).name}
                    </p>
                    <p className="text-[15px] text-soft">{giltBis(e)}</p>
                  </div>
                  <button
                    disabled={laeuft}
                    className="min-h-11 shrink-0 font-semibold text-accent"
                    onClick={() => void versuche(() => sende('DELETE', `/einladungen/${e.id}`))}
                  >
                    Zurückziehen
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </>
  );
}

/** Den Link kennt nur dieses Gerät und nur, solange die Seite offen ist. */
function NeuerLink({ token }: { token: string }) {
  const link = `${location.origin}/einladung#${token}`;
  const feld = useRef<HTMLInputElement>(null);
  const [kopiert, setKopiert] = useState(false);
  const teilbar = 'share' in navigator;
  const knopf = (haupt: boolean) =>
    `flex h-12 flex-1 items-center justify-center gap-2 rounded-full font-semibold active:scale-[.98] ${haupt ? 'bg-accent text-on-accent' : 'bg-tint/12 hover:bg-tint/20'}`;

  async function kopiere() {
    try {
      await navigator.clipboard.writeText(link);
      setKopiert(true);
    } catch {
      // Ohne Erlaubnis bleibt der Link markiert, dann geht es von Hand.
      feld.current?.select();
    }
  }

  return (
    <section data-entwurf className="mt-6 rounded-3xl bg-eigene p-5">
      <label>
        <span className={beschriftung}>Einladungslink</span>
        <input
          ref={feld}
          readOnly
          value={link}
          className="w-full truncate bg-transparent text-[17px]"
          onFocus={(e) => e.target.select()}
        />
      </label>
      <div className="mt-4 flex gap-2">
        {teilbar && (
          <button
            className={knopf(true)}
            // Bricht jemand das Teilen ab, ist nichts zu tun.
            onClick={() => void navigator.share({ url: link }).catch(() => {})}
          >
            <Share size={20} />
            Teilen
          </button>
        )}
        <button className={knopf(!teilbar)} onClick={() => void kopiere()}>
          {kopiert ? <Check size={20} /> : <Copy size={20} />}
          <span aria-live="polite">{kopiert ? 'Kopiert' : 'Kopieren'}</span>
        </button>
      </div>
      <p className="mt-4 text-[15px]">
        Schick ihn gleich weiter. Sobald du diese Seite verlässt, wird er nicht mehr angezeigt.
      </p>
    </section>
  );
}
