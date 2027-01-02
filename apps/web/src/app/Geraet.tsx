import { alsZugangscode, type Gruppenschluessel } from '@cdp/regeln/verschluesselung';
import { Link, useNavigate, useRouterState } from '@tanstack/react-router';
import { ChevronRight, CircleAlert, CircleCheck } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { encode } from 'uqr';
import { erstelleGeraetecode, schliesseGeraetecode, useCodestand } from '@/server/geraetecode';
import { uebernimmCode, useZugriff } from '@/server/schluessel';
import { SERVER_FEHLT } from '@/server/zugang';
import { Fehler, Kopf } from './bausteine';
import { flaeche, Kamera, schritte, SPEICHERN } from './Kamera';

/** Zeigt den Code, oder scannt ihn, wenn dieses Gerät selbst noch keinen Zugang hat. */
export function Geraet({ fuer }: { fuer?: 'mich' | 'mitglied' }) {
  const { data, isError } = useZugriff();
  if (data) return <Seite {...data} fuer={fuer} />;
  if (!isError) return null;
  return (
    <Rahmen titel="Gerät hinzufügen">
      <Fehler>{SERVER_FEHLT}</Fehler>
    </Rahmen>
  );
}

function Seite({
  schluessel,
  abgelehnt,
  fuer,
}: {
  schluessel?: Gruppenschluessel;
  abgelehnt?: true;
  fuer?: 'mich' | 'mitglied';
}) {
  // Nach dem Scannen geht es zum Chat. Bis dahin soll nicht noch der eigene Code aufblitzen.
  const [zeigt, setZeigt] = useState(!!schluessel);
  // Gilt inzwischen ein neuer Schlüssel, der hier nicht ankam, hilft der alte Code niemandem mehr.
  if (zeigt && !schluessel) setZeigt(false);
  if (!zeigt || !schluessel) return <Scannen />;
  // Dieses Gerät braucht selbst Hilfe. Ein eigenes neues käme auch nicht weiter.
  if (abgelehnt || fuer === 'mitglied')
    return <Zeigen schluessel={schluessel} abgelehnt={abgelehnt} />;
  return fuer === 'mich' ? <EigenesGeraet schluessel={schluessel} /> : <Auswahl />;
}

/** Nur der Code für ein eigenes Gerät meldet auch an. Deshalb fragt die App vorher. */
function Auswahl() {
  const wahl = (fuer: 'mich' | 'mitglied', titel: string, text: string) => (
    <li>
      <Link
        to="/geraet"
        search={{ fuer }}
        className="flex min-h-20 items-center gap-3 rounded-2xl bg-eigene py-4 pr-3 pl-5 leading-snug active:scale-[.98]"
      >
        <span className="flex-1">
          <span className="block text-lg font-semibold">{titel}</span>
          <span className="mt-0.5 block text-soft">{text}</span>
        </span>
        <ChevronRight size={20} className="shrink-0 text-accent" />
      </Link>
    </li>
  );
  return (
    <Rahmen titel="Gerät hinzufügen">
      <h1 className={ueberschrift}>Wem gehört das neue Gerät?</h1>
      <ul className="mt-8 space-y-3">
        {wahl('mich', 'Mein neues Gerät', 'Der Code meldet es gleich an, ohne E-Mail.')}
        {wahl(
          'mitglied',
          'Anderes Mitglied',
          'Es meldet sich selbst per E-Mail an. Der Code macht nur die Nachrichten lesbar.',
        )}
      </ul>
    </Rahmen>
  );
}

/** Steht über jeder Seite, solange der Server nichts Neues von diesem Gerät annimmt. */
export function Sendehinweis() {
  const { data } = useZugriff();
  const aufDerSeite = useRouterState({ select: (s) => s.location.pathname === '/geraet' });
  return (
    <div role="status" className="shrink-0">
      {data?.abgelehnt && (
        <p className="flex items-start gap-3 bg-surface px-5 py-2.5 text-[15px] leading-snug">
          <CircleAlert size={18} className="mt-px shrink-0 text-fehler" aria-hidden />
          <span>
            <span className="font-semibold">Dieses Gerät kann gerade nichts Neues senden.</span>{' '}
            {!aufDerSeite && (
              <Link to="/geraet" className="font-semibold text-accent underline">
                So geht es weiter
              </Link>
            )}
          </span>
        </p>
      )}
    </div>
  );
}

/** Der Weg heraus. Er geht auch, wenn kein anderes Gerät mehr den Chat lesen kann. */
const SoGehtEsWeiter = () => (
  <>
    <p className="mt-3 text-[17px] text-soft">
      Ein Gerät wurde abgemeldet, und dieses kam erst danach dazu. Deshalb muss zur Sicherheit erst
      ein anderes helfen.
    </p>
    <ol className={schritte}>
      <li>
        Öffne die App auf einem Gerät, das schon vorher angemeldet war. Es kann auch einem anderen
        Mitglied gehören.
      </li>
      <li>Kann es den Chat nicht lesen, tippe dort auf „Code scannen“ und scanne diesen Code.</li>
      <li>Danach öffnet sich hier die Kamera. Scanne damit den Code von dort.</li>
    </ol>
    <p className="mt-6 text-soft">
      Gibt es so ein Gerät von dir nicht mehr, melde es im Profil unter „Deine Geräte“ ab.
    </p>
  </>
);

