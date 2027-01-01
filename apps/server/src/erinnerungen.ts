import type { Pushnachricht } from '@cdp/regeln/schnittstelle';
import { hatOffeneAntwort } from '@cdp/regeln/termine';
import type { Termin } from '@cdp/regeln/typen';
import { and, eq, isNotNull, isNull, lte } from 'drizzle-orm';
import { abstimmungBegann, alsDatum } from './bereiche/termine.ts';
import {
  antworten,
  erinnerungen as verschickte,
  mitglieder,
  stimmen,
  termine,
  zahlungen,
  zeitraeume,
} from './db/schema.ts';
import type { Dienste } from './dienste.ts';
import { beschreibe } from './protokoll.ts';
import { antwortFehlt, festzulegen, nochmalZurZahlung } from './push/anlaesse.ts';

const TAKT_MS = 60_000;
const STUNDE_MS = 3_600_000;
const DREI_TAGE_MS = 72 * STUNDE_MS;
/** Wer gerade erst gefragt wurde, wird auch am Tag davor noch nicht gleich erinnert. */
const SCHONFRIST_MS = 3 * STUNDE_MS;
/** Außerhalb dieser Zeiten ist Nacht. Was dann fällig wird, kommt am Morgen. */
const MORGEN = '09:00';
const ABEND = '21:00';

/** Die Zeit der Gruppe. Der Server selbst läuft meist in UTC. */
const ORTSZEIT = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Berlin',
  dateStyle: 'short',
  timeStyle: 'short',
});
/** YYYY-MM-DDTHH:mm */
const ortszeit = (zeit: Date) => ORTSZEIT.format(zeit).replace(' ', 'T');

const tagVor = (tag: string) =>
  new Date(Date.parse(`${tag}T00:00Z`) - 24 * STUNDE_MS).toISOString().slice(0, 10);

const spaeteste = (...zeiten: Date[]) => new Date(Math.max(...zeiten.map(Number)));

type Erinnerung = Omit<typeof verschickte.$inferInsert, 'verschicktAm'> & {
  nachricht: Pushnachricht;
};

