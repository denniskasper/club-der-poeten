import { randomInt } from 'node:crypto';
import { and, count, eq, gt, lt, lte, or, sql } from 'drizzle-orm';
import { codes } from '../db/schema.ts';
import type { Dienste } from '../dienste.ts';
import { hash } from './geheimnis.ts';

const GILT_MS = 10 * 60_000;
const HOECHSTENS_VERSUCHE = 5;
/** So viele Codes gibt es je Stunde für eine Adresse und über einen Einladungslink. */
const HOECHSTENS_JE_STUNDE = 5;
const STUNDE_MS = 3_600_000;

type Zeile = typeof codes.$inferSelect;

/**
 * Fordert einen Code an und gibt seine Kennung zurück, oder nichts, wenn es zu viele wurden.
 * `schicke` entscheidet, ob ihn jemand bekommt. Nach außen macht das keinen Unterschied.
 */
export async function fordereCodeAn(
  { db, uhr, post }: Dienste,
  fuer: { email: string; einladung?: string; name?: string },
  schicke: boolean,
): Promise<string | undefined> {
  const jetzt = uhr.jetzt();
  // Acht Ziffern: Selbst wer ständig neue Codes anfordert, errät so in Jahren keinen.
  const code = String(randomInt(10 ** 8)).padStart(8, '0');
  const id = await db.transaction(async (tx) => {
    // Gleichzeitige Anfragen warten aufeinander, sonst zählen sie sich gegenseitig nicht mit.
    for (const wer of [fuer.email, fuer.einladung])
      if (wer) await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${wer}, 0))`);
    await tx.delete(codes).where(lte(codes.angefordertAm, new Date(jetzt.getTime() - STUNDE_MS)));
    const [bisher] = await tx
      .select({ anzahl: count() })
      .from(codes)
      .where(
        or(
          eq(codes.email, fuer.email),
          fuer.einladung ? eq(codes.einladung, fuer.einladung) : undefined,
        ),
      );
    if (bisher!.anzahl >= HOECHSTENS_JE_STUNDE) return;
    const [zeile] = await tx
      .insert(codes)
      .values({ ...fuer, hash: hash(code), angefordertAm: jetzt })
      .returning({ id: codes.id });
    return zeile!.id;
  });
  if (id && schicke)
    post.sende({
      an: fuer.email,
      betreff: 'Dein Code für den Club der Poeten',
      text: [
        `Dein Code: ${code.slice(0, 4)} ${code.slice(4)}`,
        'Er gilt zehn Minuten. Gib ihn niemandem weiter.',
        'Hast du keinen Code angefordert, kannst du diese E-Mail ignorieren.',
      ].join('\n\n'),
    });
  return id;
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
