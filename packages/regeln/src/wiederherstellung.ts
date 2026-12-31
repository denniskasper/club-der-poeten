// Der Wiederherstellungscode eines Mitglieds. Er entsteht auf dem Gerät und verlässt es nur auf dem
// Weg, den das Mitglied wählt. Der Server bekommt allein den damit verschlüsselten Schlüssel.
import {
  ausPrivatemTeil,
  neuerAusweis,
  neuesPaar,
  oeffentlicherTeil,
  oeffneUmschlag,
  privaterTeil,
} from './schluesselwechsel.ts';
import type { Verschluesselt, Wiederherstellung } from './schnittstelle.ts';
import {
  alsText,
  entschluessle,
  verschluessle,
  type Gruppenschluessel,
} from './verschluesselung.ts';

/** Ohne I, L, O und U, weil man sie beim Abschreiben verwechselt. */
const ZEICHEN = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const BLOECKE = 6;
/** Je Block drei zufällige Zeichen und ein Prüfzeichen, zusammen 90 zufällige Bits. */
const ZUFAELLIG = 3;
const LAENGE = BLOECKE * (ZUFAELLIG + 1);
/** Macht jeden Versuch teuer, den Code zu erraten. Ändert sich die Zahl, gilt kein alter Code mehr. */
const RUNDEN = 600_000;

/** Mal zwei im Körper GF(32). */
const doppelt = (wert: number) => (wert << 1) ^ (wert & 16 ? 0b100101 : 0);

/**
 * Jede Stelle zählt anders, deshalb fällt jedes falsche und jedes vertauschte Zeichen auf. Die Nummer
 * des Blocks zählt mit, damit auch vertauschte Blöcke auffallen.
 */
const pruefzeichen = (werte: number[], block: number) =>
  werte.reduce((summe, wert) => doppelt(summe ^ wert), 0) ^ block;

export function neuerWiederherstellungscode(): string {
  const bloecke = Array.from({ length: BLOECKE }, (_, i) => {
    const werte = [...crypto.getRandomValues(new Uint8Array(ZUFAELLIG))].map((b) => b % 32);
    return [...werte, pruefzeichen(werte, i + 1)].map((wert) => ZEICHEN[wert]).join('');
  });
  return bloecke.join('-');
}

export type Pruefung =
  | { code: string }
  | { fehler: 'laenge'; zeichen: number }
  /** Der erste Block, in dem etwas nicht stimmt, gezählt ab 1. */
  | { fehler: 'block'; block: number };

/** Findet Tippfehler und bringt den Code in die Form, in der er angezeigt wurde. */
export function pruefeWiederherstellungscode(eingabe: string): Pruefung {
  const zeichen = [
    ...eingabe
      .toUpperCase()
      .replaceAll(/[\s\p{Pd}]/gu, '')
      .replaceAll('O', '0')
      .replaceAll(/[IL]/g, '1'),
  ];
  if (zeichen.length !== LAENGE) return { fehler: 'laenge', zeichen: zeichen.length };
  const bloecke: string[] = [];
  for (let block = 1; block <= BLOECKE; block++) {
    const teil = zeichen.slice((block - 1) * (ZUFAELLIG + 1), block * (ZUFAELLIG + 1));
    const werte = teil.map((z) => ZEICHEN.indexOf(z));
    if (werte.includes(-1) || pruefzeichen(werte.slice(0, ZUFAELLIG), block) !== werte[ZUFAELLIG])
      return { fehler: 'block', block };
    bloecke.push(teil.join(''));
  }
  return { code: bloecke.join('-') };
}

const stelle = (mitglied: string, kennung: string) => `wiederherstellung/${mitglied}/${kennung}`;

/** `code` in der Form, die `pruefeWiederherstellungscode` zurückgibt. */
async function schluesselAus(code: string, salz: string, version: number) {
  const text = new TextEncoder();
  const roh = await crypto.subtle.importKey('raw', text.encode(code), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const verfahren = {
    name: 'PBKDF2',
    hash: 'SHA-256',
    salt: text.encode(salz),
    iterations: RUNDEN,
  };
  const bits = await crypto.subtle.deriveBits(verfahren, roh, 256);
  return { version, kennung: '', geheimnis: alsText(new Uint8Array(bits)) };
}

interface Inhalt {
  kennung: string;
  geheimnis: string;
  /** Öffnet Umschläge mit neueren Schlüsseln. Fehlt in Codes aus der Zeit, als es die nicht gab. */
  paar?: { privat: string; oeffentlich: string };
}

/** Was der Server aufbewahren darf. Mit dem Ausweis gilt der Code auch für künftige Schlüssel. */
export async function verschliesseMitCode(
  code: string,
  mitglied: string,
  schluessel: Gruppenschluessel,
): Promise<Wiederherstellung & { ausweis: Verschluesselt }> {
  const kennung = crypto.randomUUID();
  const ort = stelle(mitglied, kennung);
  const paar = await neuesPaar(true);
  const oeffentlich = await oeffentlicherTeil(paar);
  const inhalt: Inhalt = {
    kennung: schluessel.kennung,
    geheimnis: schluessel.geheimnis,
    paar: { privat: await privaterTeil(paar), oeffentlich },
  };
  const mit = await schluesselAus(code, ort, schluessel.version);
  return {
    kennung,
    inhalt: await verschluessle(mit, ort, inhalt),
    ausweis: await neuerAusweis(schluessel, kennung, oeffentlich),
  };
}

/** Der neueste Schlüssel, der zu diesem Code gehört. Wirft, wenn der Code nicht passt. */
export async function oeffneMitCode(
  code: string,
  mitglied: string,
  { kennung, inhalt, umschlag }: Wiederherstellung,
): Promise<Gruppenschluessel> {
  const ort = stelle(mitglied, kennung);
  const { version } = inhalt;
  const mit = await schluesselAus(code, ort, version);
  const { paar, ...offen } = await entschluessle<Inhalt>(mit, ort, inhalt);
  if (!umschlag || !paar) return { version, ...offen };
  const oeffner = await ausPrivatemTeil(paar.privat, paar.oeffentlich);
  return oeffneUmschlag(oeffner, kennung, umschlag, umschlag.daten);
}
