import type { Pushnachricht } from '@cdp/regeln/schnittstelle';
import type { MitgliedId } from '@cdp/regeln/typen';
import { eq, ne, type SQL } from 'drizzle-orm';
import { generateVAPIDKeys } from 'web-push';
import type { Datenbank } from '../db/datenbank.ts';
import { pushempfaenger, pushschluessel, sitzungen } from '../db/schema.ts';
import type { Einstellungen } from '../einstellungen.ts';
import { beschreibe } from '../protokoll.ts';
import { liegenderVersand, webPush } from './versand.ts';

/** Das Schlüsselpaar dieses Servers. Beim ersten Start entsteht es. */
async function eigeneSchluessel(db: Datenbank) {
  const { publicKey: oeffentlich, privateKey: geheim } = generateVAPIDKeys();
  await db.insert(pushschluessel).values({ oeffentlich, geheim }).onConflictDoNothing();
  const [zeile] = await db.select().from(pushschluessel);
  return zeile!;
}

/** Schickt Push-Nachrichten an alle Geräte, auf denen sie eingeschaltet sind. */
export async function neuerPush(db: Datenbank, { NODE_ENV, MAIL_VON }: Einstellungen) {
  const schluessel = await eigeneSchluessel(db);
  const liegend = NODE_ENV === 'production' ? undefined : liegenderVersand();
  const versand = liegend ?? webPush({ ...schluessel, kontakt: MAIL_VON! });

  async function verteile(nachricht: Pushnachricht, wer: SQL) {
    const geraete = await db
      .select({
        endpunkt: pushempfaenger.endpunkt,
        p256dh: pushempfaenger.p256dh,
        auth: pushempfaenger.auth,
      })
      .from(pushempfaenger)
      .innerJoin(sitzungen, eq(sitzungen.id, pushempfaenger.sitzung))
      .where(wer);
    const ergebnisse = await Promise.allSettled(
      geraete.map(async (geraet) => {
        if ((await versand.sende(geraet, nachricht)) === 'ungueltig')
          await db.delete(pushempfaenger).where(eq(pushempfaenger.endpunkt, geraet.endpunkt));
      }),
    );
    for (const e of ergebnisse) if (e.status === 'rejected') melde(e.reason);
  }
  const melde = (fehler: unknown) =>
    console.error(`Push-Nachricht nicht verschickt: ${beschreibe(fehler)}`);

  // Eine nach der anderen, damit eine Absage nie vor dem ankommt, was sie ersetzt.
  let schlange = Promise.resolve();
  const stelleAn = (nachricht: Pushnachricht, wer: SQL) => {
    schlange = schlange.then(() => verteile(nachricht, wer)).catch(melde);
  };

  return {
    schluessel: schluessel.oeffentlich,
    /** Kehrt wie `sendeAn` sofort zurück. Erst aufrufen, wenn gespeichert ist, worum es geht. */
    sendeAnAlleAusser: (mitglied: MitgliedId, nachricht: Pushnachricht) =>
      stelleAn(nachricht, ne(sitzungen.mitglied, mitglied)),
    sendeAn: (mitglied: MitgliedId, nachricht: Pushnachricht) =>
      stelleAn(nachricht, eq(sitzungen.mitglied, mitglied)),
    /** Wartet, bis alles verschickt ist. */
    fertig: () => schlange,
    /** Gibt es nur, wenn nichts wirklich hinausgeht. */
    liegend,
  };
}

export type Push = Awaited<ReturnType<typeof neuerPush>>;
