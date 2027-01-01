import { zeitIso } from '@cdp/regeln/datum';
import {
  alsReaktion,
  stelleDerReaktion,
  stelleImChat,
  type GesendeteNachricht,
  type Nachrichteninhalt,
  type Reaktionsinhalt,
  type Verschluesselt,
} from '@cdp/regeln/schnittstelle';
import type { MitgliedId, Nachricht } from '@cdp/regeln/typen';
import { entschluessle, verschluessle, type Gruppenschluessel } from '@cdp/regeln/verschluesselung';
import { useQuery } from '@tanstack/react-query';
import { schluesselspeicher } from '@/geraet/schluesselspeicher';
import { abfragen, frage, sende } from '@/server/anfrage';
import { aktuellerSchluessel } from '@/server/schluessel';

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

/** Gelöschtes bleibt auch nicht im Speicher dieses Geräts. */
function vergiss(anfang: string) {
  for (const stelle of gelesen.keys()) if (stelle.startsWith(anfang)) gelesen.delete(stelle);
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
  const { id, von, zeit, inhalt, antwortAuf, terminId, ausgabeId, versteckt } = gesendet;
  const n = { id, von, zeit: zeitIso(new Date(zeit)), reaktionen: {} };
  if (terminId) return { ...n, terminId };
  if (ausgabeId) {
    if (gesendet.ausgabeGeloescht) vergiss(`geld/${ausgabeId}/`);
    return { ...n, ausgabeId, geloescht: gesendet.ausgabeGeloescht };
  }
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
    ...(klar ? { text: klar.text } : { unlesbar: true }),
  };
}

const VERLAUF = ['chat', 'nachrichten'];

async function lade(): Promise<Nachricht[]> {
  const [alle, schluessel] = await Promise.all([
    frage<GesendeteNachricht[]>('/nachrichten'),
    schluesselspeicher.alle(),
  ]);
  return Promise.all(alle.map((n) => alsNachricht(schluessel, n)));
}

async function ladeEine(id: string): Promise<Nachricht> {
  const [n, schluessel] = await Promise.all([
    frage<GesendeteNachricht>(`/nachrichten/${id}`),
    schluesselspeicher.alle(),
  ]);
  return alsNachricht(schluessel, n);
}

export const useNachrichten = () => useQuery({ queryKey: VERLAUF, queryFn: lade });

/** Eine einzelne Nachricht für ein Zitat, solange der Verlauf sie noch nicht enthält. */
export const useZitierte = (id: string | undefined, fehlt: boolean) =>
  useQuery({
    queryKey: ['chat', 'nachricht', id],
    queryFn: () => ladeEine(id!),
    enabled: !!id && fehlt,
  }).data;

/** Lädt den Verlauf so, dass auch Fehlendes darin steht. Er kommt immer im Ganzen. */
export const ladeVerlauf = () =>
  abfragen.refetchQueries({ queryKey: VERLAUF }, { throwOnError: true });

/** Auch ohne offene Verbindung zeigt der Verlauf danach die Änderung. */
const nachladen = () => void abfragen.invalidateQueries({ queryKey: ['chat'] });

/** Mit derselben `id` noch einmal gesendet, kommt die Nachricht trotzdem nur einmal an. */
export async function sendeText(ich: MitgliedId, id: string, text: string, antwortAuf?: string) {
  const inhalt = await verschluessle(aktuellerSchluessel(), stelleImChat(id, ich, antwortAuf), {
    text,
  } satisfies Nachrichteninhalt);
  await sende('POST', '/nachrichten', { id, inhalt, antwortAuf });
  nachladen();
}

let letzteReaktion: Promise<unknown> = Promise.resolve();

/** Setzt eine eigene Reaktion oder nimmt sie zurück. */
export function reagiere(ich: MitgliedId, id: string, emoji: string, an: boolean): Promise<void> {
  const tu = async () => {
    // Alle eigenen Emojis stehen zusammen im Verschlüsselten. Deshalb zählt der neueste Stand.
    const { reaktionen } = await ladeEine(id);
    const emojis = EMOJIS.filter((e) => (e === emoji ? an : reaktionen[e]?.includes(ich)));
    const pfad = `/nachrichten/${id}/reaktion`;
    if (emojis.length) {
      const stelle = stelleDerReaktion(id, ich);
      const inhalt = await verschluessle(aktuellerSchluessel(), stelle, alsReaktion(emojis));
      await sende('PUT', pfad, { inhalt });
    } else await sende('DELETE', pfad);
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
