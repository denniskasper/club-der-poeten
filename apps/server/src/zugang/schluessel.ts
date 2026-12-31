import type { Empfaenger, Schluesselwechsel } from '@cdp/regeln/schnittstelle';
import { desc, eq, isNotNull, sql } from 'drizzle-orm';
import type { Datenbank } from '../db/datenbank.ts';
import { schluessel, sitzungen, wiederherstellungen } from '../db/schema.ts';

export type Vorgang = Parameters<Parameters<Datenbank['transaction']>[0]>[0];

const SPERRE = 7_201_001;

/**
 * Wer Schlüssel, Geräte oder Mitglieder entfernt oder ändert, wartet hier auf die anderen. Sonst
 * bekäme ein Gerät den neuen Schlüssel, das im selben Moment abgemeldet wird. Vor allem anderen im
 * Vorgang aufrufen, damit danach alles Gelesene stimmt.
 */
export const nacheinander = (tx: Vorgang) =>
  tx.execute(sql`SELECT pg_advisory_xact_lock(${SPERRE}::bigint)`);

export async function aktuellerSchluessel(db: Pick<Datenbank, 'select'>) {
  const [zeile] = await db.select().from(schluessel).orderBy(desc(schluessel.version)).limit(1);
  return zeile;
}

/**
 * Ob mit diesem Schlüssel noch Neues entstehen darf. Jeder Bereich, der Verschlüsseltes speichert,
 * fragt das im selben Vorgang. Bis der abgeschlossen ist, wird kein Gerät abgemeldet.
 */
export async function giltFuerNeues(tx: Vorgang, version: number): Promise<boolean> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock_shared(${SPERRE}::bigint)`);
  const aktueller = await aktuellerSchluessel(tx);
  return aktueller?.version === version && !aktueller.gesperrtAm;
}

/** Alles Weitere braucht einen neuen Schlüssel. Vorher `nacheinander` aufrufen. */
export async function sperreSchluessel(tx: Vorgang, jetzt: Date) {
  const aktueller = await aktuellerSchluessel(tx);
  if (aktueller && !aktueller.gesperrtAm)
    await tx
      .update(schluessel)
      .set({ gesperrtAm: jetzt })
      .where(eq(schluessel.version, aktueller.version));
}

/** Wer den nächsten Schlüssel bekommt: alle Geräte mit Zugang und alle Wiederherstellungscodes. */
export async function empfaenger(db: Pick<Datenbank, 'select'>): Promise<Empfaenger[]> {
  const geraete = await db
    .select({ id: sitzungen.id, daten: sitzungen.ausweis, version: sitzungen.ausweisVersion })
    .from(sitzungen)
    .where(isNotNull(sitzungen.ausweis));
  const codes = await db
    .select({
      id: wiederherstellungen.kennung,
      daten: wiederherstellungen.ausweis,
      version: wiederherstellungen.ausweisVersion,
    })
    .from(wiederherstellungen)
    .where(isNotNull(wiederherstellungen.ausweis));
  return [...geraete, ...codes].map(({ id, daten, version }) => ({
    id,
    ausweis: { version: version!, daten: daten! },
  }));
}

/**
 * Löst einen gesperrten Schlüssel ab. `false`, wenn jemand schneller war oder die Umschläge nicht
 * genau zu den Empfängern passen. Vorher `nacheinander` aufrufen.
 */
export async function wechsle(
  tx: Vorgang,
  { version, kennung, vorheriger, umschlaege }: Schluesselwechsel,
  von: string,
  jetzt: Date,
): Promise<boolean> {
  const alter = await aktuellerSchluessel(tx);
  if (!alter?.gesperrtAm || version !== alter.version + 1) return false;
  const alle = await empfaenger(tx);
  if (alle.length !== Object.keys(umschlaege).length) return false;
  if (!alle.every(({ id }) => id in umschlaege)) return false;
  await tx.insert(schluessel).values({ version, kennung, von, seit: jetzt, vorheriger });
  for (const [id, umschlag] of Object.entries(umschlaege)) {
    const werte = umschlag
      ? { umschlag, umschlagVersion: version }
      : // Der Ausweis stimmt nicht. Hat der Empfänger doch Zugang, stellt er einen neuen aus.
        { ausweis: null, ausweisVersion: null, umschlag: null, umschlagVersion: null };
    await tx.update(sitzungen).set(werte).where(eq(sitzungen.id, id));
    await tx.update(wiederherstellungen).set(werte).where(eq(wiederherstellungen.kennung, id));
  }
  return true;
}
