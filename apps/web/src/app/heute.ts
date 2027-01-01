import { tagIso } from '@cdp/regeln/datum';
import { darfFestlegen } from '@cdp/regeln/termine';
import type { Termin } from '@cdp/regeln/typen';
import { useSyncExternalStore } from 'react';
import { useIch } from './ich';

const heute = () => tagIso(new Date());

/** Die App bleibt oft tagelang offen. Was von der Zeit abhängt, prüft sie deshalb immer wieder. */
function imTakt(melde: () => void) {
  const takt = setInterval(melde, 60_000);
  document.addEventListener('visibilitychange', melde);
  return () => {
    clearInterval(takt);
    document.removeEventListener('visibilitychange', melde);
  };
}

/** Mit einem neuen Tag stimmen „Morgen“ und „noch 3 Tage“ nicht mehr. */
export const useHeute = () => useSyncExternalStore(imTakt, heute);

export function useDarfFestlegen(termin: Termin) {
  const ich = useIch();
  return useSyncExternalStore(imTakt, () => darfFestlegen(termin, ich, new Date()));
}
