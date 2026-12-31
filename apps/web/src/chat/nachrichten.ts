import { zeitIso } from '@cdp/regeln/datum';
import {
  NACHRICHTEN_JE_SEITE,
  stelleImChat,
  type GesendeteNachricht,
  type Nachrichteninhalt,
  type Ungelesen,
} from '@cdp/regeln/schnittstelle';
import type { Nachricht } from '@cdp/regeln/typen';
import { entschluessle, type Gruppenschluessel } from '@cdp/regeln/verschluesselung';
import { useQuery } from '@tanstack/react-query';
import { schluesselspeicher } from '@/geraet/schluesselspeicher';
import { abfragen, frage, zeitgrenze } from '@/server/anfrage';

/** Der geladene Teil des Verlaufs. Er reicht immer bis zur neuesten Nachricht. */
export interface Verlauf {
  nachrichten: Nachricht[];
  /** Ob es davor noch weitere gibt. */
  aeltere: boolean;
  /** Was beim Laden noch ungelesen war. */
  ungelesen: Ungelesen;
}

export const VERLAUF = ['chat', 'nachrichten'];

/** Was schon entschlüsselt ist. Nachrichten ändern sich nicht. */
const entschluesselt = new Map<string, Nachricht>();

async function lies(
  { id, von, zeit, inhalt }: GesendeteNachricht,
  schluessel: Gruppenschluessel[],
): Promise<Nachricht> {
  const bekannt = entschluesselt.get(id);
  if (bekannt) return bekannt;
  const n = { id, von, zeit: zeitIso(new Date(zeit)), reaktionen: {} };
  const passender = schluessel.find((s) => s.version === inhalt.version);
  try {
    if (!passender) throw new Error('Schlüssel fehlt');
    const stelle = stelleImChat(id, von);
    const { text } = await entschluessle<Nachrichteninhalt>(passender, stelle, inhalt);
    entschluesselt.set(id, { ...n, text });
    return entschluesselt.get(id)!;
  } catch {
    return { ...n, unlesbar: true };
  }
}

async function hole(suche = '', abbruch?: AbortSignal): Promise<Nachricht[]> {
  const [alle, schluessel] = await Promise.all([
    frage<GesendeteNachricht[]>(`/nachrichten${suche}`, { signal: abbruch }),
    schluesselspeicher.alle(),
  ]);
  return Promise.all(alle.map((n) => lies(n, schluessel)));
}

const geladener = () => abfragen.getQueryData<Verlauf>(VERLAUF);

/** Beim ersten Mal nur der neueste Teil, danach alles, was schon geladen war, samt Neuem. */
async function lade(): Promise<Verlauf> {
  const ab = geladener()?.nachrichten[0]?.id;
  const [nachrichten, ungelesen] = await Promise.all([
    hole(ab && `?ab=${ab}`),
    frage<Ungelesen>('/gelesen'),
  ]);
  const bisher = geladener();
  if (!ab || !bisher)
    return { nachrichten, ungelesen, aeltere: nachrichten.length >= NACHRICHTEN_JE_SEITE };
  // Was inzwischen beim Hochscrollen dazukam, bleibt.
  const davor = bisher.nachrichten.slice(
    0,
    Math.max(
      0,
      bisher.nachrichten.findIndex((n) => n.id === ab),
    ),
  );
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

export const aendereVerlauf = (aendere: (v: Verlauf) => Verlauf) =>
  abfragen.setQueryData<Verlauf>(VERLAUF, (v) => v && aendere(v));

export async function ladeAeltere() {
  const erste = geladener()?.nachrichten[0]?.id;
  if (!erste) return;
  const nachrichten = await hole(`?vor=${erste}`, zeitgrenze());
  aendereVerlauf((v) =>
    v.nachrichten[0]?.id === erste
      ? {
          ...v,
          nachrichten: [...nachrichten, ...v.nachrichten],
          aeltere: nachrichten.length >= NACHRICHTEN_JE_SEITE,
        }
      : v,
  );
}

/** Damit der Chat auch beim nächsten Öffnen nur den neuesten Teil lädt und zeichnet. */
export const vergissAeltere = () =>
  aendereVerlauf((v) =>
    v.nachrichten.length > NACHRICHTEN_JE_SEITE
      ? { ...v, nachrichten: v.nachrichten.slice(-NACHRICHTEN_JE_SEITE), aeltere: true }
      : v,
  );

/** Zeigt eine eigene Nachricht im Verlauf, sobald der Server sie hat. */
export async function nimmAuf(gesendet: GesendeteNachricht) {
  const n = await lies(gesendet, await schluesselspeicher.alle());
  aendereVerlauf((v) =>
    v.nachrichten.some((m) => m.id === n.id) ? v : { ...v, nachrichten: [...v.nachrichten, n] },
  );
  // Auch ohne offene Verbindung kommt so alles an, was andere inzwischen geschrieben haben.
  void abfragen.invalidateQueries({ queryKey: ['chat'] });
}
