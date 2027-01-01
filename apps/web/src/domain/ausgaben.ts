import { zeitIso } from '@cdp/regeln/datum';
import {
  stelleDerAusgabe,
  type Ausgabeninhalt,
  type GesendeteAusgabe,
  type NeueAusgabe,
} from '@cdp/regeln/schnittstelle';
import type { Ausgabe, MitgliedId } from '@cdp/regeln/typen';
import { verschluessle, type Gruppenschluessel } from '@cdp/regeln/verschluesselung';
import { useQuery } from '@tanstack/react-query';
import { lies } from '@/chat/nachrichten';
import { schluesselspeicher } from '@/geraet/schluesselspeicher';
import { abfragen, frage, sende } from '@/server/anfrage';
import { aktuellerSchluessel } from '@/server/schluessel';

async function alsAusgabe(
  schluessel: Gruppenschluessel[],
  { inhalt, zeit, ...a }: GesendeteAusgabe,
): Promise<Ausgabe> {
  const stelle = stelleDerAusgabe(a.id, a.eingetragenVon);
  const klar = await lies<Ausgabeninhalt>(schluessel, stelle, inhalt);
  return {
    ...a,
    zeit: zeitIso(new Date(zeit)),
    ...(klar ? { titel: klar.titel } : { titel: '', unlesbar: true }),
  };
}

async function lade(): Promise<Ausgabe[]> {
  const [alle, schluessel] = await Promise.all([
    frage<GesendeteAusgabe[]>('/ausgaben'),
    schluesselspeicher.alle(),
  ]);
  return Promise.all(alle.map((a) => alsAusgabe(schluessel, a)));
}

/** Alle Ausgaben der Gruppe, die älteste zuerst. */
export const useAusgaben = () => useQuery({ queryKey: ['geld', 'ausgaben'], queryFn: lade });

/** Auch ohne offene Verbindung stimmt danach, was auf dem Bildschirm steht. */
async function ladeNeu() {
  void abfragen.invalidateQueries({ queryKey: ['chat'] });
  await abfragen.invalidateQueries({ queryKey: ['geld'] });
}

/** Mit derselben `id` noch einmal gesendet, entsteht die Ausgabe trotzdem nur einmal. */
export async function trageEin(
  ich: MitgliedId,
  { titel, ...angaben }: Omit<NeueAusgabe, 'inhalt'> & Ausgabeninhalt,
) {
  const stelle = stelleDerAusgabe(angaben.id, ich);
  const klar = { titel } satisfies Ausgabeninhalt;
  const inhalt = await verschluessle(aktuellerSchluessel(), stelle, klar);
  await sende('POST', '/ausgaben', { ...angaben, inhalt });
  void ladeNeu();
}

export async function loesche(id: string) {
  await sende('DELETE', `/ausgaben/${id}`);
  await ladeNeu();
}
