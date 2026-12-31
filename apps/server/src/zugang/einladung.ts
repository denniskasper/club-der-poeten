import type { Einladungsstand } from '@cdp/regeln/schnittstelle';
import { and, eq, gt, isNull } from 'drizzle-orm';
import type { Datenbank } from '../db/datenbank.ts';
import { einladungen } from '../db/schema.ts';
import { hash } from './geheimnis.ts';

export const GILT_MS = 7 * 86_400_000;

/** Einladungen, die noch jemand benutzen kann. */
export const istOffen = (jetzt: Date) =>
  and(
    isNull(einladungen.benutztAm),
    isNull(einladungen.zurueckgezogenAm),
    gt(einladungen.laeuftAb, jetzt),
  );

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
