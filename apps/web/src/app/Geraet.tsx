import { alsZugangscode, type Gruppenschluessel } from '@cdp/regeln/verschluesselung';
import { Link, useNavigate } from '@tanstack/react-router';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { encode } from 'uqr';
import { qrScan } from '@/geraet/qrscan';
import { uebernimmCode, useZugriff } from '@/server/schluessel';
import { SERVER_FEHLT } from '@/server/zugang';
import { Kopf } from './bausteine';

/** Zeigt den Code, oder scannt ihn, wenn dieses Gerät selbst noch keinen Zugang hat. */
export function Geraet() {
  const { data, isError } = useZugriff();
  if (data) return <Seite schluessel={data.schluessel} />;
  if (!isError) return null;
  return (
    <Rahmen titel="Gerät hinzufügen">
      <p role="alert" className="font-semibold">
        {SERVER_FEHLT}
      </p>
    </Rahmen>
  );
}

function Seite({ schluessel }: { schluessel?: Gruppenschluessel }) {
  // Nach dem Scannen geht es zum Chat. Bis dahin soll nicht noch der eigene Code aufblitzen.
  const [amAnfang] = useState(schluessel);
  return amAnfang ? <Zeigen schluessel={schluessel ?? amAnfang} /> : <Scannen />;
}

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

function Zeigen({ schluessel }: { schluessel: Gruppenschluessel }) {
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
      <h1 className={ueberschrift}>Scanne den Code mit dem neuen Gerät</h1>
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
      <ol className={schritte}>
        <li>Öffne CDP auf dem neuen Gerät und melde dich an.</li>
        <li>Öffne dort den Chat und tippe auf „Code scannen“.</li>
        <li>Halte die Kamera auf diesen Code.</li>
      </ol>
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
    ? 'Erlaube CDP in den Einstellungen deines Browsers die Kamera, dann kannst du scannen.'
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
      {fehler && (
        <p role="alert" className="mt-4 text-center font-semibold text-balance">
          {fehler}
        </p>
      )}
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
