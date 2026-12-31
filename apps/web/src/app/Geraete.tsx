import { uhrzeit, verlaufTagText, zeitIso } from '@cdp/regeln/datum';
import type { Geraet } from '@cdp/regeln/schnittstelle';
import { useQuery } from '@tanstack/react-query';
import { Laptop, Smartphone } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Ablehnung, frage } from '@/server/anfrage';
import { meldeGeraetAb } from '@/server/schluessel';
import { SERVER_FEHLT, verlasseGruppe } from '@/server/zugang';
import { useIch } from './ich';

/** „Zuletzt benutzt: Gestern, 18:30“ */
function zuletztText({ dieses, zuletzt }: Geraet) {
  const zeit = zeitIso(new Date(zuletzt));
  return `Zuletzt benutzt: ${dieses ? 'gerade eben' : `${verlaufTagText(zeit)}, ${uhrzeit(zeit)}`}`;
}

export function Geraete() {
  const { data: geraete } = useQuery({
    queryKey: ['geraete'],
    queryFn: () => frage<Geraet[]>('/geraete'),
  });
  if (!geraete) return null;
  return (
    <section className="mt-12">
      <h2 id="geraete" className="mb-2 text-2xl font-bold tracking-tight">
        Deine Geräte
      </h2>
      <ul aria-labelledby="geraete" className="divide-y divide-line">
        {geraete.map((g) => (
          <Zeile key={g.id} geraet={g} />
        ))}
      </ul>
    </section>
  );
}

function Zeile({ geraet: g }: { geraet: Geraet }) {
  const [fragt, setFragt] = useState(false);
  const Zeichen = /iPhone|iPad|Android/.test(g.name) ? Smartphone : Laptop;
  return (
    <li className="py-2">
      <div className="flex min-h-14 items-center gap-3">
        <Zeichen size={22} className="shrink-0 text-accent" />
        <div className="min-w-0 flex-1">
          <p className="font-semibold wrap-anywhere">{g.name}</p>
          <p className="text-[15px] text-soft">{zuletztText(g)}</p>
        </div>
        {g.dieses ? (
          <span className="shrink-0 rounded-full bg-eigene px-3 py-1 text-[15px] font-semibold">
            Dieses Gerät
          </span>
        ) : (
          !fragt && (
            <button
              className="min-h-11 shrink-0 font-semibold text-accent"
              aria-label={`${g.name} abmelden`}
              onClick={() => setFragt(true)}
            >
              Abmelden
            </button>
          )
        )}
      </div>
      {fragt && (
        <Rueckfrage
          name={`${g.name} abmelden`}
          knopf="Gerät abmelden"
          tu={() => meldeGeraetAb(g.id)}
          abbrechen={() => setFragt(false)}
        >
          Dort ist dann nichts Neues mehr zu lesen. Um es wieder zu benutzen, meldest du es neu an
          und scannst einen Code.
        </Rueckfrage>
      )}
    </li>
  );
}

export function Verlassen() {
  const ich = useIch();
  const [fragt, setFragt] = useState(false);
  if (!fragt)
    return (
      <button
        className="mt-10 block min-h-11 font-semibold text-soft"
        onClick={() => setFragt(true)}
      >
        Gruppe verlassen
      </button>
    );
  return (
    <section className="mt-12">
      <h2 className="text-2xl font-bold tracking-tight">Wirklich verlassen?</h2>
      <Rueckfrage
        name="Gruppe verlassen"
        knopf="Ja, Gruppe verlassen"
        tu={() => verlasseGruppe(ich)}
        abbrechen={() => setFragt(false)}
      >
        Du wirst auf allen Geräten abgemeldet und liest nichts Neues mehr. Dein Name und deine
        bisherigen Einträge bleiben für die anderen sichtbar. Zurück kommst du nur mit einer neuen
        Einladung.
      </Rueckfrage>
    </section>
  );
}

function Rueckfrage({
  name,
  knopf,
  tu,
  abbrechen,
  children,
}: {
  name: string;
  knopf: string;
  tu: () => Promise<void>;
  abbrechen: () => void;
  children: ReactNode;
}) {
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState('');

  async function bestaetige() {
    setLaeuft(true);
    setFehler('');
    try {
      await tu();
    } catch (f) {
      setFehler(f instanceof Ablehnung && f.status === 409 ? NIEMAND_SONST : SERVER_FEHLT);
      setLaeuft(false);
    }
  }

  return (
    <div data-entwurf role="group" aria-label={name} className="pt-1 pb-3">
      <p className="text-[17px]">{children}</p>
      <div className="mt-4 flex flex-wrap gap-2">
        <button
          disabled={laeuft}
          className="h-12 flex-auto rounded-full bg-accent px-5 font-semibold text-on-accent active:scale-[.98] disabled:opacity-60"
          onClick={() => void bestaetige()}
        >
          {knopf}
        </button>
        <button
          autoFocus
          disabled={laeuft}
          className="h-12 flex-auto rounded-full bg-tint/12 px-5 font-semibold hover:bg-tint/20 active:scale-[.98] disabled:opacity-60"
          onClick={abbrechen}
        >
          Abbrechen
        </button>
      </div>
      {fehler && (
        <p role="alert" className="mt-4 font-semibold">
          {fehler}
        </p>
      )}
    </div>
  );
}

const NIEMAND_SONST =
  'Außer dir kann noch niemand den Chat lesen. Hilf erst einem anderen Mitglied mit „Gerät hinzufügen“, dann kannst du gehen.';
