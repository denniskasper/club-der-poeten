import { zeitIso } from '@cdp/regeln/datum';
import {
  stelleAmTermin,
  type GesendeterKommentar,
  type Kommentarinhalt,
} from '@cdp/regeln/schnittstelle';
import type { Kommentar, MitgliedId } from '@cdp/regeln/typen';
import { entschluessle, verschluessle } from '@cdp/regeln/verschluesselung';
import { useQuery } from '@tanstack/react-query';
import { schluesselspeicher } from '@/geraet/schluesselspeicher';
import { abfragen, frage, sende } from '@/server/anfrage';
import { aktuellerSchluessel } from '@/server/schluessel';

async function lade(termin: string): Promise<Kommentar[]> {
  const [alle, schluessel] = await Promise.all([
    frage<GesendeterKommentar[]>(`/termine/${termin}/kommentare`),
    schluesselspeicher.alle(),
  ]);
  const lies = async ({ id, von, zeit, inhalt }: GesendeterKommentar): Promise<Kommentar> => {
    const k = { id, von, zeit: zeitIso(new Date(zeit)) };
    const passender = schluessel.find((s) => s.version === inhalt.version);
    if (!passender) return k;
    try {
      const stelle = stelleAmTermin(termin, id, von);
      const { text } = await entschluessle<Kommentarinhalt>(passender, stelle, inhalt);
      return { ...k, text };
    } catch {
      return k;
    }
  };
  return Promise.all(alle.map(lies));
}

/** Liegt unter `termine`, denn mit jedem Kommentar ändert sich auch die Anzahl am Termin. */
export const useKommentare = (termin: string) =>
  useQuery({ queryKey: ['termine', termin, 'kommentare'], queryFn: () => lade(termin) });

/** Mit derselben `id` noch einmal gesendet, erscheint der Kommentar trotzdem nur einmal. */
export async function kommentiere(termin: string, ich: MitgliedId, id: string, text: string) {
  const inhalt = await verschluessle(aktuellerSchluessel(), stelleAmTermin(termin, id, ich), {
    text,
  } satisfies Kommentarinhalt);
  await sende('POST', `/termine/${termin}/kommentare`, { id, inhalt });
  // Auch ohne offene Verbindung steht er danach da.
  void abfragen.invalidateQueries({ queryKey: ['termine'] });
}
