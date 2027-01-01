import { zeitIso } from '@cdp/regeln/datum';
import {
  NACHRICHTEN_HOECHSTENS,
  NACHRICHTEN_JE_SEITE,
  alsReaktion,
  stelleDerReaktion,
  stelleImChat,
  type Ausgabeninhalt,
  type GesendeteNachricht,
  type Nachrichteninhalt,
  type Nachweisinhalt,
  type Reaktionsinhalt,
  type Ungelesen,
  type Verschluesselt,
} from '@cdp/regeln/schnittstelle';
import type { MitgliedId, Nachricht } from '@cdp/regeln/typen';
import { entschluessle, verschluessle, type Gruppenschluessel } from '@cdp/regeln/verschluesselung';
import { useQuery } from '@tanstack/react-query';
import { schluesselspeicher } from '@/geraet/schluesselspeicher';
import { abfragen, frage, sende, zeitgrenze } from '@/server/anfrage';
import { vergissDatei } from '@/server/dateien';
import { mitSchluessel, schluesselFuer } from '@/server/schluessel';

/** Der geladene Teil des Verlaufs. Er reicht immer bis zur neuesten Nachricht. */
export interface Verlauf {
  nachrichten: Nachricht[];
  /** Ob es davor noch weitere gibt. */
  aeltere: boolean;
  /** Was beim Laden noch ungelesen war. */
  ungelesen: Ungelesen;
}

export const VERLAUF = ['chat', 'nachrichten'];

/** In dieser Reihenfolge stehen sie im Menü und unter jeder Nachricht. */
export const EMOJIS = ['👍', '❤️', '😂', '😍', '😮', '🎉'];

/** Was schon entschlüsselt ist, je Nachricht oder Reaktion. */
const gelesen = new Map<string, { daten: string; klar: unknown }>();

/** `undefined`, wenn dieses Gerät den Inhalt nicht lesen kann. */
export async function lies<T>(
  schluessel: Gruppenschluessel[],
  stelle: string,
  inhalt: Verschluesselt,
): Promise<T | undefined> {
  const bekannt = gelesen.get(stelle);
  if (bekannt?.daten === inhalt.daten) return bekannt.klar as T;
  const passender = schluessel.find((s) => s.version === inhalt.version);
  if (!passender) return;
  try {
    const klar = await entschluessle<T>(passender, stelle, inhalt);
    gelesen.set(stelle, { daten: inhalt.daten, klar });
    return klar;
  } catch {
    return;
  }
}

/** Gelöschtes bleibt auch nicht im Speicher dieses Geräts, ebenso wenig Bild oder Aufnahme darin. */
export function vergiss(anfang: string) {
  for (const [stelle, { klar }] of gelesen) {
    if (!stelle.startsWith(anfang)) continue;
    gelesen.delete(stelle);
    const { foto, sprache, beleg, nachweis } = klar as Partial<
      Nachrichteninhalt & Ausgabeninhalt & Nachweisinhalt
    >;
    for (const mitDatei of [foto, sprache, beleg, nachweis])
      if (mitDatei) vergissDatei(mitDatei.datei.id);
  }
}

async function liesReaktionen(schluessel: Gruppenschluessel[], n: GesendeteNachricht) {
  const alle = await Promise.all(
    n.reaktionen.map(async ({ von, inhalt }) => {
      const stelle = stelleDerReaktion(n.id, von);
      return { von, emojis: (await lies<Reaktionsinhalt>(schluessel, stelle, inhalt))?.emojis };
    }),
  );
  const reaktionen: Nachricht['reaktionen'] = {};
  for (const emoji of EMOJIS) {
    const wer = alle.filter((r) => r.emojis?.includes(emoji)).map((r) => r.von);
    if (wer.length) reaktionen[emoji] = wer;
  }
  return reaktionen;
}

async function alsNachricht(
  schluessel: Gruppenschluessel[],
  gesendet: GesendeteNachricht,
): Promise<Nachricht> {
  const { id, von, zeit, inhalt, antwortAuf, terminId, ausgabeId, zahlungId, versteckt } = gesendet;
  const n = { id, von, zeit: zeitIso(new Date(zeit)), reaktionen: {} };
  if (terminId) return { ...n, terminId };
  if (ausgabeId) {
    if (gesendet.ausgabeGeloescht) vergiss(`geld/${ausgabeId}/`);
    return { ...n, ausgabeId, geloescht: gesendet.ausgabeGeloescht };
  }
  if (zahlungId) return { ...n, zahlungId, geloescht: gesendet.zahlungGeloescht };
  if (!inhalt) {
    vergiss(`chat/${id}/`);
    return { ...n, geloescht: true, versteckt };
  }
  const stelle = stelleImChat(id, von, antwortAuf);
  const klar = await lies<Nachrichteninhalt>(schluessel, stelle, inhalt);
  return {
    ...n,
    antwortAuf,
    reaktionen: await liesReaktionen(schluessel, gesendet),
    ...(klar
      ? { text: klar.text || undefined, foto: klar.foto, sprache: klar.sprache }
      : { unlesbar: true }),
  };
}

