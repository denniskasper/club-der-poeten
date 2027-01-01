import type { Zahlung } from './typen.ts';

type Stand = NonNullable<Zahlung['status']> | 'bestaetigt';

/** Was mit einer eingetragenen Zahlung in welchem Stand geht, und für wen: `von` zahlt, `an` bekommt. */
const AKTIONEN = {
  bestaetigen: { wer: 'an', bei: ['offen', 'ungeklaert', 'teilbetrag'] },
  nochNichtDa: { wer: 'an', bei: ['offen'] },
  nichtsBekommen: { wer: 'an', bei: ['offen'] },
  teilbetrag: { wer: 'an', bei: ['offen'] },
  zustimmen: { wer: 'von', bei: ['teilbetrag'] },
  nochEinmalFragen: { wer: 'von', bei: ['ungeklaert', 'teilbetrag'] },
  zurueckziehen: { wer: 'von', bei: ['offen', 'ungeklaert', 'teilbetrag'] },
  rueckgaengig: { wer: 'an', bei: ['bestaetigt'] },
} satisfies Record<string, { wer: 'von' | 'an'; bei: Stand[] }>;

export type Zahlungsaktion = keyof typeof AKTIONEN;

/** Ob die Aktion diesem Mitglied überhaupt zusteht, egal in welchem Stand. */
export const stehtZu = (
  z: Pick<Zahlung, 'von' | 'an'>,
  ich: string,
  aktion: Zahlungsaktion,
): boolean => z[AKTIONEN[aktion].wer] === ich;

/** Ob die Aktion im jetzigen Stand der Zahlung vorgesehen ist. */
export const gehtJetzt = ({ status }: Pick<Zahlung, 'status'>, aktion: Zahlungsaktion): boolean =>
  (AKTIONEN[aktion].bei as Stand[]).includes(status ?? 'bestaetigt');

/** So lange lässt die App den Empfänger nach „Noch nicht da“ in Ruhe. */
export const NACHFRAGE_MS = 2 * 86_400_000;