/** Alles, was jetzt noch aussteht, auch was schon verschickt ist. */
async function faellige(db: Dienste['db'], jetzt: Date): Promise<Erinnerung[]> {
  // Alle Abfragen sehen denselben Stand.
  const [gruppe, alleTermine, daten, abgestimmt, gegeben, wartende] = await db.transaction(
    async (tx) => [
      // Wer die Gruppe verlassen hat, wird weder erinnert noch beim Abstimmen mitgezählt.
      await tx
        .select({ id: mitglieder.id, name: mitglieder.name, dabeiSeit: mitglieder.dabeiSeit })
        .from(mitglieder)
        .where(isNull(mitglieder.ausgeschiedenAm)),
      await tx.select().from(termine).where(isNull(termine.abgesagtAm)),
      await tx.select().from(zeitraeume),
      await tx.select().from(stimmen),
      await tx.select().from(antworten),
      await tx
        .select({
          id: zahlungen.id,
          an: zahlungen.an,
          wiederAb: zahlungen.wiederAb,
          zahler: mitglieder.name,
        })
        .from(zahlungen)
        .innerJoin(mitglieder, eq(mitglieder.id, zahlungen.von))
        .where(
          and(
            eq(zahlungen.geloescht, false),
            eq(zahlungen.status, 'offen'),
            isNotNull(zahlungen.wiederAb),
            lte(zahlungen.wiederAb, jetzt),
          ),
        ),
    ],
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
  const hier = ortszeit(jetzt);
  const her = (dauer: number, seit: Date) => jetzt.getTime() - seit.getTime() >= dauer;
  const stehtBevor = (z: { von: string; uhrzeit: string | null }) =>
    `${z.von}T${z.uhrzeit ?? '24:00'}` > hier;

  const anTermine = alleTermine.flatMap((t): Erinnerung[] => {
    const eigene = daten.filter((z) => z.termin === t.id);
    // An Vergangenes erinnert niemand mehr.
    const fest = eigene.find((z) => z.festgelegt);
    if (!(fest ? [fest] : eigene).some(stehtBevor)) return [];
    const termin = {
      festgelegt: fest?.id,
      zeitraeume: eigene.map((z) => ({
        ...alsDatum(z),
        id: z.id,
        stimmen: Object.fromEntries(
          abgestimmt.filter((s) => s.zeitraum === z.id).map((s) => [s.mitglied, s.stimme]),
        ),
      })),
      antworten: Object.fromEntries(
        gegeben.filter((a) => a.termin === t.id).map((a) => [a.mitglied, a.antwort]),
      ),
    } satisfies Partial<Termin>;
    const offen = gruppe.filter((m) => hatOffeneAntwort(termin, m.id));
    const begann = abstimmungBegann(t);

    if (fest) {
      const seit = t.feststehtSeit ?? begann;
      const nachricht = antwortFehlt(t, alsDatum(fest));
      // Vom Tag davor an zählt nur noch er. Sind erst dann drei Tage um, käme sonst zweimal dasselbe.
      const anlass = hier < tagVor(fest.von) ? 'antwort' : 'vortag';
      return offen
        .filter(({ dabeiSeit }) => {
          const gefragt = spaeteste(seit, dabeiSeit);
          if (anlass === 'antwort') return her(DREI_TAGE_MS, gefragt);
          // Fiel sie in die Nacht, kommt sie am Morgen des Tages selbst. Wer erst dann gefragt wurde,
          // hatte keinen Tag davor.
          return her(SCHONFRIST_MS, gefragt) && ortszeit(gefragt) < fest.von;
        })
        .map((m) => ({ anlass, bezug: t.id, mitglied: m.id, seit, nachricht }));
    }

    const an = { bezug: t.id, seit: begann };
    const organisator = gruppe.find((m) => m.id === t.organisator);
    // Ist der Organisator allein, hat er nur sich selbst zugestimmt.
    if (!offen.length && (!organisator || gruppe.length > 1))
      // Ist er gegangen, dürfen alle sofort festlegen, siehe `darfOrganisieren`.
      return (organisator ? [organisator] : gruppe).map((m) => ({
        anlass: 'festlegen',
        ...an,
        mitglied: m.id,
        nachricht: festzulegen(t),
      }));
    return offen
      .filter(({ id, dabeiSeit }) => {
        // Kam ein Zeitraum später dazu, fehlt die Stimme dafür erst seitdem.
        const fehlenSeit = eigene
          .filter((z) => !abgestimmt.some((s) => s.zeitraum === z.id && s.mitglied === id))
          .map((z) => spaeteste(z.vorgeschlagenAm ?? begann, begann, dabeiSeit));
        return fehlenSeit.some((seit) => her(DREI_TAGE_MS, seit));
      })
      .map((m) => ({ anlass: 'stimme', ...an, mitglied: m.id, nachricht: antwortFehlt(t) }));
  });

  const anZahlungen = wartende
    .filter((z) => gruppe.some((m) => m.id === z.an))
    .map((z): Erinnerung => ({
      anlass: 'zahlung',
      bezug: z.id,
      mitglied: z.an,
      seit: z.wiederAb!,
      nachricht: nochmalZurZahlung(z.zahler, z.id),
    }));
  return [...anTermine, ...anZahlungen];
}

/**
 * Erinnert an das, was liegen bleibt. Was aussteht, liest der Server jedes Mal neu aus der Datenbank.
 * Deshalb entfällt von selbst, was sich erledigt hat, und ein Neustart ändert nichts.
 */
export function neueErinnerungen({ db, uhr, aenderungen, push }: Dienste) {
  async function verschicke() {
    const jetzt = uhr.jetzt();
    const zeit = ortszeit(jetzt).slice(11);
    if (zeit < MORGEN || zeit >= ABEND) return;
    const alle = await faellige(db, jetzt);
    if (!alle.length) return;
    // Erst vermerken, dann verschicken. Bricht der Server dazwischen ab, fehlt eine Erinnerung, aber
    // keine kommt doppelt.
    const neue = await db
      .insert(verschickte)
      .values(alle.map(({ nachricht: _, ...e }) => ({ ...e, verschicktAm: jetzt })))
      .onConflictDoNothing()
      .returning();
    if (neue.some((e) => e.anlass === 'festlegen')) aenderungen.melde('termine');
    // Je Termin oder Zahlung steht für ein Mitglied immer nur eine Erinnerung an.
    for (const { bezug, mitglied, nachricht } of alle)
      if (neue.some((n) => n.bezug === bezug && n.mitglied === mitglied))
        push.sendeAn(mitglied, nachricht);
  }

  // Immer nur ein Durchgang auf einmal.
  let schlange = Promise.resolve();
  const pruefe = () =>
    (schlange = schlange
      .then(verschicke)
      .catch((fehler) => console.error(`Nicht erinnert: ${beschreibe(fehler)}`)));
  const takt = setInterval(pruefe, TAKT_MS);
  void pruefe();

  return {
    /** Verschickt alles, was jetzt fällig ist. Von selbst geschieht das jede Minute. */
    pruefe,
    async stoppe() {
      clearInterval(takt);
      await schlange;
    },
  };
}

export type Erinnerungen = ReturnType<typeof neueErinnerungen>;
