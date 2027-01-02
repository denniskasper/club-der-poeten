import type { Empfaenger, Schluesselwechsel } from '@cdp/regeln/schnittstelle';
import type { MitgliedId } from '@cdp/regeln/typen';
import { and, asc, desc, eq, isNotNull, isNull, lt, notInArray, sql } from 'drizzle-orm';
import type { Datenbank } from '../db/datenbank.ts';
import { mitglieder, schluessel, sitzungen, wiederherstellungen } from '../db/schema.ts';
import type { Sitzung } from './sitzung.ts';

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

/** Ob das Gerät noch angemeldet ist. Bis der Vorgang abgeschlossen ist, bleibt es dabei. */
export async function nochAngemeldet(tx: Vorgang, id: string): Promise<boolean> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock_shared(${SPERRE}::bigint)`);
  return (await tx.$count(sitzungen, eq(sitzungen.id, id))) > 0;
}

/**
 * Alles Weitere braucht einen neuen Schlüssel. `entfernt`, wenn ein Gerät nicht sich selbst abgemeldet
 * hat, sondern von einem anderen aus abgemeldet wurde. Vorher `nacheinander` aufrufen.
 */
export async function sperreSchluessel(tx: Vorgang, jetzt: Date, entfernt = false) {
  const aktueller = await aktuellerSchluessel(tx);
  if (!aktueller) return;
  await tx
    .update(schluessel)
    .set({
      gesperrtAm: aktueller.gesperrtAm ?? jetzt,
      entferntAm: aktueller.entferntAm ?? (entfernt ? jetzt : null),
    })
    .where(eq(schluessel.version, aktueller.version));
}

/**
 * Ob dieses Gerät mit dem Schlüssel einen Ausweis ausstellen darf. Ein älterer Schlüssel genügt nie.
 * Wurde ein Gerät entfernt und der Schlüssel noch nicht gewechselt, könnte es sich über die E-Mails
 * des Mitglieds neu anmelden und bekäme so den nächsten. Bis zum Wechsel zählen deshalb nur Geräte,
 * die schon vorher angemeldet waren, außer es gibt keines mehr. Vorher `nacheinander` aufrufen.
 */
export async function darfAusweisen(tx: Vorgang, id: string, version: number): Promise<boolean> {
  const aktueller = await aktuellerSchluessel(tx);
  if (aktueller?.version !== version) return false;
  const [geraet] = await tx.select().from(sitzungen).where(eq(sitzungen.id, id));
  if (!geraet) return false;
  const { entferntAm } = aktueller;
  if (!entferntAm || geraet.seit < entferntAm) return true;
  return !(await tx.$count(sitzungen, lt(sitzungen.seit, entferntAm)));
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

/** Mitglieder ohne einen einzigen Empfänger. An ihnen geht der nächste Schlüssel vorbei. */
export async function ohneAusweis(db: Pick<Datenbank, 'select'>): Promise<MitgliedId[]> {
  const mitGeraet = db
    .select({ mitglied: sitzungen.mitglied })
    .from(sitzungen)
    .where(isNotNull(sitzungen.ausweis));
  const mitCode = db
    .select({ mitglied: wiederherstellungen.mitglied })
    .from(wiederherstellungen)
    .where(isNotNull(wiederherstellungen.ausweis));
  const ohne = await db
    .select({ id: mitglieder.id })
    .from(mitglieder)
    .where(
      and(
        isNull(mitglieder.ausgeschiedenAm),
        notInArray(mitglieder.id, mitGeraet),
        notInArray(mitglieder.id, mitCode),
      ),
    )
    .orderBy(asc(mitglieder.dabeiSeit), asc(mitglieder.id));
  return ohne.map(({ id }) => id);
}

/**
 * Löst einen gesperrten Schlüssel ab. `false`, wenn jemand schneller war, die Umschläge nicht genau
 * zu den Empfängern passen oder das Gerät `von` selbst keinen bekommt. Vorher `nacheinander` aufrufen.
 */
export async function wechsle(
  tx: Vorgang,
  { version, kennung, vorheriger, umschlaege }: Schluesselwechsel,
  von: Sitzung,
  jetzt: Date,
): Promise<boolean> {
  const alter = await aktuellerSchluessel(tx);
  if (!alter?.gesperrtAm || version !== alter.version + 1) return false;
  const alle = await empfaenger(tx);
  if (alle.length !== Object.keys(umschlaege).length) return false;
  if (!alle.every(({ id }) => id in umschlaege) || !umschlaege[von.id]) return false;
  await tx
    .insert(schluessel)
    .values({ version, kennung, von: von.ich.id, seit: jetzt, vorheriger });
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
