import type { Antwort, Mitglied, MitgliedId, Stimme, Termin, Zeitraum } from './typen.ts';

export function zaehle(zeitraum: Zeitraum, mitglieder: Mitglied[]) {
  const mit = (stimme: Stimme) => mitglieder.filter((m) => zeitraum.stimmen[m.id] === stimme);
  return {
    ja: mit('ja'),
    zurNot: mit('zurNot'),
    nein: mit('nein'),
    offen: mitglieder.filter((m) => !zeitraum.stimmen[m.id]),
  };
}

/** Wenigste Nein, dann meiste Ja. Ohne eine einzige Stimme gibt es keinen besten Zeitraum. */
export function besterZeitraum(termin: Termin, mitglieder: Mitglied[]): Zeitraum | undefined {
  return termin.zeitraeume
    .map((zeitraum) => ({ zeitraum, stand: zaehle(zeitraum, mitglieder) }))
    .filter(({ stand }) => stand.offen.length < mitglieder.length)
    .sort(
      (a, b) => a.stand.nein.length - b.stand.nein.length || b.stand.ja.length - a.stand.ja.length,
    )[0]?.zeitraum;
}

export function festgelegterZeitraum(termin: Termin): Zeitraum | undefined {
  return termin.zeitraeume.find((z) => z.id === termin.festgelegt);
}

const beginn = (z?: Zeitraum) => (z ? `${z.von}T${z.uhrzeit ?? '00:00'}` : '');

/** Nach dem Festlegen gilt die Stimme als Antwort, bis jemand sie ändert. */
export function antwortVon(termin: Termin, id: MitgliedId): Antwort | undefined {
  const gegeben = termin.antworten[id];
  if (gegeben) return gegeben;
  const stimme = festgelegterZeitraum(termin)?.stimmen[id];
  if (!stimme) return undefined;
  return stimme === 'nein' ? 'nichtDabei' : 'dabei';
}

export function hatOffeneAntwort(termin: Termin, id: MitgliedId): boolean {
  if (termin.abgesagt) return false;
  if (termin.festgelegt) return !antwortVon(termin, id);
  return termin.zeitraeume.some((z) => !z.stimmen[id]);
}

export function rueckmeldungen(termin: Termin, mitglieder: Mitglied[]) {
  return {
    dabei: mitglieder.filter((m) => antwortVon(termin, m.id) === 'dabei'),
    nichtDabei: mitglieder.filter((m) => antwortVon(termin, m.id) === 'nichtDabei'),
    // Wer die Gruppe verlassen hat, antwortet nicht mehr. Eine frühere Antwort bleibt stehen.
    offen: mitglieder.filter((m) => !m.ausgeschieden && !antwortVon(termin, m.id)),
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
