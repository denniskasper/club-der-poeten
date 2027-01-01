import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { and, eq, lte, ne } from 'drizzle-orm';
import type { Datenbank } from './db/datenbank.ts';
import { dateien as tabelle } from './db/schema.ts';
import type { Uhr } from './uhr.ts';
import { giltFuerNeues } from './zugang/schluessel.ts';

type Vorgang = Pick<Datenbank, 'update' | 'delete'>;

/** So lange darf eine Datei ohne Inhalt liegen, der auf sie zeigt. */
const FRIST_MS = 24 * 3_600_000;

/**
 * Verschlüsselte Dateien, die der Server nicht lesen kann. Das Gerät lädt erst die Datei hoch und
 * schickt dann den Inhalt, zu dem sie gehört. Wer diesen Inhalt speichert, ruft in derselben
 * Transaktion `benutze` auf, und `loesche`, wenn er ihn entfernt.
 */
export async function neueDateien(db: Datenbank, uhr: Uhr, angabe: string) {
  const ordner = resolve(angabe);
  await mkdir(ordner, { recursive: true });
  const entferne = (name: string) => rm(join(ordner, name), { force: true });

  return {
    ordner,

    /**
     * Ersetzt auch einen früheren Versuch, solange die Datei zu nichts gehört. Danach bleibt sie, wie
     * sie ist. Sonst sagt es, warum nicht: Der Schlüssel gilt nicht für Neues, oder die Kennung gehört
     * jemand anderem.
     */
    async speichere(
      id: string,
      von: string,
      version: number,
      bytes: Uint8Array,
    ): Promise<'gespeichert' | 'schluessel' | 'vergeben'> {
      const jetzt = uhr.jetzt();
      const liegen = and(
        eq(tabelle.benutzt, false),
        lte(tabelle.zeit, new Date(jetzt.getTime() - FRIST_MS)),
        ne(tabelle.id, id),
      );
      await db.transaction(async (tx) => {
        for (const alte of await tx.delete(tabelle).where(liegen).returning())
          await entferne(alte.id);
      });

      const stand = await db.transaction(async (tx) => {
        if (!(await giltFuerNeues(tx, version))) return 'schluessel';
        const { rowCount } = await tx
          .insert(tabelle)
          .values({ id, von, version, zeit: jetzt })
          .onConflictDoUpdate({
            target: tabelle.id,
            set: { version, zeit: jetzt },
            setWhere: and(eq(tabelle.von, von), eq(tabelle.benutzt, false)),
          });
        if (!rowCount) return 'vergeben';
        // Erst vollständig schreiben, dann benennen. So gibt es nie eine halbe Datei.
        const unfertig = join(ordner, `${id}.neu`);
        await writeFile(unfertig, bytes, { flush: true });
        await rename(unfertig, join(ordner, id));
        return 'gespeichert';
      });
      if (stand !== 'vergeben') return stand;
      const eigene = and(eq(tabelle.id, id), eq(tabelle.von, von));
      return (await db.$count(tabelle, eigene)) ? 'gespeichert' : 'vergeben';
    },

    /**
     * Ordnet die Datei dem Inhalt zu, den `tx` gerade speichert. `false`, wenn es sie nicht gibt, sie
     * jemand anderem gehört oder schon zu etwas anderem. Auch dann, wenn sie mit einem anderen Schlüssel
     * verschlüsselt ist als der Inhalt: Der Verweis darin nennt dann den falschen.
     */
    async benutze(tx: Vorgang, id: string, von: string, version: number) {
      const frei = and(
        eq(tabelle.id, id),
        eq(tabelle.von, von),
        eq(tabelle.version, version),
        eq(tabelle.benutzt, false),
      );
      const { rowCount } = await tx.update(tabelle).set({ benutzt: true }).where(frei);
      return !!rowCount;
    },

    /** Der letzte Schritt in `tx`, denn die Datei selbst kommt nicht zurück. */
    async loesche(tx: Vorgang, id: string) {
      await tx.delete(tabelle).where(eq(tabelle.id, id));
      await entferne(id);
    },
  };
}

export type Dateien = Awaited<ReturnType<typeof neueDateien>>;
