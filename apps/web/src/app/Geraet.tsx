import { alsZugangscode, type Gruppenschluessel } from '@cdp/regeln/verschluesselung';
import { Link, useNavigate, useRouterState } from '@tanstack/react-router';
import { CircleAlert } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { encode } from 'uqr';
import { qrScan } from '@/geraet/qrscan';
import { uebernimmCode, useZugriff } from '@/server/schluessel';
import { SERVER_FEHLT } from '@/server/zugang';
import { Fehler, Kopf } from './bausteine';

/** Zeigt den Code, oder scannt ihn, wenn dieses Gerät selbst noch keinen Zugang hat. */
export function Geraet() {
  const { data, isError } = useZugriff();
  if (data) return <Seite {...data} />;
  if (!isError) return null;
  return (
    <Rahmen titel="Gerät hinzufügen">
      <Fehler>{SERVER_FEHLT}</Fehler>
    </Rahmen>
  );
}

function Seite({ schluessel, abgelehnt }: { schluessel?: Gruppenschluessel; abgelehnt?: true }) {
  // Nach dem Scannen geht es zum Chat. Bis dahin soll nicht noch der eigene Code aufblitzen.
  const [zeigt, setZeigt] = useState(!!schluessel);
  // Gilt inzwischen ein neuer Schlüssel, der hier nicht ankam, hilft der alte Code niemandem mehr.
  if (zeigt && !schluessel) setZeigt(false);
  return zeigt && schluessel ? (
    <Zeigen schluessel={schluessel} abgelehnt={abgelehnt} />
  ) : (
    <Scannen />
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
const flaeche = 'mx-auto mt-8 grid aspect-square w-full max-w-72 place-items-center rounded-3xl';
const schritte = 'mt-8 list-decimal space-y-2 pl-5 text-[17px] marker:text-soft';

const SICHTBAR_MS = 60_000;

function Zeigen({ schluessel, abgelehnt }: { schluessel: Gruppenschluessel; abgelehnt?: true }) {
  const [bis, setBis] = useState(() => Date.now() + SICHTBAR_MS);
  const [jetzt, setJetzt] = useState(Date.now);
  // Im Hintergrund stehen Timer still, deshalb zählt die Uhr.
  useEffect(() => {
    const t = setInterval(() => setJetzt(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const rest = Math.min(SICHTBAR_MS / 1000, Math.ceil((bis - jetzt) / 1000));
  return (
    <Rahmen titel="Gerät hinzufügen">
      <h1 className={ueberschrift}>
        {abgelehnt ? 'So kann dieses Gerät wieder senden' : 'Scanne den Code mit dem neuen Gerät'}
      </h1>
      {abgelehnt && <SoGehtEsWeiter />}
      <div className={`${flaeche} bg-white p-4 text-[#0a1428] ring-1 ring-line`}>
        {rest > 0 ? (
          <QrCode inhalt={alsZugangscode(schluessel)} />
        ) : (
          <button
            className="h-12 rounded-full bg-[#0b4dff] px-6 font-semibold text-white"
            onClick={() => {
              setJetzt(Date.now());
              setBis(Date.now() + SICHTBAR_MS);
            }}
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
      {!abgelehnt && (
        <ol className={schritte}>
          <li>Öffne „Club der Poeten“ auf dem neuen Gerät und melde dich an.</li>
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
export const SPEICHERN =
  'Der Zugang ließ sich auf diesem Gerät nicht speichern. Öffne die App nicht im privaten Modus.';

/** Woran es liegt, dass kein Kamerabild kommt. */
const kamerafehler = (fehler: unknown) =>
  fehler instanceof DOMException && fehler.name === 'NotAllowedError'
    ? 'Erlaube „Club der Poeten“ in den Einstellungen deines Browsers die Kamera, dann kannst du scannen.'
    : 'Die Kamera lässt sich nicht öffnen. Schließ andere Apps, die sie gerade benutzen.';

function Scannen() {
  const navigate = useNavigate();
  const video = useRef<HTMLVideoElement>(null);
  const [versuch, setVersuch] = useState(0);
  const [gesperrt, setGesperrt] = useState(false);
  const [fehler, setFehler] = useState('');

  useEffect(() => {
    const ende = new AbortController();
    // Die Kamera sieht denselben Code viele Male. Ging etwas schief, zählt der nächste Blick wieder.
    let laeuft = false;
    const gefunden = async (code: string) => {
      if (laeuft) return;
      laeuft = true;
      try {
        if (!(await uebernimmCode(code))) return setFehler(FALSCH);
        if (ende.signal.aborted) return;
        ende.abort();
        void navigate({ to: '/chat', replace: true });
      } catch {
        setFehler(SPEICHERN);
      } finally {
        laeuft = false;
      }
    };
    qrScan
      .starte(video.current!, (code) => void gefunden(code), ende.signal)
      .catch((f) => {
        if (ende.signal.aborted) return;
        ende.abort();
        setGesperrt(true);
        setFehler(kamerafehler(f));
      });
    return () => ende.abort();
  }, [versuch, navigate]);

  return (
    <Rahmen titel="Code scannen">
      <h1 className={ueberschrift}>Halte die Kamera auf den Code</h1>
      <div className={`${flaeche} relative overflow-hidden bg-surface`}>
        <video
          ref={video}
          aria-label="Kamerabild"
          muted
          playsInline
          className={`absolute inset-0 size-full object-cover ${gesperrt ? 'invisible' : ''}`}
        />
        {gesperrt && (
          <button
            className="h-12 rounded-full bg-accent px-6 font-semibold text-on-accent"
            onClick={() => {
              setGesperrt(false);
              setFehler('');
              setVersuch((v) => v + 1);
            }}
          >
            Noch einmal versuchen
          </button>
        )}
      </div>
      {fehler && <Fehler className="mt-4">{fehler}</Fehler>}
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
