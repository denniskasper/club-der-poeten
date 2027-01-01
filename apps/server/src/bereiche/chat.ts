import type { GesendeteNachricht } from '@cdp/regeln/schnittstelle';
import { asc, eq } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { nachrichten as tabelle } from '../db/schema.ts';
import type { Dienste } from '../dienste.ts';
import { giltFuerNeues } from '../zugang/schluessel.ts';
import { sitzung } from '../zugang/sitzung.ts';
import { Verschluesselt } from '../zugang/verschluesselt.ts';

// `strictObject`, damit nie Klartext neben dem Verschlüsselten ankommt.
const Neu = z.strictObject({ id: z.uuid(), inhalt: Verschluesselt(60_000) });

const alsNachricht = (n: typeof tabelle.$inferSelect): GesendeteNachricht => ({
  id: n.id,
  von: n.von,
  zeit: n.zeit.toISOString(),
  inhalt: n.version && n.daten ? { version: n.version, daten: n.daten } : undefined,
  terminId: n.termin ?? undefined,
});

/** Speichert und verteilt Nachrichten, ohne sie lesen zu können. */
export function chat({ db, uhr, aenderungen }: Dienste) {
  const router = Router();

  router.get('/nachrichten', async (_req, res) => {
    const alle = await db.select().from(tabelle).orderBy(asc(tabelle.nummer));
    res.json(alle.map(alsNachricht));
  });

  router.post('/nachrichten', async (req, res) => {
    const { id, inhalt } = Neu.parse(req.body);
    const von = sitzung(res).ich.id;
    const gespeicherte = await db.transaction(async (tx) => {
      if (!(await giltFuerNeues(tx, inhalt.version))) return;
      return tx
        .insert(tabelle)
        .values({ id, von, zeit: uhr.jetzt(), ...inhalt })
        .onConflictDoNothing()
        .returning();
    });
    if (!gespeicherte) return void res.status(409).json({ fehler: 'Dieser Schlüssel gilt nicht' });
    const [neu] = gespeicherte;
    if (neu) aenderungen.melde('chat');
    // Kam die Antwort beim ersten Mal nicht an, schickt das Gerät dieselbe Nachricht noch einmal.
    const [gespeichert] = neu ? [neu] : await db.select().from(tabelle).where(eq(tabelle.id, id));
    if (gespeichert?.von !== von)
      return void res.status(409).json({ fehler: 'Diese Nachricht gibt es schon' });
    res.status(201).json(alsNachricht(gespeichert));
  });

  return router;
}
