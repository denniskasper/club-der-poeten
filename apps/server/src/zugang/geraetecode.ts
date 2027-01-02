import { and, eq, gt, inArray, isNull, or } from 'drizzle-orm';
import { geraetecodes, mitglieder, sitzungen } from '../db/schema.ts';
import { geraetename } from './geraetename.ts';
import { hash, neuesGeheimnis } from './geheimnis.ts';
import { aktuellerSchluessel, giltFuerNeues, type Vorgang } from './schluessel.ts';
import type { Sitzung } from './sitzung.ts';

const GILT_MS = 60_000;

/** Codes, mit denen sich noch jemand anmelden kann. */
export const istOffen = (jetzt: Date) =>
  and(isNull(geraetecodes.angemeldet), gt(geraetecodes.laeuftAb, jetzt));

/**
 * Erstellt den Code, den `von` gleich zeigt, und macht alle bisherigen des Mitglieds ungültig. Nichts,
 * wenn mit dem Schlüssel nichts Neues mehr entstehen darf. Vorher `nacheinander` aufrufen.
 */
export async function neuerGeraetecode(tx: Vorgang, von: Sitzung, version: number, jetzt: Date) {
  if (!(await giltFuerNeues(tx, version))) return;
  const eigene = tx
    .select({ id: sitzungen.id })
    .from(sitzungen)
    .where(eq(sitzungen.mitglied, von.ich.id));
  const ersetzt = await tx
    .delete(geraetecodes)
    .where(
      and(
        inArray(geraetecodes.sitzung, eigene),
        // Ein anderes Gerät zeigt vielleicht noch an, wer sich mit seinem angemeldet hat.
        or(isNull(geraetecodes.angemeldet), eq(geraetecodes.sitzung, von.id)),
      ),
    )
    .returning();
  const geheimnis = neuesGeheimnis();
  const laeuftAb = new Date(jetzt.getTime() + GILT_MS);
  const [neu] = await tx
    .insert(geraetecodes)
    .values({ hash: hash(geheimnis), sitzung: von.id, version, laeuftAb })
    .returning();
  return { id: neu!.id, geheimnis, ersetzt: ersetzt.length > 0 };
}

/**
 * Verbraucht den Code und sagt, wen er anmeldet. Nichts, wenn er nicht mehr gilt, auch weil inzwischen
 * ein neuer Schlüssel nötig ist: Mit dem aus dem QR-Code könnte das Gerät nichts senden. Vorher
 * `nacheinander` aufrufen.
 */
export async function loeseGeraetecodeEin(
  tx: Vorgang,
  geheimnis: string,
  jetzt: Date,
  kennung?: string,
) {
  const schluessel = await aktuellerSchluessel(tx);
  if (!schluessel || schluessel.gesperrtAm) return;
  const [code] = await tx
    .update(geraetecodes)
    .set({ angemeldet: geraetename(kennung) })
    .where(
      and(
        eq(geraetecodes.hash, hash(geheimnis)),
        eq(geraetecodes.version, schluessel.version),
        istOffen(jetzt),
      ),
    )
    .returning();
  if (!code) return;
  const [zeile] = await tx
    .select({ mitglied: mitglieder })
    .from(sitzungen)
    .innerJoin(mitglieder, eq(mitglieder.id, sitzungen.mitglied))
    .where(eq(sitzungen.id, code.sitzung));
  const { version, kennung: schluesselkennung } = schluessel;
  return { mitglied: zeile!.mitglied, stand: { version, kennung: schluesselkennung } };
}
