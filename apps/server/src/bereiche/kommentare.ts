import type { GesendeterKommentar } from '@cdp/regeln/schnittstelle';
import { asc, eq } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { kommentare as tabelle, termine } from '../db/schema.ts';
import type { Dienste } from '../dienste.ts';
import { giltFuerNeues } from '../zugang/schluessel.ts';
import { sitzung } from '../zugang/sitzung.ts';
import { Verschluesselt } from '../zugang/verschluesselt.ts';

// `strictObject`, damit nie Klartext neben dem Verschlüsselten ankommt.
const Neu = z.strictObject({ id: z.uuid(), inhalt: Verschluesselt(60_000) });

const alsKommentar = (k: typeof tabelle.$inferSelect): GesendeterKommentar => ({
  id: k.id,
  von: k.von,
  zeit: k.zeit.toISOString(),
  inhalt: { version: k.version, daten: k.daten },
});

/** Speichert und verteilt Kommentare, ohne sie lesen zu können. Die Anzahl steht am Termin. */
export function kommentare({ db, uhr, aenderungen }: Dienste) {
  const router = Router();

  router.get('/termine/:id/kommentare', async (req, res) => {
    const termin = z.uuid().parse(req.params.id);
    const alle = await db
      .select()
      .from(tabelle)
      .where(eq(tabelle.termin, termin))
      .orderBy(asc(tabelle.nummer));
    res.json(alle.map(alsKommentar));
  });

  /** Auch zu einem abgesagten Termin gibt es noch etwas zu besprechen. */
  router.post('/termine/:id/kommentare', async (req, res) => {
    const termin = z.uuid().parse(req.params.id);
    const { id, inhalt } = Neu.parse(req.body);
    const von = sitzung(res).ich.id;
    if (!(await db.$count(termine, eq(termine.id, termin))))
      return void res.status(404).json({ fehler: 'Diesen Termin gibt es nicht' });
    const stand = await db.transaction(async (tx) => {
      if (!(await giltFuerNeues(tx, inhalt.version))) return 'schluessel';
      return tx
        .insert(tabelle)
        .values({ id, termin, von, zeit: uhr.jetzt(), ...inhalt })
        .onConflictDoNothing()
        .returning();
    });
    if (stand === 'schluessel')
      return void res.status(409).json({ fehler: 'Dieser Schlüssel gilt nicht' });
    const [neu] = stand;
    if (neu) aenderungen.melde('termine');
    // Kam die Antwort beim ersten Mal nicht an, schickt das Gerät denselben Kommentar noch einmal.
    const [gespeichert] = neu ? [neu] : await db.select().from(tabelle).where(eq(tabelle.id, id));
    if (gespeichert?.von !== von || gespeichert.termin !== termin)
      return void res.status(409).json({ fehler: 'Diesen Kommentar gibt es schon' });
    res.status(201).json(alsKommentar(gespeichert));
  });

  return router;
}
