import type { Schluesselstand } from '@cdp/regeln/schnittstelle';
import {
  ausZugangscode,
  neuerSchluessel,
  type Gruppenschluessel,
} from '@cdp/regeln/verschluesselung';
import { useQuery } from '@tanstack/react-query';
import { useIch } from '@/app/ich';
import { MITGLIEDER } from '@/domain/mitglieder';
import { schluesselspeicher } from '@/geraet/schluesselspeicher';
import { abfragen, Ablehnung, frage, sende } from './anfrage';

interface Zugriff {
  /** Der Schlüssel, der gerade gilt. Fehlt er, muss dieses Gerät erst den QR-Code scannen. */
  schluessel?: Gruppenschluessel;
  stand: Schluesselstand | null;
}

const holeStand = () => frage<Schluesselstand | null>('/schluessel');

/** Lässt auf dem Gerät des ersten Mitglieds den Schlüssel entstehen, wenn es noch keinen gibt. */
async function lade(istErstes: boolean): Promise<Zugriff> {
  let stand = await holeStand();
  let vorhandene = await schluesselspeicher.alle();
  if (!stand && istErstes) {
    // Erst aufbewahren, dann melden: So gibt es nie einen gültigen Schlüssel, den niemand hat.
    // Liegt hier schon einer, ging beim letzten Mal nur das Melden schief.
    const eigener = vorhandene.find((s) => s.version === 1) ?? neuerSchluessel(1);
    await schluesselspeicher.bewahre(eigener);
    const { version, kennung } = eigener;
    await sende('POST', '/schluessel', { version, kennung }).catch((fehler) => {
      // Ein anderes Gerät war schneller. Dann gilt dessen Schlüssel.
      if (!(fehler instanceof Ablehnung && fehler.status === 409)) throw fehler;
    });
    stand = await holeStand();
    vorhandene = [eigener];
  }
  return { stand, schluessel: vorhandene.find((s) => s.kennung === stand?.kennung) };
}

/** Ob dieses Gerät verschlüsselte Inhalte lesen kann, und womit. */
export function useZugriff() {
  const ich = useIch();
  return useQuery({
    queryKey: ['schluessel'],
    // Zwei Tabs dürfen nicht gleichzeitig einen Schlüssel erzeugen.
    queryFn: async () =>
      await navigator.locks.request('schluessel', () => lade(MITGLIEDER[0]?.id === ich)),
  });
}

export function aktuellerSchluessel(): Gruppenschluessel {
  const schluessel = abfragen.getQueryData<Zugriff>(['schluessel'])?.schluessel;
  if (!schluessel) throw new Error('Dieses Gerät hat keinen Schlüssel');
  return schluessel;
}

/** Übernimmt den Inhalt eines QR-Codes. `false`, wenn er nicht zu dieser Gruppe gehört. */
export async function uebernimmCode(code: string): Promise<boolean> {
  const schluessel = ausZugangscode(code);
  return !!schluessel && (await uebernimm(schluessel));
}

/** Bewahrt den Schlüssel auf, wenn er gerade gilt, und macht damit alle Nachrichten lesbar. */
export async function uebernimm(schluessel: Gruppenschluessel): Promise<boolean> {
  const stand = abfragen.getQueryData<Zugriff>(['schluessel'])?.stand;
  if (!stand) return false;
  if (schluessel.kennung !== stand.kennung || schluessel.version !== stand.version) return false;
  await schluesselspeicher.bewahre(schluessel);
  // Was gerade lädt, hat den Speicher vielleicht noch ohne ihn gelesen.
  await abfragen.cancelQueries({ queryKey: ['schluessel'] });
  abfragen.setQueryData<Zugriff>(['schluessel'], { stand, schluessel });
  for (const bereich of ['chat', 'geld']) void abfragen.invalidateQueries({ queryKey: [bereich] });
  return true;
}
