// Wird ein Gerät abgemeldet oder verlässt jemand die Gruppe, entsteht auf einem verbleibenden Gerät
// ein neuer Schlüssel. Jedes andere bekommt ihn in einem Umschlag, den nur es selbst öffnen kann. Der
// Server hebt die Umschläge auf, bis das Gerät wieder da ist.
import type {
  Empfaenger,
  Schluesselstand,
  Schluesselwechsel,
  Verschluesselt,
} from './schnittstelle.ts';
import {
  alsBytes,
  alsText,
  entschluessle,
  neuerSchluessel,
  verschluessle,
  type Gruppenschluessel,
} from './verschluesselung.ts';

const KURVE = { name: 'ECDH', namedCurve: 'P-256' };
/** So lang ist ein öffentlicher Teil in base64url. */
const OEFFENTLICH = 87;

// Mit der Stelle geprüft, damit der Server nichts vertauschen kann.
const stelleAusweis = (id: string) => `ausweis/${id}`;
const stelleUmschlag = (id: string, kennung: string) => `umschlag/${id}/${kennung}`;
const stelleVorheriger = (version: number) => `schluessel/${version}`;

/** Ein `CryptoKey`. Den Namen kennen nicht alle Umgebungen, in denen das hier geprüft wird. */
type Teil = Awaited<ReturnType<typeof crypto.subtle.importKey>>;

/** Womit ein Gerät oder ein Wiederherstellungscode Umschläge öffnet. */
export interface Paar {
  publicKey: Teil;
  privateKey: Teil;
}

/** Der private Teil lässt sich nur auslesen, wenn er in einen Wiederherstellungscode soll. */
export const neuesPaar = (auslesbar = false): Promise<Paar> =>
  crypto.subtle.generateKey(KURVE, auslesbar, ['deriveBits']);

export const oeffentlicherTeil = async ({ publicKey }: Paar) =>
  alsText(new Uint8Array(await crypto.subtle.exportKey('raw', publicKey)));

export const privaterTeil = async ({ privateKey }: Paar) =>
  alsText(new Uint8Array(await crypto.subtle.exportKey('pkcs8', privateKey)));

/** Nur zum Öffnen, deshalb genügt der öffentliche Teil als Text. */
interface Oeffner {
  privat: Teil;
  oeffentlich: string;
}
export const ausPrivatemTeil = async (privat: string, oeffentlich: string): Promise<Oeffner> => ({
  privat: await crypto.subtle.importKey('pkcs8', alsBytes(privat), KURVE, false, ['deriveBits']),
  oeffentlich,
});

/** Das gemeinsame Geheimnis aus einem privaten und einem fremden öffentlichen Teil. */
async function gemeinsam(
  privat: Teil,
  fremd: string,
  einmalTeil: string,
  empfaenger: string,
  { version }: { version: number },
): Promise<Gruppenschluessel> {
  const publicKey = await crypto.subtle.importKey('raw', alsBytes(fremd), KURVE, false, []);
  const bits = await crypto.subtle.deriveBits({ name: 'ECDH', public: publicKey }, privat, 256);
  const roh = await crypto.subtle.importKey('raw', bits, 'HKDF', false, ['deriveBits']);
  const verfahren = {
    name: 'HKDF',
    hash: 'SHA-256',
    salt: new Uint8Array(),
    info: new TextEncoder().encode(`umschlag/${einmalTeil}/${empfaenger}`),
  };
  const geheimnis = alsText(new Uint8Array(await crypto.subtle.deriveBits(verfahren, roh, 256)));
  return { version, kennung: '', geheimnis };
}

/**
 * Damit bekommt ein Gerät oder ein Wiederherstellungscode künftige Schlüssel. Er ist mit dem
 * Gruppenschlüssel verschlüsselt: Wer nur angemeldet ist, kann keinen ausstellen, und der Server auch
 * nicht.
 */
export const neuerAusweis = (schluessel: Gruppenschluessel, id: string, oeffentlich: string) =>
  verschluessle(schluessel, stelleAusweis(id), { oeffentlich });

