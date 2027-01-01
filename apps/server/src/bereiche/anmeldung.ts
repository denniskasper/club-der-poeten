import type { Codeanfrage, Einladungsstand, Ich } from '@cdp/regeln/schnittstelle';
import { and, eq } from 'drizzle-orm';
import { Router, type Response } from 'express';
import { z } from 'zod';
import { codes, einladungen, mitglieder, sitzungen } from '../db/schema.ts';
import type { Dienste } from '../dienste.ts';
import { absenderVon, neueAbsendergrenze } from '../zugang/absender.ts';
import { fordereCodeAn, pruefeCode } from '../zugang/code.ts';
import { findeEinladung, istOffen, standVon } from '../zugang/einladung.ts';
import { Email, Name, oeffentlich } from '../zugang/mitglied.ts';
import {
  beginneSitzung,
  loescheCookie,
  nurMitglieder,
  setzeCookie,
  sitzung,
  sitzungVon,
  verlaengereCookie,
} from '../zugang/sitzung.ts';

const Token = z.string().max(200);
const Anmeldung = z.object({ email: Email });
const Beitritt = z.object({ token: Token, name: Name, email: Email });
const Bestaetigung = z.object({
  versuch: z.uuid(),
  code: z
    .string()
    .max(50)
    .transform((c) => c.replaceAll(/\D/g, '')),
});

/** Bricht das Einlösen ab, ohne dass etwas gespeichert wird. */
class Abbruch extends Error {}

/** Einladung prüfen, beitreten, an- und abmelden. Als einziger Bereich ohne Sitzung erreichbar. */
export function anmeldung(dienste: Dienste, sicher: boolean) {
  const { db, uhr, aenderungen } = dienste;
  const router = Router();
  const grenze = neueAbsendergrenze(uhr);

  const antworte = (res: Response, versuch: string | undefined) => {
    if (versuch) res.json({ versuch } satisfies Codeanfrage);
    else res.status(429).json({ fehler: 'Zu viele Codes angefordert' });
  };
  const ungueltig = (res: Response, stand: Einladungsstand) =>
    void res.status(410).json({ fehler: 'Einladung ungültig', stand });
  const verbraucht = (res: Response) => void res.status(410).json({ fehler: 'Code ungültig' });

  router.post('/anmeldung', async (req, res) => {
    const { email } = Anmeldung.parse(req.body);
    const [mitglied] = await db.select().from(mitglieder).where(eq(mitglieder.email, email));
    antworte(res, await fordereCodeAn(dienste, grenze, absenderVon(req), { email }, !!mitglied));
  });

  // Der Link steht im Inhalt und nicht in der Adresse, damit er in keinem Protokoll landet.
  router.post('/einladung', async (req, res) => {
    const { token } = z.object({ token: Token }).parse(req.body);
    res.json({ stand: standVon(await findeEinladung(db, token), uhr.jetzt()) });
  });

  router.post('/beitritt', async (req, res) => {
    const { token, name, email } = Beitritt.parse(req.body);
    const einladung = await findeEinladung(db, token);
    const stand = standVon(einladung, uhr.jetzt());
    if (!einladung || stand !== 'gueltig') return ungueltig(res, stand);
    const fuer = { email, einladung: einladung.id, name };
    antworte(res, await fordereCodeAn(dienste, grenze, absenderVon(req), fuer, true));
  });

  router.post('/sitzung', async (req, res) => {
    const { versuch, code } = Bestaetigung.parse(req.body);
    const ergebnis = await pruefeCode(dienste, versuch, code);
    if (ergebnis === 'falsch') return void res.status(400).json({ fehler: 'Code falsch' });
    if (ergebnis === 'verbraucht') return verbraucht(res);

    const { email, einladung, name } = ergebnis;
    const jetzt = uhr.jetzt();
    // War hier noch jemand angemeldet, etwa in einem zweiten Tab, ersetzt das neue Cookie seines. Ohne
    // dieses Ende bekäme das Gerät weiter seine Push-Nachrichten, und niemand könnte sie abschalten.
    const bisher = await sitzungVon(db, req);
    let beigetreten = false;
    const eingeloest = await db
      .transaction(async (tx) => {
        const geloescht = await tx.delete(codes).where(eq(codes.id, versuch)).returning();
        if (!geloescht.length) throw new Abbruch();
        if (einladung && name) {
          // Wer schon dazugehört, wird nur angemeldet. Die Einladung bleibt dann offen.
          const neu = await tx
            .insert(mitglieder)
            .values({ name, email, dabeiSeit: jetzt })
            .onConflictDoNothing()
            .returning();
          beigetreten = neu.length > 0;
          if (beigetreten) {
            const benutzt = await tx
              .update(einladungen)
              .set({ benutztAm: jetzt })
              .where(and(eq(einladungen.id, einladung), istOffen(jetzt)))
              .returning();
            if (!benutzt.length) throw new Abbruch();
          }
        }
        const [mitglied] = await tx.select().from(mitglieder).where(eq(mitglieder.email, email));
        if (!mitglied) throw new Abbruch();
        if (bisher) await tx.delete(sitzungen).where(eq(sitzungen.id, bisher.id));
        return { mitglied, geheimnis: await beginneSitzung(tx, mitglied.id, jetzt) };
      })
      .catch((fehler) => {
        if (fehler instanceof Abbruch) return undefined;
        throw fehler;
      });

    if (!eingeloest) {
      const [zeile] = einladung
        ? await db.select().from(einladungen).where(eq(einladungen.id, einladung))
        : [];
      const stand = standVon(zeile, jetzt);
      return zeile && stand !== 'gueltig' ? ungueltig(res, stand) : verbraucht(res);
    }
    if (bisher) aenderungen.trenne(bisher.id);
    if (beigetreten) {
      aenderungen.melde('mitglieder');
      aenderungen.melde('einladungen');
    }
    // Wer den Code hat, liest die E-Mails dieser Adresse. Das zählt nicht gegen den Absender.
    grenze.vergiss(absenderVon(req), versuch);
    const { mitglied, geheimnis } = eingeloest;
    setzeCookie(res, geheimnis, sicher);
    res.json({ ...oeffentlich(mitglied), email } satisfies Ich);
  });

  router.get('/ich', nurMitglieder(dienste), (req, res) => {
    verlaengereCookie(req, res, sicher);
    res.json(sitzung(res).ich satisfies Ich);
  });

  router.delete('/sitzung', nurMitglieder(dienste), async (_req, res) => {
    const { id } = sitzung(res);
    await db.delete(sitzungen).where(eq(sitzungen.id, id));
    aenderungen.trenne(id);
    loescheCookie(res, sicher);
    res.status(204).end();
  });

  return router;
}