/** Alle Schlüssel, die es für diese Nachrichten und ihre Reaktionen braucht. */
const schluesselZu = (alle: GesendeteNachricht[]) =>
  schluesselFuer(alle.flatMap((n) => [n.inhalt, ...n.reaktionen.map((r) => r.inhalt)]));

async function hole(suche = '', abbruch?: AbortSignal): Promise<Nachricht[]> {
  const alle = await frage<GesendeteNachricht[]>(`/nachrichten${suche}`, { signal: abbruch });
  const schluessel = await schluesselZu(alle);
  return Promise.all(alle.map((n) => alsNachricht(schluessel, n)));
}

async function ladeEine(id: string): Promise<Nachricht> {
  const n = await frage<GesendeteNachricht>(`/nachrichten/${id}`);
  return alsNachricht(await schluesselZu([n]), n);
}

const geladener = () => abfragen.getQueryData<Verlauf>(VERLAUF);

/** Was weiter oben schon geladen ist, auf neuem Stand, je Nachricht. */
async function ladeDavorNeu(davor: Nachricht[], bis: string) {
  const stuecke: Promise<Nachricht[]>[] = [];
  for (let ende = davor.length; ende > 0; ende -= NACHRICHTEN_HOECHSTENS) {
    const ab = davor[Math.max(0, ende - NACHRICHTEN_HOECHSTENS)]!.id;
    stuecke.push(hole(`?ab=${ab}&vor=${davor[ende]?.id ?? bis}`));
  }
  return new Map((await Promise.all(stuecke)).flat().map((n) => [n.id, n]));
}

/**
 * Beim ersten Mal nur der neueste Teil, danach das schon Geladene samt Neuem. Auch weiter oben kann
 * jemand reagiert oder etwas gelöscht haben.
 */
async function lade(): Promise<Verlauf> {
  const geladen = geladener()?.nachrichten ?? [];
  const schnitt = Math.max(0, geladen.length - NACHRICHTEN_JE_SEITE);
  const ab = geladen[schnitt]?.id;
  const [nachrichten, ungelesen, neuerStand] = await Promise.all([
    hole(ab && `?ab=${ab}`),
    frage<Ungelesen>('/gelesen'),
    ab ? ladeDavorNeu(geladen.slice(0, schnitt), ab) : undefined,
  ]);
  const bisher = geladener();
  // Kam zu viel dazu, liefert der Server nur den neuesten Teil. Der schließt nicht an das Geladene an.
  if (!ab || !bisher || nachrichten[0]?.id !== ab)
    return { nachrichten, ungelesen, aeltere: nachrichten.length >= NACHRICHTEN_JE_SEITE };
  // Was man beim Hochscrollen geladen hat, bleibt davor stehen.
  const stelle = bisher.nachrichten.findIndex((n) => n.id === ab);
  const davor = bisher.nachrichten
    .slice(0, Math.max(0, stelle))
    .map((n) => neuerStand?.get(n.id) ?? n);
  return { nachrichten: [...davor, ...nachrichten], ungelesen, aeltere: bisher.aeltere };
}

export const useNachrichten = () =>
  useQuery({
    queryKey: VERLAUF,
    queryFn: lade,
    // Einmal Geladenes lässt sich auch ohne Netz wieder öffnen, sonst zählt der neueste Stand.
    gcTime: Infinity,
    refetchOnMount: 'always',
  });

/** Eine einzelne Nachricht für ein Zitat, solange der Verlauf sie noch nicht enthält. */
export const useZitierte = (id: string | undefined, fehlt: boolean) =>
  useQuery({
    queryKey: ['chat', 'nachricht', id],
    queryFn: () => ladeEine(id!),
    enabled: !!id && fehlt,
  }).data;

export const aendereVerlauf = (aendere: (v: Verlauf) => Verlauf) =>
  abfragen.setQueryData<Verlauf>(VERLAUF, (v) => v && aendere(v));

