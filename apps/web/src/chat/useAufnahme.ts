import { useCallback, useEffect, useRef, useState } from 'react';
import type { Sprache } from '@cdp/regeln/typen';

/** Länger passt nicht sinnvoll in den Browserspeicher. */
export const HOECHSTENS = 120;
const BALKEN = 36;
/** MP4 zuerst, weil ältere iPhones kein WebM abspielen. */
const FORMATE = ['audio/mp4;codecs=mp4a.40.2', 'audio/webm;codecs=opus', 'audio/mp4'];

interface Aufnahme {
  recorder: MediaRecorder;
  stuecke: Blob[];
  pegel: number[];
  beginn: number;
  dauer: number;
  raeumeAuf: () => void;
}

/** Fasst alle Messwerte zu gleich vielen Balken zusammen, der lauteste füllt die Höhe. */
export function zuBalken(pegel: number[], anzahl = BALKEN): number[] {
  const lautester = Math.max(...pegel, 0.01);
  return Array.from({ length: anzahl }, (_, i) => {
    const ab = Math.floor((i * pegel.length) / anzahl);
    const bis = Math.max(ab + 1, Math.floor(((i + 1) * pegel.length) / anzahl));
    return Math.round((Math.max(...pegel.slice(ab, bis), 0) / lautester) * 100);
  });
}

function fehlertext(grund: unknown) {
  const name = grund instanceof DOMException ? grund.name : '';
  if (name === 'NotAllowedError')
    return 'Das Mikrofon ist gesperrt. Erlaube es in den Einstellungen des Browsers für diese Seite.';
  if (name === 'NotFoundError') return 'Kein Mikrofon gefunden. Schließ eins an.';
  return 'Die Aufnahme startet nicht. Prüfe, ob eine andere App das Mikrofon benutzt.';
}

const alsUrl = (blob: Blob) =>
  new Promise<string>((fertig, fehler) => {
    const leser = new FileReader();
    leser.onload = () => fertig(leser.result as string);
    leser.onerror = () => fehler(leser.error);
    leser.readAsDataURL(blob);
  });

export function useAufnahme() {
  const aktuell = useRef<Aufnahme>(undefined);
  const wartet = useRef(false);
  const weg = useRef(false);
  const [stand, setStand] = useState<{ sekunden: number; pegel: number[]; voll: boolean }>();
  const [fehler, setFehler] = useState('');

  const verwirf = useCallback(() => {
    const a = aktuell.current;
    aktuell.current = undefined;
    a?.raeumeAuf();
    if (a && a.recorder.state !== 'inactive') a.recorder.stop();
    setStand(undefined);
  }, []);

  // Wer die Seite verlässt, nimmt nicht heimlich weiter auf.
  useEffect(() => {
    weg.current = false;
    return () => {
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
      if (weg.current) return spuren.forEach((s) => s.stop());

      const ton = new AudioContext();
      void ton.resume();
      const messer = ton.createAnalyser();
      messer.fftSize = 1024;
      ton.createMediaStreamSource(strom).connect(messer);
      const werte = new Float32Array(messer.fftSize);

      const recorder = new MediaRecorder(strom, {
        mimeType: FORMATE.find((f) => MediaRecorder.isTypeSupported(f)),
        audioBitsPerSecond: 32_000,
      });
      const a: Aufnahme = {
        recorder,
        stuecke: [],
        pegel: [],
        beginn: performance.now(),
        dauer: 0,
        raeumeAuf: () => {
          clearInterval(takt);
          spuren.forEach((s) => s.stop());
          if (ton.state !== 'closed') void ton.close();
        },
      };
      recorder.ondataavailable = (e) => a.stuecke.push(e.data);
      const takt = setInterval(() => {
        messer.getFloatTimeDomainData(werte);
        a.pegel.push(Math.sqrt(werte.reduce((s, w) => s + w * w, 0) / werte.length));
        a.dauer = (performance.now() - a.beginn) / 1000;
        const voll = a.dauer >= HOECHSTENS;
        if (voll) {
          recorder.stop();
          a.raeumeAuf();
        }
        setStand({ sekunden: a.dauer, pegel: a.pegel.slice(-BALKEN), voll });
      }, 100);
      recorder.start();
      aktuell.current = a;
      setStand({ sekunden: 0, pegel: [], voll: false });
    } catch (grund) {
      strom?.getTracks().forEach((s) => s.stop());
      setFehler(fehlertext(grund));
    } finally {
      wartet.current = false;
    }
  }

  /** Beendet die Aufnahme und gibt sie zurück. */
  async function beende(): Promise<Sprache | undefined> {
    const a = aktuell.current;
    if (!a) return;
    aktuell.current = undefined;
    if (a.recorder.state !== 'inactive') {
      a.dauer = (performance.now() - a.beginn) / 1000;
      await new Promise((fertig) => {
        a.recorder.onstop = fertig;
        a.recorder.stop();
      });
    }
    a.raeumeAuf();
    setStand(undefined);
    const src = await alsUrl(new Blob(a.stuecke, { type: a.recorder.mimeType }));
    return { src, dauer: Math.max(1, Math.round(a.dauer)), pegel: zuBalken(a.pegel) };
  }

  return { stand, fehler, starte, beende, verwirf };
}
