import { useCallback, useEffect, useRef, useState } from 'react';

/** In Sekunden. So lang darf eine Sprachnachricht höchstens sein. */
export const HOECHSTENS = 120;
const BALKEN = 36;
/** In Millisekunden. So oft wird die Lautstärke gemessen. */
export const TAKT = 100;
/**
 * MP4 mit AAC spielt jedes Handy ab, deshalb zuerst. Ältere iPhones können kein WebM. `audio/mp4`
 * allein sagt nicht, was darin steckt, und kommt deshalb zuletzt.
 */
const FORMATE = ['audio/mp4;codecs=mp4a.40.2', 'audio/webm;codecs=opus', 'audio/mp4'];
export const waehleFormat = (kann: (format: string) => boolean) => FORMATE.find(kann);

/** Eine fertige Aufnahme, bereit zum Verschlüsseln. */
export interface Tondatei {
  blob: Blob;
  /** In Sekunden. */
  dauer: number;
  pegel: number[];
}

/** `voll`: nach zwei Minuten. `unterbrochen`: App verlassen oder Mikrofon weg. */
type Ende = 'voll' | 'unterbrochen' | 'fertig';

export interface Aufnahmestand {
  sekunden: number;
  pegel: number[];
  /** Fehlt, solange das Mikrofon an ist. */
  ende?: Ende;
}

interface Aufnahme {
  pegel: number[];
  /** In Sekunden, bis jetzt oder bis zum Ende. */
  dauer: () => number;
  /** Beendet die Aufnahme und schaltet das Mikrofon aus. Beim zweiten Mal passiert nichts. */
  halte: (ende: Ende) => void;
  ton: Promise<Blob>;
}

/**
 * Wie viele Abtastwerte eine Messung umfasst: mindestens alle seit der vorigen. Sonst fehlt kurzer
 * Ton in der Anzeige. Web Audio erlaubt nur Zweierpotenzen bis 32768.
 */
export const messfenster = (abtastrate: number) =>
  Math.min(32_768, 2 ** Math.ceil(Math.log2((abtastrate * TAKT) / 1000)));

/** Fasst alle Messwerte zu gleich vielen Balken zusammen, der lauteste füllt die Höhe. */
export function zuBalken(pegel: number[], anzahl = BALKEN): number[] {
  const lautester = Math.max(...pegel, 0.01);
  return Array.from({ length: anzahl }, (_, i) => {
    const ab = Math.floor((i * pegel.length) / anzahl);
    const bis = Math.max(ab + 1, Math.floor(((i + 1) * pegel.length) / anzahl));
    return Math.round((Math.max(...pegel.slice(ab, bis), 0) / lautester) * 100);
  });
}

/**
 * Lässt den Bildschirm an, bis man die zurückgegebene Funktion aufruft. Sonst schaltet ihn das Handy
 * bald ab, und die Aufnahme bricht ab. Kann oder will der Browser das nicht, geht es ohne weiter.
 */
function halteWach(): () => void {
  const sperre = (async () => navigator.wakeLock.request('screen'))().catch(() => undefined);
  // Auch wenn er erst zustimmt, wenn die Aufnahme schon vorbei ist.
  return () => void sperre.then((s) => s?.release()).catch(() => {});
}

function fehlertext(grund: unknown) {
  const name = grund instanceof DOMException ? grund.name : '';
  if (name === 'NotAllowedError')
    return 'Das Mikrofon ist gesperrt. Erlaube es in den Einstellungen des Browsers für diese Seite.';
  if (name === 'NotFoundError') return 'Kein Mikrofon gefunden. Schließ eins an.';
  if (!window.MediaRecorder || !navigator.mediaDevices)
    return 'Dieser Browser kann nicht aufnehmen. Öffne die App in Safari oder Chrome.';
  return 'Die Aufnahme startet nicht. Prüfe, ob eine andere App das Mikrofon benutzt.';
}

