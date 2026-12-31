import type { Geraet } from '@cdp/regeln/schnittstelle';
import { and, count, eq, isNull, ne } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { einladungen, mitglieder, sitzungen, wiederherstellungen } from '../db/schema.ts';
import type { Dienste } from '../dienste.ts';
import { UNBEKANNT } from '../zugang/geraetename.ts';
import {
  aktuellerSchluessel,
  nacheinander,
  sperreSchluessel,
  wechsle,
  type Vorgang,
} from '../zugang/schluessel.ts';
import { loescheCookie, sitzung } from '../zugang/sitzung.ts';
import { Wechsel } from '../zugang/verschluesselt.ts';

const Abmelden = z.strictObject({ wechsel: Wechsel.optional() });

/** Bricht den Vorgang ab, ohne dass etwas gespeichert wird. */
class Veraltet extends Error {}

/** Geräte abmelden und die Gruppe verlassen. Danach braucht alles Weitere einen neuen Schlüssel. */
export function geraete({ db, uhr, aenderungen }: Dienste, sicher: boolean) {
  const router = Router();

  const beendet = (...ids: string[]) => {
    ids.forEach((id) => aenderungen.trenne(id));
    aenderungen.melde('geraete');
    aenderungen.melde('schluessel');
  };

  router.get('/geraete', async (_req, res) => {
    const { id, ich } = sitzung(res);
    const alle = await db.select().from(sitzungen).where(eq(sitzungen.mitglied, ich.id));
    const liste = alle.map((s): Geraet => ({
      id: s.id,
      name: s.name ?? UNBEKANNT,
      zuletzt: (s.zuletzt ?? s.seit).toISOString(),
      dieses: s.id === id,
    }));
    // Das eigene zuerst, dann das zuletzt benutzte.
    liste.sort((a, b) => +b.dieses - +a.dieses || b.zuletzt.localeCompare(a.zuletzt));
    res.json(liste);
  });

  /** Kommt der neue Schlüssel gleich mit, gibt es keinen Moment dazwischen. */
  router.delete('/geraete/:id', async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    const { wechsel } = Abmelden.parse(req.body ?? {});
    const von = sitzung(res);
    const jetzt = uhr.jetzt();
    try {
      const gefunden = await db.transaction(async (tx) => {
        await nacheinander(tx);
        const weg = await tx
          .delete(sitzungen)
          .where(and(eq(sitzungen.id, id), eq(sitzungen.mitglied, von.ich.id)))
          .returning();
        if (!weg.length) return false;
        await sperreSchluessel(tx, jetzt, true);
        if (wechsel && !(await wechsle(tx, wechsel, von, jetzt))) throw new Veraltet();
        return true;
      });
      if (!gefunden) return void res.status(404).json({ fehler: 'Dieses Gerät gibt es nicht' });
    } catch (fehler) {
      if (!(fehler instanceof Veraltet)) throw fehler;
      return void res.status(409).json({ fehler: 'Inzwischen hat sich etwas geändert' });
    }
    beendet(id);
    res.status(204).end();
  });

  router.delete('/sitzung', async (_req, res) => {
    const { id } = sitzung(res);
    await db.transaction(async (tx) => {
      await nacheinander(tx);
      await tx.delete(sitzungen).where(eq(sitzungen.id, id));
      await sperreSchluessel(tx, uhr.jetzt());
    });
    beendet(id);
    loescheCookie(res, sicher);
    res.status(204).end();
  });

  router.delete('/ich', async (_req, res) => {
    const { ich } = sitzung(res);
    const jetzt = uhr.jetzt();
    const weg = await db.transaction(async (tx) => {
      await nacheinander(tx);
      if (!(await bleibtJemand(tx, ich.id))) return;
      // Name und Einträge bleiben. Die Adresse braucht niemand mehr, und sie wird wieder frei.
      await tx
        .update(mitglieder)
        .set({ email: null, ausgeschiedenAm: jetzt })
        .where(eq(mitglieder.id, ich.id));
      await tx.delete(wiederherstellungen).where(eq(wiederherstellungen.mitglied, ich.id));
      // Mit einem eigenen Link käme die Person sonst gleich wieder herein.
      await tx
        .update(einladungen)
        .set({ zurueckgezogenAm: jetzt })
        .where(
          and(
            eq(einladungen.von, ich.id),
            isNull(einladungen.benutztAm),
            isNull(einladungen.zurueckgezogenAm),
          ),
        );
      await sperreSchluessel(tx, jetzt);
      return tx.delete(sitzungen).where(eq(sitzungen.mitglied, ich.id)).returning();
    });
    if (!weg)
      return void res.status(409).json({ fehler: 'Sonst kann niemand die Nachrichten lesen' });
    beendet(...weg.map(({ id }) => id));
    aenderungen.melde('mitglieder');
    aenderungen.melde('einladungen');
    loescheCookie(res, sicher);
    res.status(204).end();
  });

  return router;
}

/** Ob nach dem Austritt noch jemand den Schlüssel hat. Ohne ihn wäre alles für immer unlesbar. */
async function bleibtJemand(tx: Vorgang, ohne: string): Promise<boolean> {
  const andere = and(ne(mitglieder.id, ohne), isNull(mitglieder.ausgeschiedenAm));
  if (!(await aktuellerSchluessel(tx))) return (await tx.$count(mitglieder, andere)) > 0;
  const [mitGeraet] = await tx
    .select({ anzahl: count(sitzungen.ausweis) })
    .from(sitzungen)
    .where(ne(sitzungen.mitglied, ohne));
  const [mitCode] = await tx
    .select({ anzahl: count(wiederherstellungen.ausweis) })
    .from(wiederherstellungen)
    .where(ne(wiederherstellungen.mitglied, ohne));
  return mitGeraet!.anzahl + mitCode!.anzahl > 0;
}
