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
import {
  entferneGeraet,
  istEinesWeg,
  mitSchluessel,
  uebernimm,
  useZugriff,
  type Abgemeldet,
} from './schluessel';

interface Codestand {
  /** Welcher Code für dieses Mitglied gilt. Fehlt, wenn es keinen gibt. */
  kennung?: string;
  /** Nur auf dem Gerät, das ihn erstellt hat, und nur, bis er aufbewahrt ist. */
  code?: GemerkterCode;
  /** Ein Gerät ist weg, das diesen Code vielleicht kennt. Das Mitglied soll einen neuen erstellen. */
  zuErsetzen: boolean;
}

const BEREICH = 'wiederherstellung';
const hole = () => frage<Wiederherstellung | null>('/wiederherstellung');
/** Zwei Tabs dürfen nicht gleichzeitig einen Code erstellen. */
const nacheinander = <T>(tu: () => Promise<T>) =>
  navigator.locks.request(BEREICH, tu) as Promise<T>;

const gilt = async (kennung: string) => (await hole())?.kennung === kennung;

/** Merkt sich den neuen Code schon vor dem Schicken. So gilt nie einer, den niemand gesehen hat. */
async function packe(ich: string, schluessel: Gruppenschluessel, ersetzt: string | null) {
  const code = neuerWiederherstellungscode();
  const paket = await verschliesseMitCode(code, ich, schluessel);
  codespeicher.merke(ich, { kennung: paket.kennung, code, ...(ersetzt && { ersetzt: true }) });
  return paket;
}

async function lege(ich: string, schluessel: Gruppenschluessel, ersetzt: string | null) {
  const paket = await packe(ich, schluessel, ersetzt);
  await sende('PUT', '/wiederherstellung', { ...paket, ersetzt }).catch(async (fehler) => {
    // Vielleicht ging nur die Antwort verloren. Dann gilt der neue Code trotzdem.
    if (!(await gilt(paket.kennung))) throw fehler;
  });
}

async function lade(ich: string, schluessel?: Gruppenschluessel): Promise<Codestand> {
  let stand = await hole();
  // Einen veralteten gleich ersetzen und nicht erst, wenn er nach einem Wechsel nichts mehr öffnet.
  if (schluessel && (!stand || stand.veraltet)) {
    await lege(ich, schluessel, stand?.kennung ?? null).catch((fehler) => {
      // Ein anderes Gerät war schneller. Dann zeigt jenes den Code. Oder der Schlüssel ist schon
      // wieder ein anderer, dann lädt die App auch das hier neu.
      if (!(fehler instanceof Ablehnung && fehler.status === 409)) throw fehler;
    });
    stand = await hole();
  }
  const kennung = stand?.kennung;
  const code = codespeicher.alle(ich).find((c) => c.kennung === kennung);
  const bekannter = codespeicher.bekannter(ich);
  const zuErsetzen =
    !!kennung && bekannter?.kennung === kennung && (await istEinesWeg(bekannter.geraete));
  return { kennung, code, zuErsetzen };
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

/**
 * Merkt sich vor dem Abmelden, welchen Code das andere Gerät vielleicht kennt. Gilt er danach noch,
 * rät die App, ihn zu ersetzen, auch wenn die Antwort verloren ging oder die App geschlossen wurde.
 */
async function merkeBekannten(ich: string, geraet: string) {
  // Antwortet der Server gerade nicht, zählt, was zuletzt galt.
  const stand = await hole().catch(
    () => abfragen.getQueriesData<Codestand>({ queryKey: [BEREICH] }).findLast(([, d]) => d)?.[1],
  );
  if (stand?.kennung) codespeicher.merkeBekannten(ich, stand.kennung, geraet);
}

/** Meldet ein anderes eigenes Gerät ab. Den neuen Code zeigt danach `useWiederherstellung`. */
export async function meldeGeraetAb(ich: string, id: string): Promise<Abgemeldet> {
  const packeCode = async (schluessel: Gruppenschluessel) => {
    const bisheriger = (await hole())?.kennung;
    return { paket: await packe(ich, schluessel, bisheriger ?? null), bisheriger };
  };
  try {
    return await nacheinander(async () => {
      await merkeBekannten(ich, id);
      return entferneGeraet(id, packeCode, gilt);
    });
  } finally {
    for (const bereich of ['schluessel', 'einladungen'])
      void abfragen.invalidateQueries({ queryKey: [bereich] });
    await Promise.all(
      ['geraete', BEREICH].map((bereich) => abfragen.invalidateQueries({ queryKey: [bereich] })),
    );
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
