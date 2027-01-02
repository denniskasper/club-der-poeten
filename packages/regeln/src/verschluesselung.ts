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

async function verschluessleBytes(
  schluessel: Gruppenschluessel,
  stelle: string,
  klar: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer>> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const geheim = await crypto.subtle.encrypt(verfahren(iv, stelle), await lade(schluessel), klar);
  const daten = new Uint8Array(IV_BYTES + geheim.byteLength);
  daten.set(iv);
  daten.set(new Uint8Array(geheim), IV_BYTES);
  return daten;
}

const entschluessleBytes = async (
  schluessel: Gruppenschluessel,
  stelle: string,
  daten: Uint8Array<ArrayBuffer>,
) =>
  new Uint8Array(
    await crypto.subtle.decrypt(
      verfahren(daten.slice(0, IV_BYTES), stelle),
      await lade(schluessel),
      daten.subarray(IV_BYTES),
    ),
  );

/**
 * `stelle` sagt, wohin der Inhalt gehört, etwa `chat/<id>/<mitglied>`. Sie wird mit geprüft: Schiebt
 * der Server einen Inhalt jemand anderem unter, lässt er sich nicht mehr entschlüsseln.
 */
export async function verschluessle(
  schluessel: Gruppenschluessel,
  stelle: string,
  inhalt: unknown,
): Promise<Verschluesselt> {
  const klar = new TextEncoder().encode(JSON.stringify(inhalt));
  const daten = await verschluessleBytes(schluessel, stelle, klar);
  return { version: schluessel.version, daten: alsText(daten) };
}

/** Wirft, wenn Schlüssel oder Stelle nicht passen oder der Inhalt verändert wurde. */
export async function entschluessle<T>(
  schluessel: Gruppenschluessel,
  stelle: string,
  { daten }: Verschluesselt,
): Promise<T> {
  const klar = await entschluessleBytes(schluessel, stelle, alsBytes(daten));
  return JSON.parse(new TextDecoder().decode(klar)) as T;
}

/** Eine Datei gehört zu ihrer Kennung. Wozu sie gehört, sagt der `Dateiverweis` im Inhalt daneben. */
const stelleDerDatei = (id: string) => `datei/${id}`;

/** Für Fotos und Aufnahmen: Bytes statt JSON, sonst wie `verschluessle`. */
export const verschluessleDatei = (
  schluessel: Gruppenschluessel,
  id: string,
  klar: Uint8Array<ArrayBuffer>,
) => verschluessleBytes(schluessel, stelleDerDatei(id), klar);

/** Wirft wie `entschluessle`. */
export const entschluessleDatei = (
  schluessel: Gruppenschluessel,
  id: string,
  geheim: Uint8Array<ArrayBuffer>,
) => entschluessleBytes(schluessel, stelleDerDatei(id), geheim);

// Keine Webadresse: Sonst würde eine Kamera-App sie öffnen, und der Schlüssel stünde im Protokoll.
const CODE =
  /^cdp:(\d{1,6})\.([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})\.([\w-]{43})(?:\.([\w-]{43}))?$/;

/** Was in einem QR-Code unter „Gerät hinzufügen“ steht. */
export interface Zugangscode {
  schluessel: Gruppenschluessel;
  /** Nur für ein eigenes Gerät: das Geheimnis eines `Geraetecode`, das es anmeldet. */
  anmeldung?: string;
}

/** Der Inhalt des QR-Codes. Ohne `anmeldung` überträgt er nur den Schlüssel. */
export const alsZugangscode = (
  { version, kennung, geheimnis }: Gruppenschluessel,
  anmeldung?: string,
) => `cdp:${version}.${kennung}.${geheimnis}${anmeldung ? `.${anmeldung}` : ''}`;

export function ausZugangscode(code: string): Zugangscode | undefined {
  const [, version, kennung, geheimnis, anmeldung] = CODE.exec(code) ?? [];
  if (!version || !kennung || !geheimnis) return;
  const schluessel = { version: Number(version), kennung, geheimnis };
  return { schluessel, ...(anmeldung && { anmeldung }) };
}
