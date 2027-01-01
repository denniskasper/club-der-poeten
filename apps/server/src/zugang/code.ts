import { randomInt, randomUUID } from 'node:crypto';
import { and, eq, gt, isNotNull, lt, lte, sql } from 'drizzle-orm';
import { codes } from '../db/schema.ts';
import type { Dienste } from '../dienste.ts';
import { STUNDE_MS, type Absendergrenze } from './absender.ts';
import { hash } from './geheimnis.ts';

const GILT_MS = 10 * 60_000;
const HOECHSTENS_VERSUCHE = 5;
/** So oft fragt man je Stunde über einen Einladungslink. */
const HOECHSTENS_JE_EINLADUNG = 5;
/**
 * So viele Codes gibt es je Stunde für eine Adresse, egal von wie vielen Absendern. Wer ein Mitglied
 * aussperren will, braucht dafür sechs Absender, also drei Anschlüsse mit IPv4 und IPv6. Raten lässt
 * sich höchstens 150-mal in der Stunde.
 */
const HOECHSTENS_JE_ADRESSE = 30;

type Zeile = typeof codes.$inferSelect;

/**
 * Fordert einen Code an und gibt seine Kennung zurück, oder nichts, wenn es vom Absender
 * oder über den Einladungslink zu viele wurden. `schicke` entscheidet, ob ihn jemand bekommt. Nach
 * außen macht das keinen Unterschied, und auch nicht, ob die Adresse schon zu viele hat: Daran ließe
 * sich erkennen, dass sich dort gerade jemand anmeldet.
 */
export async function fordereCodeAn(
  { db, uhr, post }: Dienste,
  grenze: Absendergrenze,
  absender: string,
  fuer: { email: string; einladung?: string; name?: string },
  schicke: boolean,
): Promise<string | undefined> {
  const jetzt = uhr.jetzt();
  const id = randomUUID();
  const platz = grenze.zaehle(absender, id, fuer.email);
  if (platz === 'absender voll') return;
  // Acht Ziffern: Selbst wer ständig neue Codes anfordert, errät so in Jahren kaum einen.
  const code = String(randomInt(10 ** 8)).padStart(8, '0');
  const angefordert = await db.transaction(async (tx) => {
    // Gleichzeitige Anfragen warten aufeinander, sonst zählen sie sich gegenseitig nicht mit.
    for (const wer of [fuer.email, fuer.einladung])
      if (wer) await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${wer}, 0))`);
    await tx.delete(codes).where(lte(codes.angefordertAm, new Date(jetzt.getTime() - STUNDE_MS)));
    if (
      fuer.einladung &&
      (await tx.$count(codes, eq(codes.einladung, fuer.einladung))) >= HOECHSTENS_JE_EINLADUNG
    )
      return;
    const bisher = await tx.$count(codes, and(eq(codes.email, fuer.email), isNotNull(codes.hash)));
    const gilt = platz === 'frei' && bisher < HOECHSTENS_JE_ADRESSE;
    await tx
      .insert(codes)
      .values({ id, ...fuer, hash: gilt ? hash(code) : null, angefordertAm: jetzt });
    return { gilt };
  });
  if (angefordert?.gilt && schicke) {
    const lesbar = `${code.slice(0, 4)} ${code.slice(4)}`;
    post.sende({
      an: fuer.email,
      // Mit demselben Betreff fassen Mailprogramme alle Codes zusammen, und man erwischt einen alten.
      betreff: `${lesbar} ist dein Code für den Club der Poeten`,
      text: [
        `Dein Code: ${lesbar}`,
        'Er gilt zehn Minuten. Gib ihn niemandem weiter.',
        'Hast du keinen Code angefordert, kannst du diese E-Mail ignorieren.',
      ].join('\n\n'),
    });
  }
  return angefordert && id;
}

/** Zählt den Versuch mit und prüft den Code. Eingelöst ist er damit noch nicht. */
export async function pruefeCode(
  { db, uhr }: Dienste,
  id: string,
  code: string,
): Promise<Zeile | 'falsch' | 'verbraucht'> {
  const [zeile] = await db
    .update(codes)
    .set({ versuche: sql`${codes.versuche} + 1` })
    .where(
      and(
        eq(codes.id, id),
        lt(codes.versuche, HOECHSTENS_VERSUCHE),
        gt(codes.angefordertAm, new Date(uhr.jetzt().getTime() - GILT_MS)),
      ),
    )
    .returning();
  if (!zeile) return 'verbraucht';
  if (zeile.hash === hash(code)) return zeile;
  return zeile.versuche < HOECHSTENS_VERSUCHE ? 'falsch' : 'verbraucht';
}
