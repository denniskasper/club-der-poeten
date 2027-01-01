import { zeitIso } from '@cdp/regeln/datum';
import {
  alsZahlungsweg,
  stelleDerZahlung,
  stelleDesNachweises,
  type GesendeteZahlung,
  type Nachweisinhalt,
  type NeueAktion,
  type NeueZahlung,
  type Zahlungsweg,
} from '@cdp/regeln/schnittstelle';
import type { MitgliedId, Zahlung } from '@cdp/regeln/typen';
import { verschluessle, type Gruppenschluessel } from '@cdp/regeln/verschluesselung';
import { useQuery } from '@tanstack/react-query';
import { lies, vergiss } from '@/chat/nachrichten';
import type { Bilddatei } from '@/foto';
import { abfragen, frage, sende } from '@/server/anfrage';
import { ladeHoch, packeBild } from '@/server/dateien';
import { mitSchluessel, schluesselFuer } from '@/server/schluessel';

const ZAHLUNGEN = ['geld', 'zahlungen'];

/** Kann dieses Gerät den Freitext nicht lesen, steht dort nur „auf anderem Weg“. */
async function alsZahlung(
  schluessel: Gruppenschluessel[],
  { inhalt, zeit, wiederAb, nachweis, ...z }: GesendeteZahlung,
): Promise<Zahlung> {
  const stelle = stelleDerZahlung(z.id, z.eingetragenVon);
  const weg = inhalt && (await lies<Zahlungsweg>(schluessel, stelle, inhalt));
  const bild =
    nachweis &&
    (await lies<Nachweisinhalt>(schluessel, stelleDesNachweises(z.id, z.von), nachweis));
  return {
    ...z,
    nachweis: bild?.nachweis,
    nachweisUnlesbar: !!nachweis && !bild,
    artText: weg?.text,
    zeit: zeitIso(new Date(zeit)),
    wiederAb: wiederAb && zeitIso(new Date(wiederAb)),
  };
}

async function lade(): Promise<Zahlung[]> {
  const alle = await frage<GesendeteZahlung[]>('/zahlungen');
  const schluessel = await schluesselFuer(alle.flatMap((z) => [z.inhalt, z.nachweis]));
  for (const { id } of abfragen.getQueryData<Zahlung[]>(ZAHLUNGEN) ?? [])
    if (!alle.some((z) => z.id === id)) vergiss(`zahlung/${id}/`);
  return Promise.all(alle.map((z) => alsZahlung(schluessel, z)));
}

/** Alle Zahlungen der Gruppe, die älteste zuerst. */
export const useZahlungen = () => useQuery({ queryKey: ZAHLUNGEN, queryFn: lade });

/** Hat der Server abgelehnt, gilt inzwischen etwas anderes. Auch das steht danach da. */
async function undLade(tu: () => Promise<void>) {
  try {
    await tu();
  } catch (fehler) {
    void abfragen.invalidateQueries({ queryKey: ['geld'] });
    throw fehler;
  }
  await abfragen.invalidateQueries({ queryKey: ['geld'] });
}

/** Trägt eine Schuld als beglichen ein. Der Freitext zu „anders“ geht nur verschlüsselt hinaus. */
export async function begleiche(
  ich: MitgliedId,
  { artText, ...zahlung }: Omit<NeueZahlung, 'inhalt'> & Pick<Zahlung, 'artText'>,
) {
  if (!artText) return undLade(() => sende('POST', '/zahlungen', zahlung));
  const stelle = stelleDerZahlung(zahlung.id, ich);
  const weg = alsZahlungsweg(artText);
  await undLade(() =>
    mitSchluessel(async (schluessel) => {
      const inhalt = await verschluessle(schluessel, stelle, weg);
      await sende('POST', '/zahlungen', { ...zahlung, inhalt });
    }),
  );
}

const sendeAktion = (id: string, aktion: NeueAktion) =>
  sende('POST', `/zahlungen/${id}/aktion`, aktion);

/** Was eins der beiden Mitglieder zu einer Zahlung sagt. Ob es gilt, entscheidet der Server. */
export const handle = (id: string, aktion: NeueAktion) => undLade(() => sendeAktion(id, aktion));

/**
 * Der Zahler fragt noch einmal. Ohne Angabe bleibt ein früherer Nachweis dabei, `null` entfernt ihn.
 * Ein neuer geht verschlüsselt hinaus, Bild und Inhalt immer mit demselben Schlüssel.
 */
export async function frageNochEinmal({ id, von }: Zahlung, nachweis?: Bilddatei | null) {
  if (!nachweis) return handle(id, { aktion: 'nochEinmalFragen', nachweis });
  const datei = crypto.randomUUID();
  await undLade(() =>
    mitSchluessel(async (schluessel) => {
      const { paket, foto } = await packeBild(schluessel, datei, nachweis);
      const klar: Nachweisinhalt = { nachweis: foto };
      const inhalt = await verschluessle(schluessel, stelleDesNachweises(id, von), klar);
      await ladeHoch(paket, nachweis.blob);
      await sendeAktion(id, { aktion: 'nochEinmalFragen', nachweis: { inhalt, datei } });
    }),
  );
}

/** Bittet die Gruppe um Hilfe. Ab dann sehen alle auch den Nachweis. */
export async function stelleInDenChat(id: string) {
  await handle(id, { aktion: 'inDenChat' });
  void abfragen.invalidateQueries({ queryKey: ['chat'] });
}
