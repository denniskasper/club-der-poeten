import type {
  Abmeldung,
  Codepaket,
  Empfaenger,
  Schluesselring,
  Schluesselstand,
  Schluesselwechsel,
  Verschluesselt,
} from '@cdp/regeln/schnittstelle';
import {
  baueWechsel,
  neuerAusweis,
  oeffentlicherTeil,
  oeffneAeltere,
  oeffneUmschlag,
  passtAusweis,
} from '@cdp/regeln/schluesselwechsel';
import {
  ausZugangscode,
  neuerSchluessel,
  type Gruppenschluessel,
} from '@cdp/regeln/verschluesselung';
import { useQuery } from '@tanstack/react-query';
import { useIch } from '@/app/ich';
import { MITGLIEDER } from '@/domain/mitglieder';
import { schluesselspeicher } from '@/geraet/schluesselspeicher';
import { abfragen, Ablehnung, frage, sende } from './anfrage';

interface Zugriff {
  /** Der Schlüssel, der gerade gilt. Fehlt er, muss dieses Gerät erst den QR-Code scannen. */
  schluessel?: Gruppenschluessel;
  stand: Schluesselstand | null;
}

const holeStand = () => frage<Schluesselring | null>('/schluessel');
const istKonflikt = (fehler: unknown) => fehler instanceof Ablehnung && fehler.status === 409;
/** Zwei Tabs dürfen nicht gleichzeitig einen Schlüssel erzeugen. */
const nacheinander = <T>(tu: () => Promise<T>) =>
  navigator.locks.request('schluessel', tu) as Promise<T>;

/** Mit einem neuen Schlüssel lässt sich vielleicht lesen, was vorher unlesbar war. */
function ladeVerschluesseltesNeu() {
  // Kommentare liegen unter `termine`, Ausgaben und Zahlungen unter `geld`.
  for (const bereich of ['chat', 'termine', 'geld'])
    void abfragen.invalidateQueries({ queryKey: [bereich] });
}

/** Lässt auf dem Gerät des ersten Mitglieds den Schlüssel entstehen, wenn es noch keinen gibt. */
async function erzeugeErsten() {
  // Erst aufbewahren, dann melden: So gibt es nie einen gültigen Schlüssel, den niemand hat.
  // Liegt hier schon einer, ging beim letzten Mal nur das Melden schief.
  const vorhandene = await schluesselspeicher.alle();
  const eigener = vorhandene.find((s) => s.version === 1) ?? neuerSchluessel(1);
  await schluesselspeicher.bewahre(eigener);
  const { version, kennung } = eigener;
  await sende('POST', '/schluessel', { version, kennung }).catch((fehler) => {
    // Ein anderes Gerät war schneller. Dann gilt dessen Schlüssel.
    if (!istKonflikt(fehler)) throw fehler;
  });
}

/**
 * Alle Schlüssel, der aktuelle zuerst. Leer, wenn dieses Gerät keinen Zugang hat. Gab es
 * zwischendurch neue, holt es sie hier nach.
 */
async function alleSchluessel(stand: Schluesselring): Promise<Gruppenschluessel[]> {
  const vorhandene = await schluesselspeicher.alle();
  let aktueller = vorhandene.find((s) => s.kennung === stand.kennung);
  const { id, umschlag } = stand.geraet;
  const ausUmschlag = !aktueller && !!umschlag;
  if (ausUmschlag)
    aktueller = await oeffneUmschlag(await schluesselspeicher.paar(), id, stand, umschlag).catch(
      () => undefined,
    );
  if (!aktueller) return [];
  const alle = [aktueller, ...(await oeffneAeltere(aktueller, stand.vorherige))];
  const fehlende = alle.filter(
    (s) => !vorhandene.some((v) => v.version === s.version && v.geheimnis === s.geheimnis),
  );
  // Ein echter neuer Schlüssel führt immer zu einem zurück, den dieses Gerät schon hat.
  if (ausUmschlag && fehlende.length === alle.length) return [];
  for (const s of fehlende) await schluesselspeicher.bewahre(s);
  if (fehlende.length) ladeVerschluesseltesNeu();
  return alle;
}

