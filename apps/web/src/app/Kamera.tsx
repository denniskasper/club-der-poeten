import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { qrScan } from '@/geraet/qrscan';
import { Fehler } from './bausteine';

export const flaeche =
  'mx-auto mt-8 grid aspect-square w-full max-w-72 place-items-center rounded-3xl';
export const schritte = 'mt-8 list-decimal space-y-2 pl-5 text-[17px] marker:text-soft';

export const SPEICHERN =
  'Der Zugang ließ sich auf diesem Gerät nicht speichern. Öffne die App nicht im privaten Modus.';

/** Woran es liegt, dass kein Kamerabild kommt. `sonst` nennt den Weg ohne Kamera. */
function kamerafehler(fehler: unknown, sonst: string) {
  const name = fehler instanceof DOMException ? fehler.name : '';
  if (name === 'NotAllowedError')
    return 'Erlaube „Club der Poeten“ in den Einstellungen deines Browsers die Kamera, dann kannst du scannen.';
  if (name === 'NotFoundError') return `Keine Kamera gefunden. Schließ eine an oder ${sonst}.`;
  if (!navigator.mediaDevices)
    return `Dieser Browser kann nicht scannen. Öffne die App in Safari oder Chrome oder ${sonst}.`;
  return 'Die Kamera lässt sich nicht öffnen. Schließ andere Apps, die sie gerade benutzen.';
}

const PAUSE_MS = 1000;

/**
 * Das Kamerabild. Sieht es einen QR-Code, läuft `gefunden` und sagt, was daran nicht stimmt. Ohne
 * Fehler geht die Kamera aus, und `fertig` führt weiter.
 */
export function Kamera({
  gefunden,
  sonst,
  fertig,
}: {
  gefunden: (code: string) => Promise<string | undefined>;
  /** Was ohne Kamera hilft, etwa „melde dich per E-Mail an“. */
  sonst: string;
  fertig?: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [versuch, setVersuch] = useState(0);
  const [gesperrt, setGesperrt] = useState(false);
  const [fehler, setFehler] = useState('');
  const pruefe = useEffectEvent(gefunden);
  const beende = useEffectEvent(() => fertig?.());
  const erklaere = useEffectEvent((f: unknown) => setFehler(kamerafehler(f, sonst)));

  useEffect(() => {
    const ende = new AbortController();
    // Die Kamera sieht denselben Code viele Male. Ging etwas schief, zählt nach einer Pause der
    // nächste Blick wieder.
    let laeuft = false;
    const sieh = async (code: string) => {
      if (laeuft) return;
      laeuft = true;
      const text = await pruefe(code);
      if (ende.signal.aborted) return;
      if (text) {
        setFehler(text);
        setTimeout(() => (laeuft = false), PAUSE_MS);
        return;
      }
      ende.abort();
      beende();
    };
    qrScan
      .starte(video.current!, (code) => void sieh(code), ende.signal)
      .catch((f) => {
        if (ende.signal.aborted) return;
        ende.abort();
        setGesperrt(true);
        erklaere(f);
      });
    return () => ende.abort();
  }, [versuch]);

  return (
    <>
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
    </>
  );
}