/** Wirft, wenn der Ausweis ungültig ist. */
async function liesAusweis(bekannte: Gruppenschluessel[], { id, ausweis }: Empfaenger) {
  const schluessel = bekannte.find((s) => s.version === ausweis.version);
  if (!schluessel) throw new Error('Schlüssel fehlt');
  const { oeffentlich } = await entschluessle<{ oeffentlich: string }>(
    schluessel,
    stelleAusweis(id),
    ausweis,
  );
  return oeffentlich;
}

export async function passtAusweis(
  bekannte: Gruppenschluessel[],
  id: string,
  paar: Paar,
  ausweis: Verschluesselt | null,
): Promise<boolean> {
  if (!ausweis) return false;
  const oeffentlich = await liesAusweis(bekannte, { id, ausweis }).catch(() => undefined);
  return oeffentlich === (await oeffentlicherTeil(paar));
}

async function verschliesse(oeffentlich: string, id: string, neu: Gruppenschluessel) {
  const einmal = await neuesPaar();
  const einmalTeil = await oeffentlicherTeil(einmal);
  const mit = await gemeinsam(einmal.privateKey, oeffentlich, einmalTeil, oeffentlich, neu);
  const { daten } = await verschluessle(mit, stelleUmschlag(id, neu.kennung), neu.geheimnis);
  return einmalTeil + daten;
}

/** Wirft, wenn der Umschlag nicht für dieses Paar bestimmt ist. */
export async function oeffneUmschlag(
  wer: Paar | Oeffner,
  id: string,
  { version, kennung }: Schluesselstand,
  umschlag: string,
): Promise<Gruppenschluessel> {
  const { privat, oeffentlich } =
    'privat' in wer ? wer : { privat: wer.privateKey, oeffentlich: await oeffentlicherTeil(wer) };
  const einmalTeil = umschlag.slice(0, OEFFENTLICH);
  const mit = await gemeinsam(privat, einmalTeil, einmalTeil, oeffentlich, { version });
  const daten = umschlag.slice(OEFFENTLICH);
  const geheimnis = await entschluessle<string>(mit, stelleUmschlag(id, kennung), {
    version,
    daten,
  });
  return { version, kennung, geheimnis };
}

/**
 * Ein neuer Schlüssel und alles, was der Server dazu wissen darf. `bekannte` sind alle Schlüssel
 * dieses Geräts, denn Ausweise können älter sein als der aktuelle.
 */
export async function baueWechsel(
  aktueller: Gruppenschluessel,
  bekannte: Gruppenschluessel[],
  empfaenger: Empfaenger[],
): Promise<Schluesselwechsel> {
  const neu = neuerSchluessel(aktueller.version + 1);
  const umschlaege = await Promise.all(
    empfaenger.map(async (e) => {
      const oeffentlich = await liesAusweis(bekannte, e).catch(() => undefined);
      return [e.id, oeffentlich ? await verschliesse(oeffentlich, e.id, neu) : null] as const;
    }),
  );
  const { kennung, geheimnis } = aktueller;
  const vorheriger = await verschluessle(neu, stelleVorheriger(aktueller.version), {
    kennung,
    geheimnis,
  });
  return {
    version: neu.version,
    kennung: neu.kennung,
    vorheriger: vorheriger.daten,
    umschlaege: Object.fromEntries(umschlaege),
  };
}

/** Alle älteren Schlüssel, der neueste zuerst. Wirft, wenn einer fehlt oder nicht dazugehört. */
export async function oeffneAeltere(
  schluessel: Gruppenschluessel,
  vorherige: Verschluesselt[],
): Promise<Gruppenschluessel[]> {
  const aeltere: Gruppenschluessel[] = [];
  let mit = schluessel;
  while (mit.version > 1) {
    const paket = vorherige.find((v) => v.version === mit.version);
    if (!paket) throw new Error('Schlüssel fehlt');
    const version = mit.version - 1;
    const offen = await entschluessle<Omit<Gruppenschluessel, 'version'>>(
      mit,
      stelleVorheriger(version),
      paket,
    );
    aeltere.push((mit = { version, ...offen }));
  }
  return aeltere;
}
