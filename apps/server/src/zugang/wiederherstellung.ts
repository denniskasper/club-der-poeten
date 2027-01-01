import type { Codepaket } from '@cdp/regeln/schnittstelle';
import { z } from 'zod';
import { darfAusweisen, type Vorgang } from './schluessel.ts';
import { Verschluesselt } from './verschluesselt.ts';

// `strictObject`, damit nie der Code neben dem Verschlüsselten ankommt.
export const Paket = z.strictObject({
  kennung: z.uuid(),
  inhalt: Verschluesselt(1000),
  ausweis: Verschluesselt(500),
}) satisfies z.ZodType<Codepaket>;

/**
 * Ob dieses Gerät den Code ablegen darf und er den aktuellen Schlüssel enthält. Sonst enthielte er von
 * Anfang an nur einen alten. Vorher `nacheinander` aufrufen.
 */
export const darfAblegen = async (tx: Vorgang, geraet: string, { inhalt, ausweis }: Codepaket) =>
  inhalt.version === ausweis.version && (await darfAusweisen(tx, geraet, ausweis.version));

/** Die Zeile dazu. Einen Umschlag bekommt der neue Code erst beim nächsten Wechsel. */
export const alsZeile = ({ kennung, inhalt, ausweis }: Codepaket, seit: Date) => ({
  kennung,
  ...inhalt,
  seit,
  ausweis: ausweis.daten,
  ausweisVersion: ausweis.version,
  umschlag: null,
  umschlagVersion: null,
});
