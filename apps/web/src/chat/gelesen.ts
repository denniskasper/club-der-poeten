import type { Ungelesen } from '@cdp/regeln/schnittstelle';
import { useQuery } from '@tanstack/react-query';
import { SICHTBAR } from '@/app/bereiche';
import { abfragen, frage, sende } from '@/server/anfrage';
import { aendereVerlauf } from './nachrichten';

const UNGELESEN = ['chat', 'gelesen'];
const NICHTS: Ungelesen = { anzahl: 0, ab: null };

let imChat = false;
/** Solange der Chat offen ist, entscheidet er selbst, was davon schon gelesen ist. */
export const setzeImChat = (offen: boolean) => void (imChat = offen);

export const zeigeUngelesen = (u: Ungelesen) => void abfragen.setQueryData(UNGELESEN, u);

/** Wie viele Nachrichten dieses Mitglied noch auf keinem Gerät gelesen hat. */
export const useUngelesen = () =>
  useQuery({
    queryKey: UNGELESEN,
    queryFn: async () => {
      const neu = await frage<Ungelesen>('/gelesen');
      const alt = abfragen.getQueryData<Ungelesen>(UNGELESEN);
      // Sonst blitzt die Zahl bei jeder Nachricht auf, die man gerade ankommen sieht.
      return imChat && alt && neu.anzahl > alt.anzahl ? alt : neu;
    },
    enabled: SICHTBAR.chat,
  }).data?.anzahl ?? 0;

export function markiereGelesen(bis: string) {
  zeigeUngelesen(NICHTS);
  aendereVerlauf((v) => ({ ...v, ungelesen: NICHTS }));
  // Auch wer die App gleich nach dem Lesen schließt, hat gelesen. Geht es trotzdem verloren, ist die
  // Nachricht nach dem nächsten Verbinden einfach wieder ungelesen.
  void sende('PUT', '/gelesen', { bis }, { keepalive: true }).catch(() => {});
}
