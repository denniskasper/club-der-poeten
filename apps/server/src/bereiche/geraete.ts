import type { Abmeldung, Geraet } from '@cdp/regeln/schnittstelle';
import { and, asc, count, eq, inArray, isNull, ne } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import {
  antworten,
  mitglieder,
  sitzungen,
  stimmen,
  termine,
  wiederherstellungen,
  zeitraeume,
} from '../db/schema.ts';
import type { Dienste } from '../dienste.ts';
import { zieheAlleZurueck } from '../zugang/einladung.ts';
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
import { alsZeile, darfAblegen, Paket } from '../zugang/wiederherstellung.ts';

const Abmelden = z.strictObject({
  wechsel: Wechsel.optional(),
  wiederherstellung: Paket.optional(),
}) satisfies z.ZodType<Abmeldung>;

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

  /**
   * Wer das Gerät findet, soll auch über Umwege nicht zurückkommen: weder mit einem Einladungslink
   * noch mit dem bisherigen Wiederherstellungscode.
   */
  router.delete('/geraete/:id', async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    const { wechsel, wiederherstellung } = Abmelden.parse(req.body ?? {});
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
        await zieheAlleZurueck(tx, von.ich.id, jetzt);
        if (wiederherstellung) {
          // Auch einen Code, der eben erst entstand: Vielleicht kam er von diesem Gerät.
          if (!(await darfAblegen(tx, von.id, wiederherstellung))) throw new Veraltet();
          const werte = alsZeile(wiederherstellung, jetzt);
          await tx
            .insert(wiederherstellungen)
            .values({ mitglied: von.ich.id, ...werte })
            .onConflictDoUpdate({ target: wiederherstellungen.mitglied, set: werte });
        }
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
    aenderungen.melde('einladungen');
    // Auch ohne neuen Code: Ein anderer Tab zeigt dann den Rat, den bisherigen zu ersetzen.
    aenderungen.melde('wiederherstellung');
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
      // Vor dem Mitglied, denn wer etwas vorschlägt, sperrt in dieser Reihenfolge.
      await bewahreAntworten(tx, ich.id);
      // Name und Einträge bleiben. Die Adresse braucht niemand mehr, und sie wird wieder frei.
      await tx
        .update(mitglieder)
        .set({ email: null, ausgeschiedenAm: jetzt })
        .where(eq(mitglieder.id, ich.id));
      await tx.delete(wiederherstellungen).where(eq(wiederherstellungen.mitglied, ich.id));
      // Mit einem eigenen Link käme die Person sonst gleich wieder herein.
      await zieheAlleZurueck(tx, ich.id, jetzt);
      await sperreSchluessel(tx, jetzt);
      return tx.delete(sitzungen).where(eq(sitzungen.mitglied, ich.id)).returning();
    });
    if (!weg)
      return void res.status(409).json({ fehler: 'Sonst kann niemand die Nachrichten lesen' });
    beendet(...weg.map(({ id }) => id));
    aenderungen.melde('mitglieder');
    aenderungen.melde('einladungen');
    aenderungen.melde('termine');
    loescheCookie(res, sicher);
    res.status(204).end();
  });

  return router;
}

/**
 * Wo schon etwas festgelegt ist, gilt die Stimme als Antwort und bleibt so stehen. Wird erst später
 * festgelegt, zählt die Stimme nicht mehr, siehe `rueckmeldungen`.
 */
async function bewahreAntworten(tx: Vorgang, mitglied: string) {
  // Bekäme ein Termin im selben Moment ein neues Datum, gälte die alte Stimme sonst als Antwort darauf.
  const abgestimmt = tx
    .select({ termin: zeitraeume.termin })
    .from(stimmen)
    .innerJoin(zeitraeume, eq(zeitraeume.id, stimmen.zeitraum))
    .where(eq(stimmen.mitglied, mitglied));
  await tx
    .select({ id: termine.id })
    .from(termine)
    .where(inArray(termine.id, abgestimmt))
    .orderBy(asc(termine.id))
    .for('share');
  const abgegeben = await tx
    .select({ termin: zeitraeume.termin, stimme: stimmen.stimme })
    .from(stimmen)
    .innerJoin(zeitraeume, eq(zeitraeume.id, stimmen.zeitraum))
    .where(and(eq(stimmen.mitglied, mitglied), eq(zeitraeume.festgelegt, true)));
  if (!abgegeben.length) return;
  await tx
    .insert(antworten)
    .values(
      abgegeben.map(({ termin, stimme }) => ({
        termin,
        mitglied,
        antwort: stimme === 'nein' ? ('nichtDabei' as const) : ('dabei' as const),
      })),
    )
    .onConflictDoNothing();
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
