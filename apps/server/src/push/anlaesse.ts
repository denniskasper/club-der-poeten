// Was Push-Nachrichten sagen. Hier kommt nur an, was der Server lesen darf.
import { zeitraumText } from '@cdp/regeln/datum';
import type { Pushnachricht } from '@cdp/regeln/schnittstelle';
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

/** Nur Schritte, nach denen das andere Mitglied am Zug ist. */
const ZUR_ZAHLUNG = {
  eintragen: ['hat eine Zahlung eingetragen', 'Ist das Geld da?'],
  nochEinmalFragen: ['fragt noch einmal nach', 'Ist das Geld da?'],
  nichtsBekommen: ['hat nichts bekommen', 'Frag noch einmal oder zieh die Zahlung zurück.'],
  teilbetrag: ['hat nur einen Teil bekommen', 'Stimmt das?'],
} as const;

/** Nichts, wenn danach niemand etwas tun muss. */
export function zurZahlung(schritt: string, wer: Wer, id: string): Pushnachricht | undefined {
  if (!Object.hasOwn(ZUR_ZAHLUNG, schritt)) return;
  const [was, text] = ZUR_ZAHLUNG[schritt as keyof typeof ZUR_ZAHLUNG];
  return { titel: `${wer.name} ${was}`, text, pfad: `/geld#${id}`, gruppe: `zahlung/${id}` };
}
