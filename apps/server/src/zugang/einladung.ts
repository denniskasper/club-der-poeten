import type { Einladungsstand } from '@cdp/regeln/schnittstelle';
import { and, eq, gt, isNull } from 'drizzle-orm';
import type { Datenbank } from '../db/datenbank.ts';
import { einladungen } from '../db/schema.ts';
import { hash } from './geheimnis.ts';
import type { Vorgang } from './schluessel.ts';

export const GILT_MS = 7 * 86_400_000;

/** Einladungen, die noch jemand benutzen kann. */
export const istOffen = (jetzt: Date) =>
  and(
    isNull(einladungen.benutztAm),
    isNull(einladungen.zurueckgezogenAm),
    gt(einladungen.laeuftAb, jetzt),
  );

/** Zieht alle offenen Einladungen eines Mitglieds zurück. */
export const zieheAlleZurueck = (tx: Vorgang, mitglied: string, jetzt: Date) =>
  tx
    .update(einladungen)
    .set({ zurueckgezogenAm: jetzt })
    .where(and(eq(einladungen.von, mitglied), istOffen(jetzt)));

export function standVon(
  einladung: typeof einladungen.$inferSelect | undefined,
  jetzt: Date,
): Einladungsstand {
  if (!einladung) return 'unbekannt';
  if (einladung.benutztAm) return 'benutzt';
  if (einladung.zurueckgezogenAm) return 'zurueckgezogen';
  return einladung.laeuftAb > jetzt ? 'gueltig' : 'abgelaufen';
}

export async function findeEinladung(db: Datenbank, token: string) {
  const [einladung] = await db
    .select()
    .from(einladungen)
    .where(eq(einladungen.hash, hash(token)));
  return einladung;
}
