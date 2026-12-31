import { useSyncExternalStore } from 'react';

/** Dieselbe Grenze wie `lg:` in den Klassen. */
const breit = matchMedia('(min-width: 64rem)');

/** Am Computer ist Platz für die Seitenleiste und die Termine neben dem Chat. */
export const useBreit = () =>
  useSyncExternalStore(
    (melde) => {
      breit.addEventListener('change', melde);
      return () => breit.removeEventListener('change', melde);
    },
    () => breit.matches,
  );
