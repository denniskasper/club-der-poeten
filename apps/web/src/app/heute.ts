import { tagIso } from '@cdp/regeln/datum';
import { useSyncExternalStore } from 'react';

const heute = () => tagIso(new Date());

/** Die App bleibt oft tagelang offen. Mit einem neuen Tag stimmen „Morgen“ und „noch 3 Tage“ nicht mehr. */
export const useHeute = () =>
  useSyncExternalStore((melde) => {
    const takt = setInterval(melde, 60_000);
    document.addEventListener('visibilitychange', melde);
    return () => {
      clearInterval(takt);
      document.removeEventListener('visibilitychange', melde);
    };
  }, heute);
