import type { Foto } from '@cdp/regeln/typen';

export const FOTO_FEHLER = 'Dieses Bild lässt sich nicht öffnen. Wähle ein JPG oder PNG.';

/** Ein ausgewähltes Foto, fertig zum Verschlüsseln. */
export interface Bilddatei {
  blob: Blob;
  breite: number;
  hoehe: number;
}

/**
 * Zeichnet das Bild kleiner und gedreht, wie es aufgenommen wurde, neu. Übrig bleiben nur die
 * Bildpunkte, Metadaten wie der Aufnahmeort fallen weg.
 */
export async function verkleinere(datei: Blob, maximal = 1600): Promise<Bilddatei> {
  const bild = await createImageBitmap(datei);
  const faktor = Math.min(1, maximal / Math.max(bild.width, bild.height));
  const leinwand = document.createElement('canvas');
  leinwand.width = Math.max(1, Math.round(bild.width * faktor));
  leinwand.height = Math.max(1, Math.round(bild.height * faktor));
  const stift = leinwand.getContext('2d')!;
  // JPEG kennt keine Durchsichtigkeit und machte sie schwarz.
  stift.fillStyle = '#fff';
  stift.fillRect(0, 0, leinwand.width, leinwand.height);
  stift.drawImage(bild, 0, 0, leinwand.width, leinwand.height);
  bild.close();
  const blob = await new Promise<Blob | null>((fertig) =>
    leinwand.toBlob(fertig, 'image/jpeg', 0.8),
  );
  if (!blob) throw new Error('Das Bild ließ sich nicht verkleinern');
  return { blob, breite: leinwand.width, hoehe: leinwand.height };
}

/** Für Belege und Nachweise, solange sie nur im Browser liegen. */
export async function liesFoto(datei: File, alt: string, maximal = 1000): Promise<Foto> {
  const { blob, breite, hoehe } = await verkleinere(datei, maximal);
  const src = await new Promise<string>((fertig, fehler) => {
    const leser = new FileReader();
    leser.onload = () => fertig(leser.result as string);
    leser.onerror = fehler;
    leser.readAsDataURL(blob);
  });
  return { src, alt, breite, hoehe };
}
