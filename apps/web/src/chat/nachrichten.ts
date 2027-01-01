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
import { ladeSchluessel, mitSchluessel } from '@/server/schluessel';

/** In dieser Reihenfolge stehen sie im Menü und unter jeder Nachricht. */
export const EMOJIS = ['👍', '❤️', '😂', '😍', '😮', '🎉'];

/** Was schon entschlüsselt ist, je Nachricht oder Reaktion. */
const gelesen = new Map<string, { daten: string; klar: unknown }>();

/** `undefined`, wenn dieses Gerät den Inhalt nicht lesen kann. */
async function lies<T>(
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
  const { id, von, zeit, inhalt, antwortAuf, terminId, versteckt } = gesendet;
  const n = { id, von, zeit: zeitIso(new Date(zeit)), reaktionen: {} };
  if (terminId) return { ...n, terminId };
  if (!inhalt) {
    // Gelöschtes bleibt auch nicht im Speicher dieses Geräts.
    for (const stelle of gelesen.keys())
      if (stelle.startsWith(`chat/${id}/`)) gelesen.delete(stelle);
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

/** Alle Schlüssel dieses Geräts. Fehlt für eine Nachricht oder Reaktion einer, holt es ihn nach. */
async function schluesselFuer(alle: GesendeteNachricht[]): Promise<Gruppenschluessel[]> {
  const schluessel = await schluesselspeicher.alle();
  const versionen = new Set(schluessel.map((s) => s.version));
  const fehlt = (inhalt?: Verschluesselt) => !!inhalt && !versionen.has(inhalt.version);
  // Gab es einen neuen Schlüssel, ist er vielleicht noch unterwegs.
  if (!alle.some((n) => fehlt(n.inhalt) || n.reaktionen.some((r) => fehlt(r.inhalt))))
    return schluessel;
  await ladeSchluessel();
  return schluesselspeicher.alle();
}

const VERLAUF = ['chat', 'nachrichten'];

async function lade(): Promise<Nachricht[]> {
  const alle = await frage<GesendeteNachricht[]>('/nachrichten');
  const schluessel = await schluesselFuer(alle);
  return Promise.all(alle.map((n) => alsNachricht(schluessel, n)));
}

async function ladeEine(id: string): Promise<Nachricht> {
  const n = await frage<GesendeteNachricht>(`/nachrichten/${id}`);
  return alsNachricht(await schluesselFuer([n]), n);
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
  const klar: Nachrichteninhalt = { text };
  await mitSchluessel(async (schluessel) => {
    const inhalt = await verschluessle(schluessel, stelleImChat(id, ich, antwortAuf), klar);
    await sende('POST', '/nachrichten', { id, inhalt, antwortAuf });
  });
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