export function useAufnahme() {
  const aktuell = useRef<Aufnahme>(undefined);
  const wartet = useRef(false);
  const weg = useRef(false);
  const [stand, setStand] = useState<Aufnahmestand>();
  const [fehler, setFehler] = useState('');

  const verwirf = useCallback(() => {
    const a = aktuell.current;
    aktuell.current = undefined;
    a?.halte('fertig');
    setStand(undefined);
  }, []);

  // Wer den Chat verlässt, nimmt nicht heimlich weiter auf. Liegt nur die App im Hintergrund, geht
  // das Mikrofon aus, und das bisher Gesagte lässt sich danach noch senden.
  useEffect(() => {
    weg.current = false;
    const verdeckt = () => document.hidden && aktuell.current?.halte('unterbrochen');
    document.addEventListener('visibilitychange', verdeckt);
    return () => {
      document.removeEventListener('visibilitychange', verdeckt);
      weg.current = true;
      verwirf();
    };
  }, [verwirf]);

  async function starte() {
    if (wartet.current || aktuell.current) return;
    setFehler('');
    wartet.current = true;
    let strom: MediaStream | undefined;
    try {
      strom = await navigator.mediaDevices.getUserMedia({ audio: true });
      const spuren = strom.getTracks();
      if (weg.current || document.hidden) return spuren.forEach((s) => s.stop());

      const recorder = new MediaRecorder(strom, {
        mimeType: waehleFormat((f) => MediaRecorder.isTypeSupported(f)),
        audioBitsPerSecond: 32_000,
      });
      const ton = new AudioContext();
      void ton.resume();
      const messer = ton.createAnalyser();
      messer.fftSize = messfenster(ton.sampleRate);
      ton.createMediaStreamSource(strom).connect(messer);
      const werte = new Float32Array(messer.fftSize);

      const beginn = performance.now();
      let dauer: number | undefined;
      const stuecke: Blob[] = [];
      const a: Aufnahme = {
        pegel: [],
        dauer: () => dauer ?? (performance.now() - beginn) / 1000,
        halte(ende) {
          if (dauer !== undefined) return;
          dauer = a.dauer();
          clearInterval(takt);
          if (recorder.state !== 'inactive') recorder.stop();
          spuren.forEach((s) => s.stop());
          void ton.close();
          lassSchlafen();
          zeige(ende);
        },
        ton: new Promise((fertig) => {
          recorder.ondataavailable = (e) => stuecke.push(e.data);
          recorder.onstop = () => {
            fertig(new Blob(stuecke, { type: recorder.mimeType }));
            // Ist das Mikrofon weg, hört der Recorder von selbst auf.
            a.halte('unterbrochen');
          };
        }),
      };
      const zeige = (ende?: Ende) => {
        if (aktuell.current === a)
          setStand({ sekunden: a.dauer(), pegel: a.pegel.slice(-BALKEN), ende });
      };
      const takt = setInterval(() => {
        messer.getFloatTimeDomainData(werte);
        a.pegel.push(Math.sqrt(werte.reduce((s, w) => s + w * w, 0) / werte.length));
        if (a.dauer() >= HOECHSTENS) a.halte('voll');
        else zeige();
      }, TAKT);
      recorder.start();
      const lassSchlafen = halteWach();
      aktuell.current = a;
      zeige();
    } catch (grund) {
      strom?.getTracks().forEach((s) => s.stop());
      setFehler(fehlertext(grund));
    } finally {
      wartet.current = false;
    }
  }

  /** Beendet die Aufnahme und gibt sie her. Beim zweiten Antippen gibt es nichts mehr. */
  async function beende(): Promise<Tondatei | undefined> {
    const a = aktuell.current;
    if (!a) return;
    a.halte('fertig');
    // Ab hier wird sie gesendet, auch wenn jemand gleich den Chat verlässt.
    aktuell.current = undefined;
    const blob = await a.ton;
    setStand(undefined);
    if (!blob.size) {
      setFehler('Die Aufnahme ist leer. Nimm sie noch einmal auf.');
      return;
    }
    const dauer = Math.min(HOECHSTENS, Math.max(1, Math.round(a.dauer())));
    return { blob, dauer, pegel: zuBalken(a.pegel) };
  }

  return { stand, fehler, starte, beende, verwirf, vergissFehler: () => setFehler('') };
}
