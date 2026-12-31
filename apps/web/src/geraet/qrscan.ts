import jsQR from 'jsqr';

/** Liest QR-Codes mit der Kamera. Native Apps bekommen hier später ihre eigene Lösung. */
export interface QrScan {
  /**
   * Zeigt die Kamera in `video` und meldet jeden Code, den sie sieht, auch mehrmals. Endet mit
   * `signal`, dann geht auch die Kamera aus. Wirft, wenn es keine Kamera gibt oder sie gesperrt ist.
   */
  starte(
    video: HTMLVideoElement,
    gefunden: (inhalt: string) => void,
    signal: AbortSignal,
  ): Promise<void>;
}

const PAUSE_MS = 150;
/** Mehr Bildpunkte machen das Lesen langsam, aber nicht besser. */
const HOECHSTENS = 720;

export const qrScan: QrScan = {
  async starte(video, gefunden, signal) {
    const strom = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment' },
    });
    const aus = () => {
      for (const spur of strom.getTracks()) spur.stop();
      video.srcObject = null;
    };
    // Vielleicht ist die Seite schon wieder zu, bevor jemand die Kamera erlaubt hat.
    if (signal.aborted) return aus();
    signal.addEventListener('abort', aus);
    video.srcObject = strom;
    await video.play().catch((fehler) => {
      if (!signal.aborted) throw fehler;
    });

    const leinwand = document.createElement('canvas');
    const stift = leinwand.getContext('2d', { willReadFrequently: true })!;
    const lies = () => {
      if (signal.aborted) return;
      const { videoWidth, videoHeight } = video;
      if (videoWidth) {
        const faktor = Math.min(1, HOECHSTENS / Math.max(videoWidth, videoHeight));
        leinwand.width = Math.round(videoWidth * faktor);
        leinwand.height = Math.round(videoHeight * faktor);
        stift.drawImage(video, 0, 0, leinwand.width, leinwand.height);
        const { data } = stift.getImageData(0, 0, leinwand.width, leinwand.height);
        const code = jsQR(data, leinwand.width, leinwand.height, {
          inversionAttempts: 'dontInvert',
        });
        if (code?.data) gefunden(code.data);
      }
      setTimeout(lies, PAUSE_MS);
    };
    lies();
  },
};
