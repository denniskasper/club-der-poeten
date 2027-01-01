import { uhrzeit, verlaufTagText, zeitIso } from '@cdp/regeln/datum';
import type { Geraet } from '@cdp/regeln/schnittstelle';
import { useQuery } from '@tanstack/react-query';
import { Laptop, LogOut, Smartphone } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { anzahlUngesendet } from '@/chat/postausgang';
import { Ablehnung, frage } from '@/server/anfrage';
import { useZugriff, type Abgemeldet } from '@/server/schluessel';
import { meldeGeraetAb, useWiederherstellung } from '@/server/wiederherstellung';
import { meldeAb, SERVER_FEHLT, verlasseGruppe } from '@/server/zugang';
import { Fehler } from './bausteine';
import { useIch } from './ich';
import { Codekarte } from './Wiederherstellung';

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
  const { data: wiederherstellung } = useWiederherstellung();
  const [abgemeldet, setAbgemeldet] = useState<Abgemeldet>();
  if (!geraete) return null;
  const code = wiederherstellung?.code;
  return (
    <section className="mt-12">
      <h2 id="geraete" className="mb-2 text-2xl font-bold tracking-tight">
        Deine Geräte
      </h2>
      <ul aria-labelledby="geraete" className="divide-y divide-line">
        {geraete.map((g) => (
          <Zeile key={g.id} geraet={g} fertig={setAbgemeldet} />
        ))}
      </ul>
      <p role="status" className={abgemeldet ? 'mt-3 text-[17px]' : ''}>
        {abgemeldet && 'Das Gerät ist abgemeldet.'}
        {abgemeldet === 'neuerCode' && ' Dein alter Wiederherstellungscode gilt nicht mehr.'}
        {abgemeldet === 'alterCode' &&
          wiederherstellung?.vorhanden &&
          ' Dein Wiederherstellungscode gilt weiter. Schalte dieses Gerät frei und erstelle dann einen neuen.'}
      </p>
      {code?.ersetzt && (
        <div className="mt-4">
          <Codekarte key={code.kennung} {...code} />
        </div>
      )}
    </section>
  );
}

function Zeile({ geraet: g, fertig }: { geraet: Geraet; fertig: (wie: Abgemeldet) => void }) {
  const ich = useIch();
  const { data: zugriff } = useZugriff();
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
          tu={async () => fertig(await meldeGeraetAb(ich, g.id))}
          abbrechen={() => setFragt(false)}
        >
          Dort ist dann nichts Neues mehr zu lesen. Deine offenen Einladungslinks werden ungültig.{' '}
          {zugriff?.schluessel
            ? 'Auch dein Wiederherstellungscode gilt dann nicht mehr, du bekommst gleich einen neuen.'
            : 'Dein Wiederherstellungscode gilt weiter, weil dieses Gerät den Chat noch nicht lesen kann. Erstelle nach dem Freischalten einen neuen.'}
        </Rueckfrage>
      )}
    </li>
  );
}

/** Beim Abmelden und Verlassen gehen sie verloren. */
function Ungesendetes() {
  const [anzahl] = useState(anzahlUngesendet);
  if (!anzahl) return null;
  return (
    <strong className="mb-3 block font-semibold">
      {anzahl === 1
        ? 'Eine Nachricht ist noch nicht gesendet und geht dabei verloren.'
        : `${anzahl} Nachrichten sind noch nicht gesendet und gehen dabei verloren.`}
    </strong>
  );
}

/** Die Zeile im Profil, mit der man dieses Gerät abmeldet. */
export function Abmelden({ className }: { className: string }) {
  const [fragt, setFragt] = useState(false);
  if (!fragt)
    return (
      <button className={className} onClick={() => setFragt(true)}>
        <LogOut size={22} className="text-accent" />
        <span className="font-semibold">Abmelden</span>
      </button>
    );
  return (
    <div className="pt-4">
      <h2 className="text-lg font-bold">Dieses Gerät abmelden?</h2>
      <Rueckfrage
        name="Dieses Gerät abmelden"
        knopf="Ja, abmelden"
        tu={meldeAb}
        abbrechen={() => setFragt(false)}
      >
        <Ungesendetes />
        Hier ist dann nichts mehr zu lesen. Um zurückzukommen, meldest du dich neu an und brauchst
        einen QR-Code von einem anderen Gerät oder deinen Wiederherstellungscode.
      </Rueckfrage>
    </div>
  );
}

export function Verlassen() {
  const ich = useIch();
  const [fragt, setFragt] = useState(false);
  if (!fragt)
    return (
      <button
        className="mt-10 block min-h-11 self-start font-semibold text-soft"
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
        beiKonflikt={NIEMAND_SONST}
        abbrechen={() => setFragt(false)}
      >
        <Ungesendetes />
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
  beiKonflikt = SERVER_FEHLT,
  abbrechen,
  children,
}: {
  name: string;
  knopf: string;
  tu: () => Promise<void>;
  /** Was die App sagt, wenn der Server es nicht erlaubt. */
  beiKonflikt?: string;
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
      setFehler(f instanceof Ablehnung && f.status === 409 ? beiKonflikt : SERVER_FEHLT);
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
      {fehler && <Fehler className="mt-4">{fehler}</Fehler>}
    </div>
  );
}

const NIEMAND_SONST =
  'Außer dir kann noch niemand den Chat lesen. Hilf erst einem anderen Mitglied mit „Gerät hinzufügen“, dann kannst du gehen.';
