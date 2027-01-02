import type { Codeanfrage, Einladungsstand, Ich } from '@cdp/regeln/schnittstelle';
import { useQuery } from '@tanstack/react-query';
import { verwirfAlle } from '@/chat/postausgang';
import { codespeicher } from '@/geraet/codespeicher';
import { schluesselspeicher } from '@/geraet/schluesselspeicher';
import { abfragen, Ablehnung, frage, sende } from './anfrage';

export const SERVER_FEHLT = 'Der Server ist nicht erreichbar. Versuche es gleich noch einmal.';

/** Wer auf diesem Gerät angemeldet ist, oder `null`. */
export const useAngemeldet = () =>
  useQuery({
    queryKey: ['ich'],
    queryFn: () =>
      frage<Ich>('/ich').catch((fehler) => {
        if (fehler instanceof Ablehnung && fehler.status === 401) return null;
        throw fehler;
      }),
    retry: false,
    refetchInterval: ({ state }) => (state.status === 'error' ? 5000 : false),
  });

export const useEinladungsstand = (token: string) =>
  useQuery({
    queryKey: ['einladung', token],
    queryFn: () => sende<{ stand: Einladungsstand }>('POST', '/einladung', { token }),
  });

/** Mit Einladungslink zum Beitreten, sonst zum Anmelden. */
export const fordereCodeAn = (email: string, beitritt?: { token: string; name: string }) =>
  beitritt
    ? sende<Codeanfrage>('POST', '/beitritt', { ...beitritt, email })
    : sende<Codeanfrage>('POST', '/anmeldung', { email });

export async function bestaetige(versuch: string, code: string) {
  beginne(await sende<Ich>('POST', '/sitzung', { versuch, code }));
}

/** Ab jetzt zeigt die App, was dieses Mitglied sieht. */
export function beginne(ich: Ich) {
  // Was vorher geladen war, gehörte vielleicht jemand anderem.
  abfragen.removeQueries({ predicate: ({ queryKey }) => queryKey[0] !== 'ich' });
  abfragen.setQueryData(['ich'], ich);
}

/** Lädt die App danach neu, damit nichts von der Gruppe im Speicher bleibt. */
export async function meldeAb() {
  await beende('/sitzung');
  await verwirfAlle();
  location.assign('/');
}

const beende = (pfad: string) =>
  sende('DELETE', pfad).catch((fehler) => {
    // Schon abgemeldet, etwa in einem anderen Tab.
    if (!(fehler instanceof Ablehnung && fehler.status === 401)) throw fehler;
  });

/** Beendet die Mitgliedschaft. Anders als beim Abmelden bleibt auch der Zugang zu Altem nicht hier. */
export async function verlasseGruppe(ich: string) {
  await beende('/ich');
  await verwirfAlle();
  codespeicher.leere(ich);
  await schluesselspeicher.leere().catch(() => {});
  location.assign('/');
}
