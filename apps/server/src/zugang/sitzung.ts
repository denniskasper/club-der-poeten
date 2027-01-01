import type { IncomingMessage } from 'node:http';
import type { Ich } from '@cdp/regeln/schnittstelle';
import { and, eq, isNull } from 'drizzle-orm';
import type { CookieOptions, RequestHandler, Response } from 'express';
import type { Datenbank } from '../db/datenbank.ts';
import { mitglieder, sitzungen } from '../db/schema.ts';
import type { Dienste } from '../dienste.ts';
import { geraetename } from './geraetename.ts';
import { hash, neuesGeheimnis } from './geheimnis.ts';
import { oeffentlich } from './mitglied.ts';

/** Ein angemeldetes Gerät und das Mitglied, dem es gehört. */
export interface Sitzung {
  id: string;
  ich: Ich;
}

const COOKIE = 'sitzung';
// Länger heben Browser kein Cookie auf. Jeder Besuch verlängert es.
const COOKIE_MS = 400 * 86_400_000;

const cookieVon = (anfrage: IncomingMessage) =>
  anfrage.headers.cookie?.match(/(?:^|;\s*)sitzung=([\w-]+)/)?.[1];

export async function sitzungVon(
  db: Datenbank,
  anfrage: IncomingMessage,
): Promise<(Sitzung & { zuletzt: Date | null; name: string | null }) | undefined> {
  const cookie = cookieVon(anfrage);
  if (!cookie) return;
  const [zeile] = await db
    .select({
      id: sitzungen.id,
      zuletzt: sitzungen.zuletzt,
      name: sitzungen.name,
      mitglied: mitglieder,
    })
    .from(sitzungen)
    .innerJoin(mitglieder, eq(mitglieder.id, sitzungen.mitglied))
    .where(and(eq(sitzungen.hash, hash(cookie)), isNull(mitglieder.ausgeschiedenAm)));
  if (!zeile) return;
  const { id, zuletzt, name, mitglied } = zeile;
  return { id, zuletzt, name, ich: { ...oeffentlich(mitglied), email: mitglied.email ?? '' } };
}

/** So genau weiß die Liste der Geräte, wann eines zuletzt benutzt wurde. */
const GENAU_MS = 5 * 60_000;

/** Lässt nur angemeldete Geräte durch. Danach sagt `sitzung(res)`, wer fragt. */
export const nurMitglieder =
  ({ db, uhr }: Dienste): RequestHandler =>
  async (req, res, next) => {
    const gefunden = await sitzungVon(db, req);
    if (!gefunden) return void res.status(401).json({ fehler: 'Nicht angemeldet' });
    const { id, zuletzt } = gefunden;
    const jetzt = uhr.jetzt();
    const name = geraetename(req.headers['user-agent']);
    if (
      name !== gefunden.name ||
      !zuletzt ||
      Math.abs(jetzt.getTime() - zuletzt.getTime()) > GENAU_MS
    )
      await db.update(sitzungen).set({ zuletzt: jetzt, name }).where(eq(sitzungen.id, id));
    res.locals.sitzung = gefunden;
    next();
  };

export const sitzung = (res: Response) => res.locals.sitzung as Sitzung;

/** Legt die Sitzung an und gibt ihr Geheimnis zurück, das nur das Gerät kennt. */
export async function beginneSitzung(
  db: Pick<Datenbank, 'insert'>,
  mitglied: string,
  seit: Date,
  kennung?: string,
): Promise<string> {
  const geheimnis = neuesGeheimnis();
  await db.insert(sitzungen).values({
    hash: hash(geheimnis),
    mitglied,
    seit,
    zuletzt: seit,
    name: geraetename(kennung),
  });
  return geheimnis;
}

const optionen = (sicher: boolean): CookieOptions => ({
  httpOnly: true,
  sameSite: 'lax',
  secure: sicher,
});

export const setzeCookie = (res: Response, geheimnis: string, sicher: boolean) =>
  void res.cookie(COOKIE, geheimnis, { ...optionen(sicher), maxAge: COOKIE_MS });

export const verlaengereCookie = (req: IncomingMessage, res: Response, sicher: boolean) =>
  setzeCookie(res, cookieVon(req)!, sicher);

export const loescheCookie = (res: Response, sicher: boolean) =>
  void res.clearCookie(COOKIE, optionen(sicher));
