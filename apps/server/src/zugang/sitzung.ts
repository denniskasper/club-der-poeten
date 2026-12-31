import type { IncomingMessage } from 'node:http';
import type { Ich } from '@cdp/regeln/schnittstelle';
import { eq } from 'drizzle-orm';
import type { CookieOptions, RequestHandler, Response } from 'express';
import type { Datenbank } from '../db/datenbank.ts';
import { mitglieder, sitzungen } from '../db/schema.ts';
import type { Dienste } from '../dienste.ts';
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
): Promise<Sitzung | undefined> {
  const cookie = cookieVon(anfrage);
  if (!cookie) return;
  const [zeile] = await db
    .select({ id: sitzungen.id, mitglied: mitglieder })
    .from(sitzungen)
    .innerJoin(mitglieder, eq(mitglieder.id, sitzungen.mitglied))
    .where(eq(sitzungen.hash, hash(cookie)));
  if (!zeile) return;
  const { id, mitglied } = zeile;
  return { id, ich: { ...oeffentlich(mitglied), email: mitglied.email } };
}

/** Lässt nur angemeldete Geräte durch. Danach sagt `sitzung(res)`, wer fragt. */
export const nurMitglieder =
  ({ db }: Dienste): RequestHandler =>
  async (req, res, next) => {
    res.locals.sitzung = await sitzungVon(db, req);
    if (res.locals.sitzung) next();
    else res.status(401).json({ fehler: 'Nicht angemeldet' });
  };

export const sitzung = (res: Response) => res.locals.sitzung as Sitzung;

/** Legt die Sitzung an und gibt ihr Geheimnis zurück, das nur das Gerät kennt. */
export async function beginneSitzung(
  db: Pick<Datenbank, 'insert'>,
  mitglied: string,
  seit: Date,
): Promise<string> {
  const geheimnis = neuesGeheimnis();
  await db.insert(sitzungen).values({ hash: hash(geheimnis), mitglied, seit });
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
