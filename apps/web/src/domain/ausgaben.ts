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
import { lies, vergiss } from '@/chat/nachrichten';
import type { Bilddatei } from '@/foto';
import { abfragen, frage, sende } from '@/server/anfrage';
import { ladeHoch, packeBild } from '@/server/dateien';
import { mitSchluessel, schluesselFuer } from '@/server/schluessel';

const AUSGABEN = ['geld', 'ausgaben'];

async function alsAusgabe(
  schluessel: Gruppenschluessel[],
  { inhalt, zeit, ...a }: GesendeteAusgabe,
): Promise<Ausgabe> {
  const stelle = stelleDerAusgabe(a.id, a.eingetragenVon);
  const klar = await lies<Ausgabeninhalt>(schluessel, stelle, inhalt);
  return {
    ...a,
    zeit: zeitIso(new Date(zeit)),
    ...(klar ? { titel: klar.titel, beleg: klar.beleg } : { titel: '', unlesbar: true }),
  };
}

async function lade(): Promise<Ausgabe[]> {
  const alle = await frage<GesendeteAusgabe[]>('/ausgaben');
  const schluessel = await schluesselFuer(alle.map((a) => a.inhalt));
  for (const { id } of abfragen.getQueryData<Ausgabe[]>(AUSGABEN) ?? [])
    if (!alle.some((a) => a.id === id)) vergiss(`geld/${id}/`);
  return Promise.all(alle.map((a) => alsAusgabe(schluessel, a)));
}

/** Alle Ausgaben der Gruppe, die älteste zuerst. */
export const useAusgaben = () => useQuery({ queryKey: AUSGABEN, queryFn: lade });

/** Auch ohne offene Verbindung stimmt danach, was auf dem Bildschirm steht. */
async function ladeNeu() {
  void abfragen.invalidateQueries({ queryKey: ['chat'] });
  await abfragen.invalidateQueries({ queryKey: ['geld'] });
}

/**
 * Mit derselben `id` noch einmal gesendet, entsteht die Ausgabe trotzdem nur einmal. Der Beleg trägt
 * dieselbe Kennung, so gehört auch er zum zweiten Versuch.
 */
export async function trageEin(
  ich: MitgliedId,
  {
    titel,
    beleg,
    ...angaben
  }: Omit<NeueAusgabe, 'inhalt' | 'datei'> & { titel: string; beleg?: Bilddatei },
) {
  const stelle = stelleDerAusgabe(angaben.id, ich);
  // Wechselt der Schlüssel, auch zwischen Beleg und Ausgabe, geht beides mit dem neuen noch einmal los.
  await mitSchluessel(async (schluessel) => {
    const bild = beleg && (await packeBild(schluessel, angaben.id, beleg));
    const klar: Ausgabeninhalt = { titel, ...(bild && { beleg: bild.foto }) };
    const inhalt = await verschluessle(schluessel, stelle, klar);
    if (bild) await ladeHoch(bild.paket, beleg.blob);
    const neu: NeueAusgabe = { ...angaben, inhalt, datei: bild?.paket.datei.id };
    await sende('POST', '/ausgaben', neu);
  });
  void ladeNeu();
}

export async function loesche(id: string) {
  await sende('DELETE', `/ausgaben/${id}`);
  await ladeNeu();
}
