import { zeitIso } from '@cdp/regeln/datum';
import {
  stelleImChat,
  type GesendeteNachricht,
  type Nachrichteninhalt,
} from '@cdp/regeln/schnittstelle';
import type { MitgliedId, Nachricht } from '@cdp/regeln/typen';
import { entschluessle, verschluessle } from '@cdp/regeln/verschluesselung';
import { useQuery } from '@tanstack/react-query';
import { schluesselspeicher } from '@/geraet/schluesselspeicher';
import { abfragen, frage, sende } from '@/server/anfrage';
import { aktuellerSchluessel } from '@/server/schluessel';

/** Was schon entschlüsselt ist. Nachrichten ändern sich nicht. */
const gelesen = new Map<string, Nachricht>();

async function lade(): Promise<Nachricht[]> {
  const [alle, schluessel] = await Promise.all([
    frage<GesendeteNachricht[]>('/nachrichten'),
    schluesselspeicher.alle(),
  ]);
  const lies = async ({
    id,
    von,
    zeit,
    inhalt,
    terminId,
  }: GesendeteNachricht): Promise<Nachricht> => {
    const bekannt = gelesen.get(id);
    if (bekannt) return bekannt;
    const n = { id, von, zeit: zeitIso(new Date(zeit)), reaktionen: {} };
    if (!inhalt) return { ...n, terminId };
    const passender = schluessel.find((s) => s.version === inhalt.version);
    try {
      if (!passender) throw new Error('Schlüssel fehlt');
      const stelle = stelleImChat(id, von);
      const { text } = await entschluessle<Nachrichteninhalt>(passender, stelle, inhalt);
      gelesen.set(id, { ...n, text });
      return gelesen.get(id)!;
    } catch {
      return { ...n, unlesbar: true };
    }
  };
  return Promise.all(alle.map(lies));
}

export const useNachrichten = () => useQuery({ queryKey: ['chat', 'nachrichten'], queryFn: lade });

/** Mit derselben `id` noch einmal gesendet, kommt die Nachricht trotzdem nur einmal an. */
export async function sendeText(ich: MitgliedId, id: string, text: string) {
  const inhalt = await verschluessle(aktuellerSchluessel(), stelleImChat(id, ich), {
    text,
  } satisfies Nachrichteninhalt);
  await sende('POST', '/nachrichten', { id, inhalt });
  // Auch ohne offene Verbindung steht sie danach im Verlauf.
  void abfragen.invalidateQueries({ queryKey: ['chat'] });
}
