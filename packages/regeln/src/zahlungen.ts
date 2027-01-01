import type { Zahlung } from './typen.ts';

type Stand = NonNullable<Zahlung['status']> | 'bestaetigt';

/**
 * Was mit einer eingetragenen Zahlung in welchem Stand geht, und für wen: `von` zahlt, `an` bekommt.
 * `widersprueche` sagt, wie oft der Empfänger dafür schon widersprochen haben muss.
 */
const AKTIONEN = {
  bestaetigen: { wer: 'an', bei: ['offen', 'ungeklaert', 'teilbetrag'] },
  nochNichtDa: { wer: 'an', bei: ['offen'] },
  nichtsBekommen: { wer: 'an', bei: ['offen'] },
  teilbetrag: { wer: 'an', bei: ['offen'] },
  zustimmen: { wer: 'von', bei: ['teilbetrag'] },
  nochEinmalFragen: { wer: 'von', bei: ['ungeklaert', 'teilbetrag'] },
  zurueckziehen: { wer: 'von', bei: ['offen', 'ungeklaert', 'teilbetrag'] },
  rueckgaengig: { wer: 'an', bei: ['bestaetigt'] },
  inDenChat: { wer: 'beide', bei: ['ungeklaert', 'teilbetrag'], widersprueche: 2 },
} satisfies Record<string, { wer: 'von' | 'an' | 'beide'; bei: Stand[]; widersprueche?: number }>;

export type Zahlungsaktion = keyof typeof AKTIONEN;

/** Was das verbliebene Mitglied allein entscheidet, wenn die andere Person die Gruppe verlassen hat. */
const ALLEIN: Zahlungsaktion[] = ['bestaetigen', 'zurueckziehen', 'rueckgaengig'];
/**
 * Darauf müsste die andere Person antworten. Auch um Hilfe bittet niemand mehr, denn das verbliebene
 * Mitglied entscheidet ja selbst. Was schon im Chat steht, bleibt dort.
 */
const NUR_ZU_ZWEIT: Zahlungsaktion[] = [
  'nochNichtDa',
  'nichtsBekommen',
  'teilbetrag',
  'nochEinmalFragen',
  'inDenChat',
];

/**
 * Ob die Aktion diesem Mitglied überhaupt zusteht, egal in welchem Stand. `allein`, wenn die andere
 * Person die Gruppe verlassen hat.
 */
export function stehtZu(
  z: Pick<Zahlung, 'von' | 'an'>,
  ich: string,
  aktion: Zahlungsaktion,
  allein = false,
): boolean {
  if (allein && NUR_ZU_ZWEIT.includes(aktion)) return false;
  const { wer } = AKTIONEN[aktion];
  if (wer === 'beide' || (allein && ALLEIN.includes(aktion))) return z.von === ich || z.an === ich;
  return z[wer] === ich;
}

/** Ob die Aktion im jetzigen Stand der Zahlung vorgesehen ist. */
export const gehtJetzt = (
  { status, ablehnungen = 0 }: Pick<Zahlung, 'status' | 'ablehnungen'>,
  aktion: Zahlungsaktion,
): boolean => {
  const { bei, widersprueche = 0 }: { bei: Stand[]; widersprueche?: number } = AKTIONEN[aktion];
  return bei.includes(status ?? 'bestaetigt') && ablehnungen >= widersprueche;
};

/** So lange lässt die App den Empfänger nach „Noch nicht da“ in Ruhe. */
export const NACHFRAGE_MS = 2 * 86_400_000;
