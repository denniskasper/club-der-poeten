import type { Pushempfaenger, Pushstand } from '@cdp/regeln/schnittstelle';
import { and, eq, ne } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { pushempfaenger as tabelle } from '../db/schema.ts';
import type { Dienste } from '../dienste.ts';
import { istPushdienst } from '../push/versand.ts';
import { sitzung } from '../zugang/sitzung.ts';

const Empfaenger = z.strictObject({
  endpunkt: z.string().max(2000).refine(istPushdienst),
  // 65 und 16 Bytes, wie Web Push sie vorschreibt.
  p256dh: z.string().regex(/^[\w-]{87}$/),
  auth: z.string().regex(/^[\w-]{22}$/),
}) satisfies z.ZodType<Pushempfaenger>;

/** Ob dieses Gerät Push-Nachrichten bekommt. Für andere Geräte lässt sich nichts ändern. */
export function push({ db, push }: Dienste) {
  const router = Router();

  router.get('/push', async (_req, res) => {
    const [zeile] = await db
      .select({ endpunkt: tabelle.endpunkt })
      .from(tabelle)
      .where(eq(tabelle.sitzung, sitzung(res).id));
    res.json({
      schluessel: push.schluessel,
      endpunkt: zeile?.endpunkt ?? null,
    } satisfies Pushstand);
  });

  router.put('/push', async (req, res) => {
    const neu = Empfaenger.parse(req.body);
    const { id } = sitzung(res);
    await db.transaction(async (tx) => {
      // Vorher war auf diesem Gerät vielleicht jemand anders angemeldet.
      await tx
        .delete(tabelle)
        .where(and(eq(tabelle.endpunkt, neu.endpunkt), ne(tabelle.sitzung, id)));
      await tx
        .insert(tabelle)
        .values({ sitzung: id, ...neu })
        .onConflictDoUpdate({ target: tabelle.sitzung, set: neu });
    });
    res.status(204).end();
  });

  router.delete('/push', async (_req, res) => {
    await db.delete(tabelle).where(eq(tabelle.sitzung, sitzung(res).id));
    res.status(204).end();
  });

  return router;
}
