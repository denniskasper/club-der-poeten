import type { Wiederherstellung } from '@cdp/regeln/schnittstelle';
import type { Gruppenschluessel } from '@cdp/regeln/verschluesselung';
import {
  neuerWiederherstellungscode,
  oeffneMitCode,
  verschliesseMitCode,
} from '@cdp/regeln/wiederherstellung';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useIch } from '@/app/ich';
import { codespeicher, type GemerkterCode } from '@/geraet/codespeicher';
import { abfragen, Ablehnung, frage, sende } from './anfrage';
import { mitSchluessel, uebernimm, useZugriff } from './schluessel';

interface Codestand {
  /** Ob es für dieses Mitglied einen Code gibt. */
  vorhanden: boolean;
  /** Nur auf dem Gerät, das ihn erstellt hat, und nur, bis er aufbewahrt ist. */
  code?: GemerkterCode;
}

const BEREICH = 'wiederherstellung';
const hole = () => frage<Wiederherstellung | null>('/wiederherstellung');
/** Zwei Tabs dürfen nicht gleichzeitig einen Code erstellen. */
const nacheinander = <T>(tu: () => Promise<T>) =>
  navigator.locks.request(BEREICH, tu) as Promise<T>;

async function lege(ich: string, schluessel: Gruppenschluessel, ersetzt: string | null) {
  const code = neuerWiederherstellungscode();
  const paket = await verschliesseMitCode(code, ich, schluessel);
  // Erst merken, dann schicken: So gilt nie ein Code, den niemand gesehen hat.
  codespeicher.merke(ich, { kennung: paket.kennung, code });
  await sende('PUT', '/wiederherstellung', { ...paket, ersetzt }).catch(async (fehler) => {
    // Vielleicht ging nur die Antwort verloren. Dann gilt der neue Code trotzdem.
    if ((await hole())?.kennung !== paket.kennung) throw fehler;
  });
}

async function lade(ich: string, schluessel?: Gruppenschluessel): Promise<Codestand> {
  let stand = await hole();
  // Codes aus der Zeit, als es noch keine neuen Schlüssel gab, enthalten nur den alten.
  const veraltet = stand && !stand.umschlag && stand.inhalt.version !== schluessel?.version;
  if (schluessel && (!stand || veraltet)) {
    await lege(ich, schluessel, stand?.kennung ?? null).catch((fehler) => {
      // Ein anderes Gerät war schneller. Dann zeigt jenes den Code. Oder der Schlüssel ist schon
      // wieder ein anderer, dann lädt die App auch das hier neu.
      if (!(fehler instanceof Ablehnung && fehler.status === 409)) throw fehler;
    });
    stand = await hole();
  }
  const code = codespeicher.alle(ich).find((c) => c.kennung === stand?.kennung);
  return { vorhanden: !!stand, code };
}

/** Lässt den ersten Code entstehen, sobald dieses Gerät Zugang hat und es noch keinen gibt. */
export function useWiederherstellung() {
  const ich = useIch();
  const { data: zugriff } = useZugriff();
  const schluessel = zugriff?.schluessel;
  return useQuery({
    queryKey: [BEREICH, schluessel?.version],
    queryFn: () => nacheinander(() => lade(ich, schluessel)),
    enabled: !!zugriff,
    placeholderData: keepPreviousData,
  });
}

/** Danach gilt der alte Code nicht mehr. */
export async function erstelleNeuenCode(ich: string) {
  try {
    await nacheinander(() =>
      mitSchluessel(async (s) => lege(ich, s, (await hole())?.kennung ?? null)),
    );
  } finally {
    // Auch nach einem Fehler: Vielleicht ging nur die Antwort verloren.
    await abfragen.invalidateQueries({ queryKey: [BEREICH] });
  }
}

/** Ab jetzt kennt den Code nur noch das Mitglied. */
export function habeAufbewahrt(ich: string, kennung: string) {
  codespeicher.vergiss(ich, kennung);
  abfragen.setQueriesData<Codestand>({ queryKey: [BEREICH] }, (alt) =>
    alt?.code?.kennung === kennung ? { ...alt, code: undefined } : alt,
  );
}

/** Schaltet dieses Gerät mit einem Code frei, der keinen Tippfehler enthält. */
export async function stelleWiederHer(
  ich: string,
  code: string,
): Promise<'offen' | 'ohneCode' | 'falsch'> {
  const stand = await hole();
  if (!stand) return 'ohneCode';
  const schluessel = await oeffneMitCode(code, ich, stand).catch(() => undefined);
  return schluessel && (await uebernimm(schluessel)) ? 'offen' : 'falsch';
}
