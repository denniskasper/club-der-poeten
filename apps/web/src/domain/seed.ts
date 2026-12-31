import { tagIso, zeitIso } from './datum';
import huette from '@/assets/huette.svg';
import topf from '@/assets/topf.svg';
import type { Ausgabe, Mitglied, Nachricht, Stimme, Termin, Zahlung } from './types';

/** Alle Namen und Inhalte sind erfunden. */
export const MITGLIEDER: Mitglied[] = [
  { id: 'jonte', name: 'Jonte', kuerzel: 'Jo' },
  { id: 'merle', name: 'Merle', kuerzel: 'Me' },
  { id: 'tarek', name: 'Tarek', kuerzel: 'Ta' },
  { id: 'ida', name: 'Ida', kuerzel: 'Id' },
  { id: 'bosse', name: 'Bosse', kuerzel: 'Bo' },
  { id: 'leonie', name: 'Leonie', kuerzel: 'Le' },
];

export const mitglied = (id: string): Mitglied =>
  MITGLIEDER.find((m) => m.id === id) ?? { id, name: id, kuerzel: id.slice(0, 2) };

/** Alle Daten liegen relativ zu heute, damit der Prototyp nicht veraltet. */
export function startdaten() {
  const heute = new Date();
  const tag = (plus: number, h = 0, m = 0) =>
    new Date(heute.getFullYear(), heute.getMonth(), heute.getDate() + plus, h, m);
  const freitagIn = (wochen: number) => ((5 - heute.getDay() + 7) % 7) + wochen * 7;
  const wochenende = (wochen: number, tage = 3) => ({
    von: tagIso(tag(freitagIn(wochen))),
    bis: tagIso(tag(freitagIn(wochen) + tage - 1)),
  });
  const stimmen = (s: Record<string, Stimme>) => s;

  const termine: Termin[] = [
    {
      art: 'treffen',
      id: 'kochen',
      titel: 'Kochen bei Merle',
      ort: 'Merles Küche',
      notiz: 'Es gibt Linsencurry. Bringt was zu trinken mit.',
      organisator: 'merle',
      festgelegt: 'fest',
      zeitraeume: [
        { id: 'fest', von: tagIso(tag(3)), bis: tagIso(tag(3)), uhrzeit: '19:00', stimmen: {} },
      ],
      antworten: { merle: 'dabei', tarek: 'dabei', bosse: 'dabei', leonie: 'nichtDabei' },
      kommentare: [
        { id: 'k1', von: 'tarek', text: 'Ich bringe Brot mit.', zeit: zeitIso(tag(-1, 18, 5)) },
        { id: 'k2', von: 'leonie', text: 'Bin leider arbeiten.', zeit: zeitIso(tag(-1, 18, 40)) },
      ],
    },
    {
      art: 'treffen',
      id: 'bouldern',
      titel: 'Bouldern',
      ort: 'Blockhalle',
      kartenlink: 'https://www.google.com/maps/search/?api=1&query=Boulderhalle',
      organisator: 'bosse',
      festgelegt: 'fest',
      zeitraeume: [
        { id: 'fest', von: tagIso(tag(8)), bis: tagIso(tag(8)), uhrzeit: '18:30', stimmen: {} },
      ],
      antworten: { bosse: 'dabei', jonte: 'dabei' },
      kommentare: [],
    },
    {
      art: 'treffen',
      id: 'spiele',
      titel: 'Spieleabend',
      ort: 'Bei Tarek',
      organisator: 'tarek',
      antworten: {},
      zeitraeume: [
        {
          id: 's1',
          von: tagIso(tag(12)),
          bis: tagIso(tag(12)),
          uhrzeit: '19:30',
          stimmen: stimmen({ jonte: 'ja', tarek: 'ja', ida: 'nein', leonie: 'ja' }),
        },
        {
          id: 's2',
          von: tagIso(tag(14)),
          bis: tagIso(tag(14)),
          uhrzeit: '19:30',
          stimmen: stimmen({ jonte: 'zurNot', tarek: 'ja', ida: 'ja', leonie: 'ja' }),
        },
      ],
      kommentare: [],
    },
    {
      art: 'ausflug',
      id: 'huette',
      titel: 'Hütte im Harz',
      ort: 'Harz',
      kartenlink: 'https://www.google.com/maps/search/?api=1&query=Harz',
      notiz: 'Selbstversorgerhütte mit Ofen, sechs Betten.',
      organisator: 'ida',
      antworten: {},
      zeitraeume: [
        {
          id: 'h1',
          ...wochenende(9),
          stimmen: stimmen({
            merle: 'ja',
            ida: 'ja',
            bosse: 'ja',
            leonie: 'ja',
            tarek: 'nein',
          }),
        },
        {
          id: 'h2',
          ...wochenende(11),
          stimmen: stimmen({
            merle: 'ja',
            ida: 'ja',
            bosse: 'zurNot',
            leonie: 'zurNot',
            tarek: 'ja',
          }),
        },
        {
          id: 'h3',
          ...wochenende(12, 4),
          stimmen: stimmen({ merle: 'nein', ida: 'ja', bosse: 'zurNot', leonie: 'nein' }),
        },
      ],
      kommentare: [
        { id: 'k3', von: 'bosse', text: 'Ich kann fahren.', zeit: zeitIso(tag(-1, 22, 40)) },
        { id: 'k4', von: 'merle', text: 'Gibt es dort Strom?', zeit: zeitIso(tag(-1, 22, 44)) },
        { id: 'k5', von: 'ida', text: 'Ja, aber kein Netz.', zeit: zeitIso(tag(-1, 22, 50)) },
      ],
    },
    {
      art: 'ausflug',
      id: 'lahn',
      titel: 'Kanutour auf der Lahn',
      ort: 'Lahn',
      kartenlink: 'https://www.google.com/maps/search/?api=1&query=Lahn',
      organisator: 'tarek',
      festgelegt: 'l1',
      antworten: {},
      zeitraeume: [
        {
          id: 'l1',
          ...wochenende(23),
          stimmen: stimmen({
            jonte: 'ja',
            merle: 'ja',
            tarek: 'ja',
            ida: 'zurNot',
            bosse: 'nein',
          }),
        },
      ],
      kommentare: [],
    },
  ];

  const n = (
    id: string,
    von: string,
    zeit: Date,
    rest: Partial<Omit<Nachricht, 'id' | 'von' | 'zeit'>>,
  ): Nachricht => ({ id, von, zeit: zeitIso(zeit), reaktionen: {}, ...rest });

  const nachrichten: Nachricht[] = [
    n('n1', 'bosse', tag(-2, 20, 12), { terminId: 'bouldern' }),
    n('n2', 'bosse', tag(-2, 20, 13), {
      text: 'Wer hat Lust? Die Halle hat neue Routen geschraubt.',
    }),
    n('n3', 'jonte', tag(-2, 20, 31), {
      text: 'Bin dabei, ich brauche aber Leihschuhe.',
      reaktionen: { '👍': ['bosse'] },
    }),
    n('n3b', 'tarek', tag(-1, 12, 10), { terminId: 'spiele' }),
    n('n3c', 'merle', tag(-1, 16, 45), { ausgabeId: 'a4' }),
    n('n4', 'merle', tag(-1, 17, 40), { terminId: 'kochen' }),
    n('n5', 'merle', tag(-1, 17, 42), {
      text: 'Probelauf von gestern Abend:',
      foto: { src: topf, alt: 'Ein dampfender Topf auf dem Herd', breite: 640, hoehe: 420 },
      reaktionen: { '😍': ['tarek', 'ida', 'bosse'] },
    }),
    n('n6', 'tarek', tag(-1, 17, 55), { text: 'Reicht das für sechs?', antwortAuf: 'n5' }),
    n('n7', 'merle', tag(-1, 17, 56), {
      text: 'Reicht für zehn.',
      reaktionen: { '😂': ['tarek', 'jonte'] },
    }),
    n('n8', 'jonte', tag(-1, 21, 3), { text: 'Ich sage morgen Bescheid.' }),
    n('n9', 'ida', tag(-1, 22, 14), { terminId: 'huette' }),
    n('n10', 'ida', tag(-1, 22, 15), {
      text: 'So sieht es dort aus. Stimmt bitte bis Sonntag ab, sonst ist die Hütte weg.',
      foto: { src: huette, alt: 'Eine Hütte am Waldrand vor Bergen', breite: 640, hoehe: 420 },
      reaktionen: { '❤️': ['merle', 'leonie'] },
    }),
    n('n11', 'leonie', tag(-1, 22, 21), { text: 'Oh, mit Ofen!' }),
    n('n12', 'bosse', tag(-1, 22, 38), {
      text: 'Mir passt der mittlere zur Not auch, dann muss Tarek nicht absagen.',
      antwortAuf: 'n10',
    }),
  ];

  const ausgaben: Ausgabe[] = [
    {
      id: 'a1',
      titel: 'Kanus und Zeltplatz',
      betrag: 33000,
      bezahltVon: 'tarek',
      fuer: ['jonte', 'merle', 'tarek', 'ida'],
      terminId: 'lahn',
      eingetragenVon: 'tarek',
      zeit: zeitIso(tag(-9, 18, 20)),
    },
    {
      id: 'a2',
      titel: 'Geschenk für Merle',
      betrag: 7500,
      bezahltVon: 'jonte',
      fuer: ['jonte', 'ida', 'leonie'],
      eingetragenVon: 'jonte',
      zeit: zeitIso(tag(-6, 12, 5)),
    },
    {
      id: 'a3',
      titel: 'Taxi nach Hause',
      betrag: 1800,
      bezahltVon: 'ida',
      fuer: ['jonte', 'ida'],
      eingetragenVon: 'ida',
      zeit: zeitIso(tag(-4, 1, 10)),
    },
    {
      id: 'a4',
      titel: 'Einkauf fürs Curry',
      betrag: 2840,
      bezahltVon: 'merle',
      fuer: ['merle', 'tarek', 'bosse'],
      terminId: 'kochen',
      eingetragenVon: 'merle',
      zeit: zeitIso(tag(-1, 16, 45)),
    },
  ];
  const zahlungen: Zahlung[] = [
    {
      id: 'z1',
      art: 'paypal',
      von: 'leonie',
      an: 'jonte',
      betrag: 2500,
      eingetragenVon: 'jonte',
      zeit: zeitIso(tag(-3, 9, 30)),
    },
  ];

  return {
    termine,
    ausgaben,
    zahlungen,
    nachrichten,
    /** Nachrichten, die ein Mitglied nur für sich gelöscht hat. */
    versteckt: {} as Record<string, string[]>,
    gelesenBis: {
      jonte: 'n8',
      merle: 'n11',
      tarek: 'n7',
      ida: 'n12',
      bosse: 'n12',
      leonie: 'n11',
    } as Record<string, string>,
  };
}
