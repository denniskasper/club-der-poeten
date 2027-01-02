import type {
  Codeanfrage,
  Einladungsstand,
  Geraeteanmeldung,
  Ich,
} from '@cdp/regeln/schnittstelle';
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { Router, type Response } from 'express';
import { z } from 'zod';
import { codes, einladungen, mitglieder, sitzungen } from '../db/schema.ts';
import type { Dienste } from '../dienste.ts';
import { absenderVon, neueAbsendergrenze } from '../zugang/absender.ts';
import { fordereCodeAn, pruefeCode } from '../zugang/code.ts';
import { findeEinladung, istOffen, standVon } from '../zugang/einladung.ts';
import { loeseGeraetecodeEin } from '../zugang/geraetecode.ts';
import { Email, Name, oeffentlich } from '../zugang/mitglied.ts';
import { nacheinander } from '../zugang/schluessel.ts';
import {
  beginneSitzung,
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

// `strictObject` lehnt auch einen versehentlich mitgeschickten Schlüssel ab.
const MitGeraetecode = z.strictObject({ geheimnis: z.string().max(200) });

/** Bricht das Einlösen ab, ohne dass etwas gespeichert wird. */
class Abbruch extends Error {}

/** Einladung prüfen, beitreten und anmelden. Als einziger Bereich ohne Sitzung erreichbar. */
export function anmeldung(dienste: Dienste, sicher: boolean) {
  const { db, uhr, aenderungen } = dienste;
  const router = Router();
  const grenze = neueAbsendergrenze(uhr);
  // Für sich gezählt: Wer hier zu oft scheitert, kann sich noch per E-Mail anmelden.
  const grenzeMitGeraetecode = neueAbsendergrenze(uhr);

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
        // Der Schlüssel gilt weiter, denn das Gerät bleibt in der Gruppe.
        if (bisher) await nacheinander(tx);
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
        const geraet = req.headers['user-agent'];
        return { mitglied, geheimnis: await beginneSitzung(tx, mitglied.id, jetzt, geraet) };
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
    aenderungen.melde('geraete');
    // Wer den Code hat, liest die E-Mails dieser Adresse. Das zählt nicht gegen den Absender.
    grenze.vergiss(absenderVon(req), versuch);
    const { mitglied, geheimnis } = eingeloest;
    setzeCookie(res, geheimnis, sicher);
    res.json({ ...oeffentlich(mitglied), email } satisfies Ich);
  });

  router.post('/sitzung/geraetecode', async (req, res) => {
    const { geheimnis } = MitGeraetecode.parse(req.body);
    const absender = absenderVon(req);
    const versuch = randomUUID();
    // Eine Adresse gibt es hier nicht, also zählt nur, wie oft der Absender es versucht.
    if (grenzeMitGeraetecode.zaehle(absender, versuch, versuch) === 'absender voll')
      return void res.status(429).json({ fehler: 'Zu viele Versuche' });
    const bisher = await sitzungVon(db, req);
    const eingeloest = await db.transaction(async (tx) => {
      // Davor oder danach wird vielleicht das zeigende Gerät abgemeldet, aber nicht währenddessen.
      await nacheinander(tx);
      const jetzt = uhr.jetzt();
      const geraet = req.headers['user-agent'];
      const ergebnis = await loeseGeraetecodeEin(tx, geheimnis, jetzt, geraet);
      if (!ergebnis) return;
      if (bisher) await tx.delete(sitzungen).where(eq(sitzungen.id, bisher.id));
      const neue = await beginneSitzung(tx, ergebnis.mitglied.id, jetzt, geraet);
      return { ...ergebnis, neue };
    });
    if (!eingeloest) return verbraucht(res);
    if (bisher) aenderungen.trenne(bisher.id);
    aenderungen.melde('geraete');
    grenzeMitGeraetecode.vergiss(absender, versuch);
    const { mitglied, stand, neue } = eingeloest;
    setzeCookie(res, neue, sicher);
    const ich = { ...oeffentlich(mitglied), email: mitglied.email ?? '' };
    res.json({ ich, stand } satisfies Geraeteanmeldung);
  });

  router.get('/ich', nurMitglieder(dienste), (req, res) => {
    verlaengereCookie(req, res, sicher);
    res.json(sitzung(res).ich satisfies Ich);
  });

  return router;
}