/** Lädt, was direkt vor dem Geladenen steht. Mit `ab` reicht es höchstens bis zu dieser Nachricht. */
export async function ladeAeltere(ab?: string) {
  const erste = geladener()?.nachrichten[0]?.id;
  if (!erste) return;
  const stand = abfragen.getQueryState(VERLAUF)?.dataUpdatedAt;
  const nachrichten = await hole(`?vor=${erste}${ab ? `&ab=${ab}` : ''}`, zeitgrenze());
  if (ab && !nachrichten.length) throw new Error('Diese Nachricht steht nicht davor');
  const jetzt = abfragen.getQueryState(VERLAUF);
  aendereVerlauf((v) =>
    v.nachrichten[0]?.id === erste
      ? {
          ...v,
          nachrichten: [...nachrichten, ...v.nachrichten],
          // Endet der Teil bei `ab`, sagt seine Länge nichts darüber, ob es davor noch etwas gibt.
          aeltere: ab ? v.aeltere : nachrichten.length >= NACHRICHTEN_JE_SEITE,
        }
      : v,
  );
  // Hat sich inzwischen etwas geändert, ist dieser Teil vielleicht schon überholt.
  if (jetzt?.fetchStatus === 'fetching' || jetzt?.dataUpdatedAt !== stand)
    void abfragen.invalidateQueries({ queryKey: VERLAUF });
}

/** Lädt so weit zurück, bis auch diese Nachricht im Verlauf steht, oder bis `gilt` es abbricht. */
export async function ladeBis(id: string, gilt: () => boolean) {
  while (gilt()) {
    const geladen = geladener()?.nachrichten;
    if (!geladen?.length || geladen.some((n) => n.id === id)) return;
    await ladeAeltere(id);
  }
}

/**
 * Damit der Chat auch beim nächsten Öffnen nur den neuesten Teil lädt und zeichnet. Ungelesenes
 * bleibt, sonst fehlte die Stelle, an der es beginnt.
 */
export const vergissAeltere = () =>
  aendereVerlauf((v) => {
    const neu = v.nachrichten.findIndex((n) => n.id === v.ungelesen.ab);
    const ende = Math.max(0, v.nachrichten.length - NACHRICHTEN_JE_SEITE);
    const schnitt = neu < 0 ? ende : Math.min(neu, ende);
    return schnitt ? { ...v, nachrichten: v.nachrichten.slice(schnitt), aeltere: true } : v;
  });

/** Zeigt eine eigene Nachricht im Verlauf, sobald der Server sie hat. */
export async function nimmAuf(gesendet: GesendeteNachricht) {
  const n = await alsNachricht(await schluesselspeicher.alle(), gesendet);
  // In einen leeren Verlauf kommt sie erst beim Laden, sonst fehlte, was andere davor geschrieben haben.
  aendereVerlauf((v) =>
    !v.nachrichten.length || v.nachrichten.some((m) => m.id === n.id)
      ? v
      : { ...v, nachrichten: [...v.nachrichten, n] },
  );
  // Auch ohne offene Verbindung kommt so alles an, was andere inzwischen geschrieben haben.
  await abfragen.invalidateQueries({ queryKey: ['chat'] });
  // TanStack Query meldet Neues erst einen Moment später. Bis dahin stünde sie weder im Verlauf noch
  // im Postausgang, und ein Foto verschwände kurz.
  await new Promise((fertig) => setTimeout(fertig));
}

/** Auch ohne offene Verbindung zeigt der Verlauf danach die Änderung. */
const nachladen = () => void abfragen.invalidateQueries({ queryKey: ['chat'] });

let letzteReaktion: Promise<unknown> = Promise.resolve();

/** Setzt eine eigene Reaktion oder nimmt sie zurück. */
export function reagiere(ich: MitgliedId, id: string, emoji: string, an: boolean): Promise<void> {
  const tu = async () => {
    // Alle eigenen Emojis stehen zusammen im Verschlüsselten. Deshalb zählt der neueste Stand.
    const { reaktionen } = await ladeEine(id);
    const emojis = EMOJIS.filter((e) => (e === emoji ? an : reaktionen[e]?.includes(ich)));
    const pfad = `/nachrichten/${id}/reaktion`;
    if (emojis.length)
      await mitSchluessel(async (schluessel) => {
        const stelle = stelleDerReaktion(id, ich);
        const inhalt = await verschluessle(schluessel, stelle, alsReaktion(emojis));
        await sende('PUT', pfad, { inhalt });
      });
    else await sende('DELETE', pfad);
    nachladen();
  };
  // Nacheinander, sonst überschreibt bei schnellem Tippen eine Reaktion die andere.
  const fertig = letzteReaktion.then(tu);
  letzteReaktion = fertig.catch(() => {});
  return fertig;
}

export async function loescheFuerAlle(id: string) {
  await sende('DELETE', `/nachrichten/${id}`);
  nachladen();
}

/** Gilt auf allen eigenen Geräten. */
export async function loescheFuerMich(id: string) {
  await sende('PUT', `/nachrichten/${id}/versteckt`);
  nachladen();
}