/** Sorgt dafür, dass dieses Gerät auch den nächsten Schlüssel bekommt. */
async function stelleAusweisAus(alle: Gruppenschluessel[], { geraet }: Schluesselring) {
  try {
    const paar = await schluesselspeicher.paar();
    if (await passtAusweis(alle, geraet.id, paar, geraet.ausweis)) return true;
    const ausweis = await neuerAusweis(alle[0]!, geraet.id, await oeffentlicherTeil(paar));
    await sende('PUT', '/schluessel/ausweis', ausweis);
    return true;
  } catch {
    // Lesen und schreiben kann es trotzdem. Beim nächsten Verbinden versucht es das wieder.
    return false;
  }
}

/** Ein neuer Schlüssel für alle, die bleiben. `weg` nennt, was im selben Zug wegfällt. */
async function bereiteWechselVor(
  alle: Gruppenschluessel[],
  stand: Schluesselring,
  weg?: { ohne: string; code: Codewechsel },
): Promise<Schluesselwechsel | undefined> {
  // Ohne eigenen Ausweis sperrte es sich selbst aus.
  if (!alle.length || !(await stelleAusweisAus(alle, stand))) return;
  let empfaenger = await frage<Empfaenger[]>('/schluessel/empfaenger');
  if (weg) {
    const { paket, bisheriger } = weg.code;
    empfaenger = empfaenger.filter((e) => e.id !== weg.ohne && e.id !== bisheriger);
    empfaenger.push({ id: paket.kennung, ausweis: paket.ausweis });
  }
  const wechsel = await baueWechsel(alle[0]!, alle, empfaenger);
  return wechsel.umschlaege[stand.geraet.id] ? wechsel : undefined;
}

async function lade(istErstes: boolean): Promise<Zugriff> {
  let stand = await holeStand();
  if (!stand && istErstes) {
    await erzeugeErsten();
    stand = await holeStand();
  }
  if (!stand) return { stand };
  for (let versuche = 3; ; versuche--) {
    const alle = await alleSchluessel(stand);
    if (!alle.length) return { stand };
    if (!stand.gesperrt) {
      await stelleAusweisAus(alle, stand);
      return { stand, schluessel: alle[0] };
    }
    // Jemand ist gegangen. Alle verbleibenden Geräte versuchen es, und das schnellste gewinnt.
    const wechsel = versuche && (await bereiteWechselVor(alle, stand));
    if (!wechsel) return { stand, schluessel: alle[0] };
    await sende('POST', '/schluessel', wechsel).catch((fehler) => {
      if (!istKonflikt(fehler)) throw fehler;
    });
    const danach = await holeStand();
    if (!danach) return { stand: danach };
    stand = danach;
  }
}

/** Ob dieses Gerät verschlüsselte Inhalte lesen kann, und womit. */
export function useZugriff() {
  const ich = useIch();
  return useQuery({
    queryKey: ['schluessel'],
    queryFn: () => nacheinander(() => lade(MITGLIEDER.find((m) => !m.ausgeschieden)?.id === ich)),
  });
}

/** Holt nach, was sich an den Schlüsseln geändert hat, ohne auf eine Meldung zu warten. */
export async function ladeSchluessel(): Promise<Zugriff> {
  const zugriff = await nacheinander(() => lade(false));
  abfragen.setQueryData<Zugriff>(['schluessel'], zugriff);
  return zugriff;
}

/**
 * Alle Schlüssel dieses Geräts. Fehlt für einen der Inhalte einer, holt es ihn nach. Jeder Bereich,
 * der Verschlüsseltes lädt, fragt erst den Server und dann das hier.
 */
export async function schluesselFuer(
  inhalte: (Verschluesselt | undefined)[],
): Promise<Gruppenschluessel[]> {
  const schluessel = await schluesselspeicher.alle();
  const versionen = new Set(schluessel.map((s) => s.version));
  // Gab es einen neuen Schlüssel, ist er vielleicht noch unterwegs. Wer gar keinen hat, bekommt ihn
  // nur mit einem QR-Code oder Wiederherstellungscode.
  if (!schluessel.length || inhalte.every((i) => !i || versionen.has(i.version))) return schluessel;
  await ladeSchluessel();
  return schluesselspeicher.alle();
}

export function aktuellerSchluessel(): Gruppenschluessel {
  const schluessel = abfragen.getQueryData<Zugriff>(['schluessel'])?.schluessel;
  if (!schluessel) throw new Error('Dieses Gerät hat keinen Schlüssel');
  return schluessel;
}

