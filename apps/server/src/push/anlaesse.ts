// Was Push-Nachrichten sagen. Hier kommt nur an, was der Server lesen darf.
import { zeitraumText } from '@cdp/regeln/datum';
import type { NeueAktion, Pushnachricht } from '@cdp/regeln/schnittstelle';
import type { Mitglied, NeuesDatum, Termin } from '@cdp/regeln/typen';

type Wer = Pick<Mitglied, 'id' | 'name'>;

export const neueNachricht = (von: Wer, id: string): Pushnachricht => ({
  titel: `Neue Nachricht von ${von.name}`,
  pfad: `/chat#${id}`,
  gruppe: `chat/${von.id}`,
});

type Anlass = 'geplant' | 'festgelegt' | 'verschoben' | 'geoeffnet' | 'abgesagt';
const ZUM_TERMIN: Record<Anlass, Record<Termin['art'], string>> = {
  geplant: { treffen: 'plant ein Treffen', ausflug: 'plant einen Ausflug' },
  festgelegt: {
    treffen: 'hat ein Datum festgelegt',
    ausflug: 'hat einen Zeitraum festgelegt',
  },
  verschoben: { treffen: 'hat das Datum geändert', ausflug: 'hat das Datum geändert' },
  geoeffnet: { treffen: 'sucht ein neues Datum', ausflug: 'sucht ein neues Datum' },
  abgesagt: { treffen: 'hat den Termin abgesagt', ausflug: 'hat den Termin abgesagt' },
};

/** `datum` nur, wenn es ab jetzt feststeht. */
export const zumTermin = (
  anlass: Anlass,
  wer: Wer,
  { id, art, titel }: Pick<Termin, 'id' | 'art' | 'titel'>,
  datum?: NeuesDatum,
): Pushnachricht => ({
  titel: `${wer.name} ${ZUM_TERMIN[anlass][art]}`,
  text: datum ? `${titel}: ${zeitraumText(datum)}` : titel,
  pfad: `/termin/${id}`,
  gruppe: `termin/${id}`,
});

/** `datum` nur, wenn es feststeht. Sonst fehlt noch eine Stimme. */
export const antwortFehlt = (
  { id, titel }: Pick<Termin, 'id' | 'titel'>,
  datum?: NeuesDatum,
): Pushnachricht => ({
  titel: 'Deine Antwort fehlt noch',
  text: datum ? `${titel}: ${zeitraumText(datum)}` : titel,
  pfad: `/termin/${id}`,
  gruppe: `termin/${id}`,
});

/** Für den Organisator. Hat er die Gruppe verlassen, für alle. */
export const festzulegen = ({
  id,
  art,
  titel,
}: Pick<Termin, 'id' | 'art' | 'titel'>): Pushnachricht => ({
  titel: 'Alle haben abgestimmt',
  text: `${titel}: Leg jetzt ${art === 'treffen' ? 'ein Datum' : 'einen Zeitraum'} fest.`,
  pfad: `/termin/${id}`,
  gruppe: `termin/${id}`,
});

/** Nach „Noch nicht da“. */
export const nochmalZurZahlung = (zahler: string, id: string): Pushnachricht => ({
  titel: `Zahlung von ${zahler}`,
  text: 'Ist das Geld inzwischen da?',
  pfad: `/geld#${id}`,
  gruppe: `zahlung/${id}`,
});

export type Schritt = NeueAktion['aktion'] | 'eintragen';
/** Nur Schritte, nach denen das andere Mitglied am Zug ist. */
const ZUR_ZAHLUNG: Partial<Record<Schritt, readonly [was: string, text: string]>> = {
  eintragen: ['hat eine Zahlung eingetragen', 'Ist das Geld da?'],
  nochEinmalFragen: ['fragt noch einmal nach', 'Ist das Geld da?'],
  nichtsBekommen: ['hat nichts bekommen', 'Frag noch einmal oder zieh die Zahlung zurück.'],
  teilbetrag: ['hat nur einen Teil bekommen', 'Stimmt das?'],
};

/** Nichts, wenn danach niemand etwas tun muss. */
export function zurZahlung(schritt: Schritt, wer: Wer, id: string): Pushnachricht | undefined {
  const anlass = ZUR_ZAHLUNG[schritt];
  if (!anlass) return;
  const [was, text] = anlass;
  return { titel: `${wer.name} ${was}`, text, pfad: `/geld#${id}`, gruppe: `zahlung/${id}` };
}
