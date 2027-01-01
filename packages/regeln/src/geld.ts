import type { Ausgabe, Mitglied, MitgliedId, Zahlung } from './typen.ts';

const euro = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });

/** Alle Beträge sind ganze Cent. */
export const euroText = (cent: number) => euro.format(cent / 100);

/** Liest „12“, „12,5“, „12.50“ oder „1.234,50“. */
export function liesBetrag(text: string): number | undefined {
  const t = text.replace(/[\s€]/g, '');
  const deutsch = /^(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?$/.exec(t);
  const punkt = /^(\d+)\.(\d{1,2})$/.exec(t);
  const treffer = deutsch ?? punkt;
  if (!treffer) return undefined;
  const cent =
    Number(treffer[1]!.replaceAll('.', '')) * 100 + Number((treffer[2] ?? '').padEnd(2, '0'));
  return cent > 0 ? cent : undefined;
}

/** Teilt gleichmäßig. Übrige Cent trägt zuerst, wer bezahlt hat. */
export function anteile(a: Pick<Ausgabe, 'betrag' | 'fuer' | 'bezahltVon'>) {
  const leute = [...a.fuer].sort((x, y) => Number(y === a.bezahltVon) - Number(x === a.bezahltVon));
  const basis = Math.floor(a.betrag / leute.length);
  const uebrig = a.betrag % leute.length;
  return leute.map((id, i) => ({ id, betrag: basis + (i < uebrig ? 1 : 0) }));
}

export function wegText({ art, artText }: Pick<Zahlung, 'art' | 'artText'>) {
  if (art === 'bar') return 'in bar';
  if (art === 'paypal') return 'per PayPal';
  return artText ? `(${artText})` : 'auf anderem Weg';
}

/**
 * Zahlungen, bei denen für dieses Mitglied noch etwas offen ist.
 * Eine ungeklärte steht bei beiden, sonst nur bei dem, der antworten muss. Hat die andere Person die
 * Gruppe verlassen, entscheidet dieses Mitglied allein.
 */
export const zuKlaeren = (
  zahlungen: Zahlung[],
  ich: MitgliedId,
  jetzt: string,
  mitglieder: Mitglied[],
) =>
  zahlungen.filter((z) => {
    const andere = z.von === ich ? z.an : z.an === ich ? z.von : undefined;
    if (mitglieder.some((m) => m.id === andere && m.ausgeschieden)) return !!z.status;
    if (z.status === 'offen') return z.an === ich && (!z.wiederAb || z.wiederAb <= jetzt);
    if (z.status === 'teilbetrag') return z.von === ich;
    return z.status === 'ungeklaert' && (z.von === ich || z.an === ich);
  });

export interface Schuld {
  von: MitgliedId;
  an: MitgliedId;
  betrag: number;
}

/** Verrechnet nur zwischen je zwei Leuten, nie über Dritte. */
export function schulden(
  ausgaben: Pick<Ausgabe, 'betrag' | 'fuer' | 'bezahltVon'>[],
  zahlungen: Omit<Zahlung, 'nachweis'>[],
): Schuld[] {
  const stand = new Map<string, Schuld>();
  const buche = (von: MitgliedId, an: MitgliedId, betrag: number) => {
    const [a, b] = von < an ? [von, an] : [an, von];
    const paar = stand.get(`${a}|${b}`) ?? { von: a, an: b, betrag: 0 };
    paar.betrag += von === a ? betrag : -betrag;
    stand.set(`${a}|${b}`, paar);
  };
  for (const a of ausgaben)
    for (const t of anteile(a)) if (t.id !== a.bezahltVon) buche(t.id, a.bezahltVon, t.betrag);
  for (const z of zahlungen) if (!z.status) buche(z.an, z.von, z.betrag);
  return [...stand.values()]
    .filter((s) => s.betrag !== 0)
    .map((s) => (s.betrag > 0 ? s : { von: s.an, an: s.von, betrag: -s.betrag }))
    .sort((a, b) => b.betrag - a.betrag);
}
