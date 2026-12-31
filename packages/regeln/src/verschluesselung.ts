// Ende-zu-Ende-Verschlüsselung über die Web Crypto API. Benutzt wird sie nur auf den Geräten der
// Mitglieder. Der Server braucht davon nur die Form `Verschluesselt`.
import type { Verschluesselt } from './schnittstelle.ts';

/**
 * Verlässt die Geräte der Mitglieder nur als QR-Code oder verschlüsselt: mit dem
 * Wiederherstellungscode oder bei einem Wechsel für jedes Gerät einzeln. In der Oberfläche heißt er nie so.
 */
export interface Gruppenschluessel {
  version: number;
  /** Zufällig und nicht geheim. Daran erkennt ein Gerät, ob sein Schlüssel der richtige ist. */
  kennung: string;
  /** 256 Bit, base64url. */
  geheimnis: string;
}

const IV_BYTES = 12;

export const alsText = (bytes: Uint8Array) => {
  let binaer = '';
  for (const b of bytes) binaer += String.fromCharCode(b);
  return btoa(binaer).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
};
export const alsBytes = (text: string) =>
  Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (z) => z.charCodeAt(0));

export const neuerSchluessel = (version: number): Gruppenschluessel => ({
  version,
  kennung: crypto.randomUUID(),
  geheimnis: alsText(crypto.getRandomValues(new Uint8Array(32))),
});

const lade = ({ geheimnis }: Gruppenschluessel) =>
  crypto.subtle.importKey('raw', alsBytes(geheimnis), 'AES-GCM', false, ['encrypt', 'decrypt']);

const verfahren = (iv: Uint8Array<ArrayBuffer>, stelle: string) => ({
  name: 'AES-GCM',
  iv,
  additionalData: new TextEncoder().encode(stelle),
});

/**
 * `stelle` sagt, wohin der Inhalt gehört, etwa `chat/<id>/<mitglied>`. Sie wird mit geprüft: Schiebt
 * der Server einen Inhalt jemand anderem unter, lässt er sich nicht mehr entschlüsseln.
 */
export async function verschluessle(
  schluessel: Gruppenschluessel,
  stelle: string,
  inhalt: unknown,
): Promise<Verschluesselt> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const klar = new TextEncoder().encode(JSON.stringify(inhalt));
  const geheim = await crypto.subtle.encrypt(verfahren(iv, stelle), await lade(schluessel), klar);
  const daten = new Uint8Array(IV_BYTES + geheim.byteLength);
  daten.set(iv);
  daten.set(new Uint8Array(geheim), IV_BYTES);
  return { version: schluessel.version, daten: alsText(daten) };
}

/** Wirft, wenn Schlüssel oder Stelle nicht passen oder der Inhalt verändert wurde. */
export async function entschluessle<T>(
  schluessel: Gruppenschluessel,
  stelle: string,
  { daten }: Verschluesselt,
): Promise<T> {
  const bytes = alsBytes(daten);
  const klar = await crypto.subtle.decrypt(
    verfahren(bytes.slice(0, IV_BYTES), stelle),
    await lade(schluessel),
    bytes.slice(IV_BYTES),
  );
  return JSON.parse(new TextDecoder().decode(klar)) as T;
}

// Keine Webadresse: Sonst würde eine Kamera-App sie öffnen, und der Schlüssel stünde im Protokoll.
const CODE = /^cdp:(\d{1,6})\.([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})\.([\w-]{43})$/;

/** Der Inhalt des QR-Codes unter „Gerät hinzufügen“. */
export const alsZugangscode = ({ version, kennung, geheimnis }: Gruppenschluessel) =>
  `cdp:${version}.${kennung}.${geheimnis}`;

export function ausZugangscode(code: string): Gruppenschluessel | undefined {
  const [, version, kennung, geheimnis] = CODE.exec(code) ?? [];
  if (!version || !kennung || !geheimnis) return;
  return { version: Number(version), kennung, geheimnis };
}
