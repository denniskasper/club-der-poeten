import type { Foto } from '@cdp/regeln/typen';

export const FOTO_FEHLER = 'Dieses Bild lässt sich nicht öffnen. Wähle ein JPG oder PNG.';

/** Verkleinert das Foto, damit es in den Browserspeicher passt. */
export async function liesFoto(datei: File, alt: string, maximal = 1000): Promise<Foto> {
  const bild = await createImageBitmap(datei);
  const faktor = Math.min(1, maximal / Math.max(bild.width, bild.height));
  const leinwand = document.createElement('canvas');
  leinwand.width = Math.round(bild.width * faktor);
  leinwand.height = Math.round(bild.height * faktor);
  leinwand.getContext('2d')!.drawImage(bild, 0, 0, leinwand.width, leinwand.height);
  return {
    src: leinwand.toDataURL('image/jpeg', 0.75),
    alt,
    breite: leinwand.width,
    hoehe: leinwand.height,
  };
}