function Rahmen({ titel, children }: { titel: string; children: ReactNode }) {
  return (
    <>
      <Kopf titel={titel} />
      <div className="verlauf px-5 pt-3 pb-10 lg:pr-[calc(100%-32rem)] lg:pl-10 xl:pl-14">
        {children}
      </div>
    </>
  );
}

const ueberschrift = 'text-3xl font-bold tracking-tight text-balance';

const SICHTBAR_MS = 60_000;

/** Wie viele Sekunden ein Code noch zu sehen ist. */
function useRest(bis: number) {
  const [jetzt, setJetzt] = useState(Date.now);
  // Im Hintergrund stehen Timer still, deshalb zählt die Uhr.
  useEffect(() => {
    const t = setInterval(() => setJetzt(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return Math.min(SICHTBAR_MS / 1000, Math.ceil((bis - jetzt) / 1000));
}

/** Der Code mit seiner Restzeit, danach der Knopf für einen neuen. */
function Ablaufend({ inhalt, rest, neu }: { inhalt: string; rest: number; neu: () => void }) {
  return (
    <>
      <div className={`${flaeche} bg-white p-4 text-[#0a1428] ring-1 ring-line`}>
        {rest > 0 ? (
          <QrCode inhalt={inhalt} />
        ) : (
          <button
            className="h-12 rounded-full bg-[#0b4dff] px-6 font-semibold text-white"
            onClick={neu}
          >
            Neuen Code zeigen
          </button>
        )}
      </div>
      <p className="mt-4 text-center text-soft tabular-nums">
        {rest > 0
          ? `Verschwindet in ${rest} ${rest === 1 ? 'Sekunde' : 'Sekunden'}`
          : 'Der Code ist ausgeblendet.'}
      </p>
    </>
  );
}

/** Zeigt so lange Codes, bis sich ein Gerät damit angemeldet hat. */
function EigenesGeraet({ schluessel }: { schluessel: Gruppenschluessel }) {
  const [angemeldet, setAngemeldet] = useState<string>();
  const titel = useRef<HTMLHeadingElement>(null);
  useEffect(() => titel.current?.focus(), [angemeldet]);
  if (!angemeldet) return <Anmeldecode kennung={schluessel.kennung} fertig={setAngemeldet} />;
  return (
    <Rahmen titel="Gerät hinzufügen">
      <CircleCheck size={44} className="mt-4 mb-4 text-accent" aria-hidden />
      <h1 ref={titel} tabIndex={-1} className={`${ueberschrift} outline-none`}>
        Dein neues Gerät ist angemeldet
      </h1>
      {/* Lüde die Seite für eine neue Version neu, stünde hier statt der Warnung ein neuer Code. */}
      <p data-entwurf className="mt-3 text-[17px]">
        <b className="font-semibold">{angemeldet}</b> steht jetzt unter „Deine Geräte“. Ist das
        nicht dein Gerät, melde es dort sofort ab.
      </p>
      <Link
        to="/profil"
        className="mt-8 grid h-13 w-full place-items-center rounded-full bg-accent text-lg font-semibold text-on-accent active:scale-[.98]"
      >
        Deine Geräte ansehen
      </Link>
    </Rahmen>
  );
}

/** `kennung` ist die des Schlüssels: Nach einem Wechsel braucht es einen neuen Code. */
function Anmeldecode({ kennung, fertig }: { kennung: string; fertig: (geraet: string) => void }) {
  const [runde, setRunde] = useState(0);
  const [code, setCode] = useState<{ id: string; inhalt: string; bis: number }>();
  const [fehler, setFehler] = useState(false);
  const { data: stand } = useCodestand(code?.id);
  const rest = useRest(code?.bis ?? 0);
  const angemeldet = stand?.angemeldet;

  useEffect(() => {
    if (angemeldet) fertig(angemeldet);
  }, [angemeldet, fertig]);

  useEffect(() => {
    let zu = false;
    let id: string | undefined;
    // Ab der Anfrage gerechnet, denn beim Server läuft die Zeit schon vor der Antwort.
    const bis = Date.now() + SICHTBAR_MS;
    erstelleGeraetecode().then(
      (neu) => {
        if (zu) return schliesseGeraetecode(neu.id);
        id = neu.id;
        setCode({ ...neu, bis });
      },
      () => zu || setFehler(true),
    );
    const schliesse = () => {
      zu = true;
      if (id) schliesseGeraetecode(id);
    };
    // Kommt die Seite aus dem Zwischenspeicher des Browsers zurück, gilt der Code nicht mehr.
    const beimVerlassen = () => {
      schliesse();
      setCode((c) => c && { ...c, bis: 0 });
    };
    addEventListener('pagehide', beimVerlassen);
    return () => {
      removeEventListener('pagehide', beimVerlassen);
      schliesse();
      setCode(undefined);
      setFehler(false);
    };
  }, [runde, kennung]);

  const neu = () => setRunde((r) => r + 1);
  return (
    <Rahmen titel="Gerät hinzufügen">
      <h1 className={ueberschrift}>Scanne den Code mit deinem neuen Gerät</h1>
      <p className="mt-3 text-[17px]">
        <strong className="font-semibold">Wer ihn scannt, ist als du angemeldet.</strong> Zeig ihn
        niemandem.
      </p>
      {code ? (
        <Ablaufend inhalt={code.inhalt} rest={stand?.gilt === false ? 0 : rest} neu={neu} />
      ) : (
        <div className={`${flaeche} bg-surface`}>
          {fehler && (
            <button
              className="h-12 rounded-full bg-accent px-6 font-semibold text-on-accent"
              onClick={neu}
            >
              Noch einmal versuchen
            </button>
          )}
        </div>
      )}
      {fehler && <Fehler className="mt-4">{SERVER_FEHLT}</Fehler>}
      <ol className={schritte}>
        <li>Öffne „Club der Poeten“ auf dem neuen Gerät.</li>
        <li>Tippe dort auf „Mit QR-Code anmelden“.</li>
        <li>Halte die Kamera auf diesen Code.</li>
      </ol>
      <p className="mt-6 text-soft">Scanne in der App, nicht mit der Kamera-App.</p>
    </Rahmen>
  );
}

function Zeigen({ schluessel, abgelehnt }: { schluessel: Gruppenschluessel; abgelehnt?: true }) {
  const [bis, setBis] = useState(() => Date.now() + SICHTBAR_MS);
  const rest = useRest(bis);
  return (
    <Rahmen titel="Gerät hinzufügen">
      <h1 className={ueberschrift}>
        {abgelehnt ? 'So kann dieses Gerät wieder senden' : 'Scanne den Code mit dem neuen Gerät'}
      </h1>
      {abgelehnt && <SoGehtEsWeiter />}
      <Ablaufend
        inhalt={alsZugangscode(schluessel)}
        rest={rest}
        neu={() => setBis(Date.now() + SICHTBAR_MS)}
      />
      {!abgelehnt && (
        <ol className={schritte}>
          <li>Öffne „Club der Poeten“ auf dem neuen Gerät und melde dich per E-Mail an.</li>
          <li>Öffne dort den Chat und tippe auf „Code scannen“.</li>
          <li>Halte die Kamera auf diesen Code.</li>
        </ol>
      )}
      <p className="mt-6 text-soft">
        Scanne in der App, nicht mit der Kamera-App. Zeig den Code nur Leuten aus dem Club.
      </p>
    </Rahmen>
  );
}

function QrCode({ inhalt }: { inhalt: string }) {
  const { data, size } = encode(inhalt, { ecc: 'M', border: 2 });
  const felder = data.flatMap((zeile, y) =>
    zeile.map((dunkel, x) => (dunkel ? `M${x} ${y}h1v1h-1z` : '')),
  );
  return (
    <svg
      viewBox={`0 0 ${size} ${size}`}
      className="w-full"
      shapeRendering="crispEdges"
      role="img"
      aria-label="QR-Code"
    >
      <path d={felder.join('')} fill="currentColor" />
    </svg>
  );
}

const FALSCH =
  'Dieser Code gehört nicht zu diesem Club. Den richtigen findest du unter „Gerät hinzufügen“.';

function Scannen() {
  const navigate = useNavigate();
  const gefunden = async (code: string) => {
    try {
      if (!(await uebernimmCode(code))) return FALSCH;
    } catch {
      return SPEICHERN;
    }
  };
  return (
    <Rahmen titel="Code scannen">
      <h1 className={ueberschrift}>Halte die Kamera auf den Code</h1>
      <Kamera
        gefunden={gefunden}
        sonst="gib deinen Wiederherstellungscode ein"
        fertig={() => void navigate({ to: '/chat', replace: true })}
      />
      <SoBekommstDuDenCode />
      <Link
        to="/wiederherstellung"
        className="mt-4 flex min-h-11 w-fit items-center font-semibold text-accent"
      >
        Wiederherstellungscode eingeben
      </Link>
    </Rahmen>
  );
}

/** Steht auch im Chat, solange dieses Gerät ihn nicht lesen kann. */
export function SoBekommstDuDenCode() {
  return (
    <ol className={schritte}>
      <li>Nimm ein Gerät, das den Chat schon zeigt, oder bitte ein anderes Mitglied darum.</li>
      <li>Öffne dort das Profil und tippe auf „Gerät hinzufügen“.</li>
      <li>Scanne den Code hier in der App, nicht mit der Kamera-App.</li>
    </ol>
  );
}
