const TAGE = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
const MONATE = [
  'Januar',
  'Februar',
  'März',
  'April',
  'Mai',
  'Juni',
  'Juli',
  'August',
  'September',
  'Oktober',
  'November',
  'Dezember',
];

const zwei = (n: number) => String(n).padStart(2, '0');

export function tagIso(d: Date): string {
  return `${d.getFullYear()}-${zwei(d.getMonth() + 1)}-${zwei(d.getDate())}`;
}

export function zeitIso(d: Date): string {
  return `${tagIso(d)}T${zwei(d.getHours())}:${zwei(d.getMinutes())}`;
}

/** Liest Tag oder Zeitpunkt als Ortszeit. */
export function lies(iso: string): Date {
  return new Date(iso.length === 10 ? `${iso}T00:00` : iso);
}

export function teile(iso: string) {
  const d = lies(iso);
  const wochentag = TAGE[d.getDay()]!;
  const monat = MONATE[d.getMonth()]!;
  return {
    wochentag,
    wochentagKurz: wochentag.slice(0, 2),
    tag: d.getDate(),
    monat,
    monatKurz: monat.length > 4 ? monat.slice(0, 3) : monat,
  };
}

export function tageBis(iso: string): number {
  const start = lies(tagIso(new Date())).getTime();
  return Math.round((lies(iso.slice(0, 10)).getTime() - start) / 86_400_000);
}

/** „Heute“, „Morgen“, der Wochentag innerhalb einer Woche, sonst „Samstag, 12. Juni“. */
export function tagText(iso: string): string {
  const n = tageBis(iso);
  if (n === 0) return 'Heute';
  if (n === 1) return 'Morgen';
  const { wochentag, tag, monat } = teile(iso);
  return n > 1 && n < 7 ? wochentag : `${wochentag}, ${tag}. ${monat}`;
}

export function verlaufTagText(iso: string): string {
  const n = tageBis(iso);
  if (n === 0) return 'Heute';
  if (n === -1) return 'Gestern';
  const { wochentag, tag, monat } = teile(iso);
  return `${wochentag}, ${tag}. ${monat}`;
}

export const uhrzeit = (iso: string) => iso.slice(11, 16);

export function zeitraumText({
  von,
  bis,
  uhrzeit: zeit,
}: {
  von: string;
  bis: string;
  uhrzeit?: string;
}): string {
  const a = teile(von);
  const b = teile(bis);
  const ende = `${b.wochentagKurz} ${b.tag}. ${b.monat}`;
  if (von === bis) return zeit ? `${ende} um ${zeit}` : ende;
  const anfang = `${a.wochentagKurz} ${a.tag}.`;
  return `${anfang}${a.monat === b.monat ? '' : ` ${a.monat}`} bis ${ende}`;
}

/** „noch 3 Tage“. Leer für heute und morgen, das sagt dann schon der Tag selbst. */
export function nochTageText(iso: string): string {
  const n = tageBis(iso);
  return n > 1 ? `noch ${n} Tage` : '';
}

/** „Merle, Tarek und Ida“ */
export function aufzaehlung(namen: string[]): string {
  if (namen.length < 2) return namen[0] ?? '';
  return `${namen.slice(0, -1).join(', ')} und ${namen.at(-1)}`;
}

/** Wann ein Termin mit festgelegtem Datum stattfindet. */
export function wannText(z: { von: string; bis: string; uhrzeit?: string }): string {
  if (z.von !== z.bis) return zeitraumText(z);
  return z.uhrzeit ? `${tagText(z.von)} um ${z.uhrzeit}` : tagText(z.von);
}

/** „Juni 2027“ */
export const monatText = (d: Date) => `${MONATE[d.getMonth()]} ${d.getFullYear()}`;