/**
 * Für alles, was verschlüsselt zum Server geht. Gilt der Schlüssel inzwischen nicht mehr, antwortet
 * der Server mit 409. Dann läuft `tu` noch einmal mit dem neuen.
 */
export async function mitSchluessel<T>(
  tu: (schluessel: Gruppenschluessel) => Promise<T>,
): Promise<T> {
  const bisheriger = aktuellerSchluessel();
  try {
    return await tu(bisheriger);
  } catch (fehler) {
    if (!istKonflikt(fehler)) throw fehler;
    const { schluessel } = await ladeSchluessel();
    if (!schluessel || schluessel.kennung === bisheriger.kennung) throw fehler;
    return tu(schluessel);
  }
}

/** Was das Abmelden mit dem Wiederherstellungscode gemacht hat. `schonWeg`: Jemand war schneller. */
export type Abgemeldet = 'neuerCode' | 'alterCode' | 'schonWeg';

/** Ein neuer Wiederherstellungscode und die Kennung des bisherigen, den er ersetzt. */
interface Codewechsel {
  paket: Codepaket;
  bisheriger?: string;
}

/**
 * Meldet ein anderes eigenes Gerät ab. Hat dieses hier Zugang, wechselt es im selben Zug den Schlüssel
 * und den Wiederherstellungscode, den `packeCode` erstellt. Ohne Zugang bleibt der bisherige Code
 * gültig, denn sonst käme womöglich niemand mehr hinein.
 */
export const entferneGeraet = (
  id: string,
  packeCode: (schluessel: Gruppenschluessel) => Promise<Codewechsel>,
  gilt: (kennung: string) => Promise<boolean>,
): Promise<Abgemeldet> =>
  nacheinander(async () => {
    for (let versuche = 4; ; versuche--) {
      const stand = await holeStand();
      const alle = stand ? await alleSchluessel(stand).catch(() => []) : [];
      const hatZugang = alle.length > 0 && (await stelleAusweisAus(alle, stand!));
      const code = hatZugang ? await packeCode(alle[0]!) : undefined;
      // Kommt ständig jemand dazu, geht es ohne den neuen Schlüssel. Wichtiger ist, dass das Gerät
      // draußen ist. Den Schlüssel wechselt danach `lade`.
      const wechsel =
        code && versuche > 2
          ? await bereiteWechselVor(alle, stand!, { ohne: id, code }).catch(() => undefined)
          : undefined;
      const abmeldung: Abmeldung = { wechsel, wiederherstellung: code?.paket };
      try {
        await sende('DELETE', `/geraete/${id}`, abmeldung);
      } catch (fehler) {
        if (fehler instanceof Ablehnung && fehler.status === 404) return 'schonWeg';
        if (istKonflikt(fehler) && versuche > 1) continue;
        // Vielleicht ging nur die Antwort verloren.
        if (!code || !(await gilt(code.paket.kennung))) throw fehler;
      }
      return code ? 'neuerCode' : 'alterCode';
    }
  });

/** Übernimmt den Inhalt eines QR-Codes. `false`, wenn er nicht zu dieser Gruppe gehört. */
export async function uebernimmCode(code: string): Promise<boolean> {
  const schluessel = ausZugangscode(code);
  return !!schluessel && (await uebernimm(schluessel));
}

/** Bewahrt den Schlüssel auf, wenn er gerade gilt, und macht damit alle Nachrichten lesbar. */
export async function uebernimm(schluessel: Gruppenschluessel): Promise<boolean> {
  const stand = abfragen.getQueryData<Zugriff>(['schluessel'])?.stand;
  if (!stand) return false;
  if (schluessel.kennung !== stand.kennung || schluessel.version !== stand.version) return false;
  await schluesselspeicher.bewahre(schluessel);
  // Was gerade lädt, hat den Speicher vielleicht noch ohne ihn gelesen.
  await abfragen.cancelQueries({ queryKey: ['schluessel'] });
  abfragen.setQueryData<Zugriff>(['schluessel'], { stand, schluessel });
  // Holt die älteren Schlüssel und sorgt dafür, dass auch künftige hier ankommen.
  void abfragen.invalidateQueries({ queryKey: ['schluessel'] });
  ladeVerschluesseltesNeu();
  return true;
}
