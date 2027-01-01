import type {
  Antwort,
  Mitglied,
  MitgliedId,
  NeuesDatum,
  Stimme,
  Termin,
  Zeitraum,
} from './typen.ts';

/** Wer die Gruppe verlassen hat, stimmt nicht mehr mit ab. */
export function zaehle(zeitraum: Zeitraum, mitglieder: Mitglied[]) {
  const dabei = mitglieder.filter((m) => !m.ausgeschieden);
  const mit = (stimme: Stimme) => dabei.filter((m) => zeitraum.stimmen[m.id] === stimme);
  return {
    ja: mit('ja'),
    zurNot: mit('zurNot'),
    nein: mit('nein'),
    offen: dabei.filter((m) => !zeitraum.stimmen[m.id]),
  };
}

/** Wenigste Nein, dann meiste Ja. Ohne eine einzige Stimme gibt es keinen besten Zeitraum. */
export function besterZeitraum(termin: Termin, mitglieder: Mitglied[]): Zeitraum | undefined {
  return termin.zeitraeume
    .map((zeitraum) => ({ zeitraum, stand: zaehle(zeitraum, mitglieder) }))
    .filter(({ stand }) => stand.ja.length + stand.zurNot.length + stand.nein.length > 0)
    .sort(
      (a, b) => a.stand.nein.length - b.stand.nein.length || b.stand.ja.length - a.stand.ja.length,
    )[0]?.zeitraum;
}

export function festgelegterZeitraum(
  termin: Pick<Termin, 'zeitraeume' | 'festgelegt'>,
): Zeitraum | undefined {
  return termin.zeitraeume.find((z) => z.id === termin.festgelegt);
}

const TAG_MS = 24 * 60 * 60 * 1000;

/**
 * Ob jemand den Termin ändern, absagen und seine Abstimmung öffnen darf: der Organisator, und wenn er
 * die Gruppe verlassen hat, alle.
 */
export const darfOrganisieren = (
  organisator: Pick<Mitglied, 'id' | 'ausgeschieden'>,
  id: MitgliedId,
): boolean => organisator.id === id || !!organisator.ausgeschieden;

/**
 * Wer organisieren darf, jederzeit. Alle anderen drei Tage nachdem der Organisator erinnert wurde,
 * dass alle abgestimmt haben, spätestens eine Woche nach Beginn der Abstimmung.
 */
export function darfFestlegen(
  { abstimmungSeit, erinnertAm }: Pick<Termin, 'abstimmungSeit' | 'erinnertAm'>,
  organisator: Pick<Mitglied, 'id' | 'ausgeschieden'>,
  id: MitgliedId,
  jetzt: Date,
): boolean {
  if (darfOrganisieren(organisator, id)) return true;
  const her = (tage: number, seit?: string) =>
    !!seit && jetzt.getTime() - Date.parse(seit) >= tage * TAG_MS;
  return her(7, abstimmungSeit) || her(3, erinnertAm);
}

export function stehtZurWahl(zeitraeume: NeuesDatum[], { von, bis, uhrzeit }: NeuesDatum): boolean {
  return zeitraeume.some((z) => z.von === von && z.bis === bis && z.uhrzeit === uhrzeit);
}

const beginn = (z?: Zeitraum) => (z ? `${z.von}T${z.uhrzeit ?? '00:00'}` : '');

type Antworten = Pick<Termin, 'zeitraeume' | 'festgelegt' | 'antworten' | 'abgesagt'>;

/** Nach dem Festlegen gilt die Stimme als Antwort, bis jemand sie ändert. */
export function antwortVon(termin: Antworten, id: MitgliedId): Antwort | undefined {
  const gegeben = termin.antworten[id];
  if (gegeben) return gegeben;
  const stimme = festgelegterZeitraum(termin)?.stimmen[id];
  if (!stimme) return undefined;
  return stimme === 'nein' ? 'nichtDabei' : 'dabei';
}

export function hatOffeneAntwort(termin: Antworten, id: MitgliedId): boolean {
  if (termin.abgesagt) return false;
  if (termin.festgelegt) return !antwortVon(termin, id);
  return termin.zeitraeume.some((z) => !z.stimmen[id]);
}

export function rueckmeldungen(termin: Termin, mitglieder: Mitglied[]) {
  // Wer die Gruppe verlassen hat, antwortet nicht mehr. Was vorher als Antwort galt, steht in
  // `antworten`. Eine bloße Stimme zählt nicht, denn festgelegt wurde dann erst danach.
  const antwort = (m: Mitglied) =>
    m.ausgeschieden ? termin.antworten[m.id] : antwortVon(termin, m.id);
  return {
    dabei: mitglieder.filter((m) => antwort(m) === 'dabei'),
    nichtDabei: mitglieder.filter((m) => antwort(m) === 'nichtDabei'),
    offen: mitglieder.filter((m) => !m.ausgeschieden && !antwort(m)),
  };
}

/** Alles, was die Startseite zeigt. */
export function uebersicht(termine: Termin[], heute: string) {
  const aktiv = termine.filter((t) => !t.abgesagt);
  const mitDatum = aktiv
    .filter((t) => (festgelegterZeitraum(t)?.bis ?? '') >= heute)
    .sort((a, b) => beginn(festgelegterZeitraum(a)).localeCompare(beginn(festgelegterZeitraum(b))));
  return {
    naechster: mitDatum[0],
    weitere: mitDatum.slice(1),
    inAbstimmung: aktiv.filter((t) => !t.festgelegt),
  };
}
