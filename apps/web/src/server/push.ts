import type { Pushstand } from '@cdp/regeln/schnittstelle';
import { useQuery } from '@tanstack/react-query';
import { push } from '@/geraet/push';
import { abfragen, frage, sende } from './anfrage';

/** An ist Push erst, wenn Gerät und Server dieselbe Adresse kennen. */
export const usePush = () =>
  useQuery({
    queryKey: ['push'],
    enabled: push.geht() === 'ja',
    // In den Einstellungen des Geräts kann es sich jederzeit ändern.
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always',
    queryFn: async () => {
      const [{ schluessel, endpunkt }, hier] = await Promise.all([
        frage<Pushstand>('/push'),
        push.endpunkt(),
      ]);
      return { schluessel, an: !!endpunkt && endpunkt === hier };
    },
  });

const ladeNeu = () => abfragen.invalidateQueries({ queryKey: ['push'] });

/** Gibt zurück, warum es nicht ging, falls das Mitglied es nicht erlaubt. */
export async function schaltePushEin(schluessel: string) {
  const empfaenger = await push.schalteEin(schluessel);
  if (typeof empfaenger === 'string') return empfaenger;
  await sende('PUT', '/push', empfaenger);
  await ladeNeu();
}

export async function schaltePushAus() {
  await sende('DELETE', '/push');
  // Der Server schickt nichts mehr. Ob auch der Browser aufräumt, ist dann egal.
  await push.schalteAus().catch(() => {});
  await ladeNeu();
}
