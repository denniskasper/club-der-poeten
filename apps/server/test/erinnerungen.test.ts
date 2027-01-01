import { randomUUID } from 'node:crypto';
import {
  stelleDerAusgabe,
  type Ich,
  type Pushnachricht,
  type Schluesselring,
} from '@cdp/regeln/schnittstelle';
import { neuerAusweis, neuesPaar, oeffentlicherTeil } from '@cdp/regeln/schluesselwechsel';
import type { Stimme, Termin } from '@cdp/regeln/typen';
import { neuerSchluessel, verschluessle } from '@cdp/regeln/verschluesselung';
import { Client as Pg } from 'pg';
import { expect, it } from 'vitest';
import { geraet, testserver, type Client } from './hilfe.ts';

const json = async <T>(antwort: Promise<Response>) => (await (await antwort).json()) as T;
const klappt = async (antwort: Promise<Response>) => expect((await antwort).ok).toBe(true);

type Name = 'merle' | 'tarek' | 'ida';
type Server = Pick<Awaited<ReturnType<typeof testserver>>, 'sende' | 'hole'>;

/** Stellt die Uhr. Danach ist verschickt, was bis dahin fällig war. */
const stelle = (server: Server, zeit: string) =>
  klappt(server.sende('PUT', '/api/test/uhr', { zeit }));

/** Merle, Tarek und Ida haben Push eingeschaltet. Es ist Donnerstag, der 1. Mai, 12 Uhr. */
async function gruppe() {
  const server = await testserver();
  const wer = {
    merle: await server.mitglied('Merle'),
    tarek: await server.mitglied('Tarek'),
    ida: await server.mitglied('Ida'),
  };
  const endpunkte = new Map<string, string>();
  const schalteEin = async (name: string, client: Client) => {
    const empfaenger = geraet();
    await klappt(client.sende('PUT', '/api/push', empfaenger));
    endpunkte.set(name, empfaenger.endpunkt);
  };
  for (const [name, client] of Object.entries(wer)) await schalteEin(name, client);

  const gesehen = new Map<string, number>();
  /** Was seit dem letzten Mal ankam, je Mitglied. Wer nichts bekam, fehlt. */
  const neu = async () => {
    const alle: Record<string, Pushnachricht[]> = {};
    for (const [name, endpunkt] of endpunkte) {
      const liegen = await json<Pushnachricht[]>(
        server.hole(`/api/test/push?an=${encodeURIComponent(endpunkt)}`),
      );
      const neue = liegen.slice(gesehen.get(name) ?? 0);
      gesehen.set(name, liegen.length);
      if (neue.length) alle[name] = neue;
    }
    return alle;
  };
  const stelleUhr = (zeit: string) => stelle(server, zeit);
  /** Stellt die Uhr und gibt zurück, woran danach wen erinnert wurde. */
  const um = async (zeit: string) => {
    await neu();
    await stelleUhr(zeit);
    return neu();
  };
  await stelleUhr('2031-05-01T12:00:00+02:00');

  const lies = async (id: string) =>
    (await json<Termin[]>(wer.merle.hole('/api/termine'))).find((t) => t.id === id)!;
  /** Merle stellt Zeiträume zur Wahl und hat damit selbst abgestimmt. */
  const ausflug = async (...zeitraeume: { von: string; bis: string }[]) => {
    const id = randomUUID();
    const see = { id, art: 'ausflug', titel: 'Wochenende am See', zeitraeume };
    await klappt(wer.merle.sende('POST', '/api/termine', see));
    return id;
  };
  const treffen = async (tag: string, uhrzeit = '18:00') => {
    const id = randomUUID();
    const pizza = { id, titel: 'Pizza essen', tag, uhrzeit };
    await klappt(wer.merle.sende('POST', '/api/termine', pizza));
    return id;
  };
  /** Stimmt für alle Zeiträume ab, zu denen noch nichts gesagt ist. */
  const stimme = async (name: Name, id: string, stimme: Stimme = 'ja') => {
    const ich = (await json<Ich>(wer[name].hole('/api/ich'))).id;
    for (const z of (await lies(id)).zeitraeume)
      if (!z.stimmen[ich])
        await klappt(
          wer[name].sende('PUT', `/api/termine/${id}/zeitraeume/${z.id}/stimme`, { stimme }),
        );
  };
  const antworte = (name: Name, id: string) =>
    klappt(wer[name].sende('PUT', `/api/termine/${id}/antwort`, { antwort: 'nichtDabei' }));
  const schlageVor = (name: Name, id: string, zeitraum: { von: string; bis: string }) =>
    klappt(wer[name].sende('POST', `/api/termine/${id}/zeitraeume`, { zeitraeume: [zeitraum] }));
  const legeFest = async (name: Name, id: string, zeitraum?: string) =>
    (
      await wer[name].sende('POST', `/api/termine/${id}/festlegung`, {
        zeitraum: zeitraum ?? (await lies(id)).zeitraeume[0]!.id,
      })
    ).status;
  return {
    ...server,
    ...wer,
    schalteEin,
    neu,
    um,
    stelleUhr,
    lies,
    ausflug,
    treffen,
    stimme,
    antworte,
    schlageVor,
    legeFest,
  };
}

const JUNI = { von: '2031-06-06', bis: '2031-06-08' };
const JULI = { von: '2031-07-04', bis: '2031-07-06' };
const zum = (id: string) => ({ pfad: `/termin/${id}`, gruppe: `termin/${id}` });
/** Wem nur noch die Stimme zum Ausflug fehlt. */
const STIMME_FEHLT = (id: string) => [
  { titel: 'Deine Antwort fehlt noch', text: 'Wochenende am See', ...zum(id) },
];
const ANTWORT_FEHLT = (id: string, datum: string) => [
  { titel: 'Deine Antwort fehlt noch', text: `Pizza essen: ${datum}`, ...zum(id) },
];
const FESTLEGEN = (id: string) => [
  {
    titel: 'Alle haben abgestimmt',
    text: 'Wochenende am See: Leg jetzt einen Zeitraum fest.',
    ...zum(id),
  },
];

it('erinnert nach drei Tagen einmal an eine fehlende Stimme, und nur wen sie fehlt', async () => {
  const { ausflug, stimme, um } = await gruppe();
  const id = await ausflug(JUNI, JULI);
  await stimme('tarek', id, 'nein');
  expect(await um('2031-05-04T11:59:00+02:00')).toEqual({});
  expect(await um('2031-05-04T12:01:00+02:00')).toEqual({ ida: STIMME_FEHLT(id) });
  expect(await um('2031-05-04T12:02:00+02:00')).toEqual({});
  expect(await um('2031-05-20T12:00:00+02:00')).toEqual({});
});

it('erinnert an einen später vorgeschlagenen Zeitraum erst drei Tage danach', async () => {
  const { ausflug, stimme, schlageVor, um, stelleUhr, mitglied, schalteEin, neu } = await gruppe();
  const id = await ausflug(JUNI);
  await stelleUhr('2031-05-03T12:00:00+02:00');
  // Ab hier fehlen allen außer Ida Stimmen für den Juli, Tarek weiterhin auch die für den Juni.
  await schlageVor('ida', id, JULI);
  await stimme('ida', id);
  expect(await um('2031-05-04T12:01:00+02:00')).toEqual({ tarek: STIMME_FEHLT(id) });
  // Wer neu dazukommt, hat auch erst einmal drei Tage Zeit.
  const jonas = await mitglied('Jonas');
  await schalteEin('jonas', jonas);
  await neu();
  expect(await um('2031-05-06T11:59:00+02:00')).toEqual({});
  // Tarek wurde in dieser Abstimmung schon erinnert.
  expect(await um('2031-05-06T12:01:00+02:00')).toEqual({ merle: STIMME_FEHLT(id) });
  expect(await um('2031-05-07T12:03:00+02:00')).toEqual({ jonas: STIMME_FEHLT(id) });
});

it('erinnert bei feststehendem Datum nach drei Tagen und am Morgen des Tages davor', async () => {
  const { treffen, antworte, um } = await gruppe();
  const id = await treffen('2031-05-10');
  await antworte('merle', id);
  const fehlt = ANTWORT_FEHLT(id, 'Sa 10. Mai um 18:00');
  expect(await um('2031-05-04T11:59:00+02:00')).toEqual({});
  expect(await um('2031-05-04T12:01:00+02:00')).toEqual({ tarek: fehlt, ida: fehlt });
  await antworte('ida', id);
  expect(await um('2031-05-08T20:59:00+02:00')).toEqual({});
  expect(await um('2031-05-09T08:59:00+02:00')).toEqual({});
  expect(await um('2031-05-09T09:00:00+02:00')).toEqual({ tarek: fehlt });
  expect(await um('2031-05-09T15:00:00+02:00')).toEqual({});
  expect(await um('2031-05-10T10:00:00+02:00')).toEqual({});
});

it('schickt nur eine Nachricht, wenn beide Erinnerungen zugleich fällig werden', async () => {
  const { treffen, antworte, um, stelleUhr } = await gruppe();
  // Drei Tage später ist es zehn Uhr abends, der Tag davor beginnt zwei Stunden danach.
  await stelleUhr('2031-05-01T22:00:00+02:00');
  const id = await treffen('2031-05-06');
  await antworte('merle', id);
  await antworte('ida', id);
  expect(await um('2031-05-04T23:00:00+02:00')).toEqual({});
  const fehlt = ANTWORT_FEHLT(id, 'Di 6. Mai um 18:00');
  expect(await um('2031-05-05T09:00:00+02:00')).toEqual({ tarek: fehlt });
  expect(await um('2031-05-05T12:00:00+02:00')).toEqual({});
});

it('drängt am Tag davor nicht, wenn das Treffen gerade erst angelegt ist', async () => {
  const { treffen, um } = await gruppe();
  const id = await treffen('2031-05-02');
  expect(await um('2031-05-01T14:59:00+02:00')).toEqual({});
  const fehlt = ANTWORT_FEHLT(id, 'Fr 2. Mai um 18:00');
  expect(await um('2031-05-01T15:01:00+02:00')).toEqual({
    merle: fehlt,
    tarek: fehlt,
    ida: fehlt,
  });
});

it('erinnert nur einmal, wenn die drei Tage erst am Tag davor um sind', async () => {
  const { treffen, antworte, um } = await gruppe();
  const id = await treffen('2031-05-05');
  await antworte('merle', id);
  await antworte('ida', id);
  const fehlt = ANTWORT_FEHLT(id, 'Mo 5. Mai um 18:00');
  expect(await um('2031-05-04T09:00:00+02:00')).toEqual({ tarek: fehlt });
  expect(await um('2031-05-04T12:01:00+02:00')).toEqual({});
  expect(await um('2031-05-05T09:00:00+02:00')).toEqual({});
});

it('holt am Morgen nach, was am Tag davor erst nachts fällig wurde', async () => {
  const { treffen, antworte, um, stelleUhr } = await gruppe();
  await stelleUhr('2031-05-01T18:30:00+02:00');
  const id = await treffen('2031-05-02');
  await antworte('merle', id);
  await antworte('ida', id);
  expect(await um('2031-05-01T20:59:00+02:00')).toEqual({});
  expect(await um('2031-05-01T21:31:00+02:00')).toEqual({});
  const fehlt = ANTWORT_FEHLT(id, 'Fr 2. Mai um 18:00');
  expect(await um('2031-05-02T09:00:00+02:00')).toEqual({ tarek: fehlt });
  expect(await um('2031-05-02T12:00:00+02:00')).toEqual({});
  // Wer erst am selben Tag gefragt wird, hatte keinen Tag davor.
  await treffen('2031-05-02', '20:00');
  expect(await um('2031-05-02T16:00:00+02:00')).toEqual({});
});

it('erinnert nach einer Änderung des Datums neu und an Vergangenes gar nicht', async () => {
  const { treffen, antworte, merle, um, stelleUhr } = await gruppe();
  const id = await treffen('2031-05-10');
  for (const name of ['merle', 'tarek', 'ida'] as const) await antworte(name, id);
  await stelleUhr('2031-05-09T12:00:00+02:00');
  const datum = { von: '2031-05-20', bis: '2031-05-20', uhrzeit: '19:00' };
  await klappt(merle.sende('PUT', `/api/termine/${id}`, { datum }));
  await antworte('merle', id);
  await antworte('ida', id);
  expect(await um('2031-05-12T11:59:00+02:00')).toEqual({});
  const fehlt = ANTWORT_FEHLT(id, 'Di 20. Mai um 19:00');
  expect(await um('2031-05-12T12:01:00+02:00')).toEqual({ tarek: fehlt });

  const gestern = await treffen('2031-05-13');
  await antworte('merle', gestern);
  expect(await um('2031-05-15T12:02:00+02:00')).toEqual({});
});

it('erinnert nach dem Festlegen an die fehlende Zu- oder Absage', async () => {
  const { ausflug, stimme, legeFest, um, stelleUhr } = await gruppe();
  const id = await ausflug(JUNI);
  await stimme('tarek', id);
  await stelleUhr('2031-05-02T12:00:00+02:00');
  expect(await legeFest('merle', id)).toBe(204);
  // Die Abstimmung ist vorbei, an die Stimme erinnert niemand mehr.
  expect(await um('2031-05-05T11:59:00+02:00')).toEqual({});
  const fehlt = [
    {
      titel: 'Deine Antwort fehlt noch',
      text: 'Wochenende am See: Fr 6. bis So 8. Juni',
      ...zum(id),
    },
  ];
  expect(await um('2031-05-05T12:01:00+02:00')).toEqual({ ida: fehlt });
  expect(await um('2031-06-05T09:00:00+02:00')).toEqual({ ida: fehlt });
});

it('erinnert nur den Organisator ans Festlegen, sobald alle abgestimmt haben', async () => {
  const { ausflug, stimme, schlageVor, um, lies, tarek } = await gruppe();
  const id = await ausflug(JUNI, JULI);
  await stimme('tarek', id);
  expect(await um('2031-05-01T13:00:00+02:00')).toEqual({});
  expect(await lies(id)).not.toHaveProperty('erinnertAm');
  await stimme('ida', id, 'nein');
  const naechste = await tarek.hoereZu();
  expect(await um('2031-05-01T14:00:00+02:00')).toEqual({ merle: FESTLEGEN(id) });
  // Offene Apps erfahren, ab wann alle festlegen dürfen.
  expect(await naechste()).toEqual({ art: 'aenderung', bereich: 'termine' });
  expect((await lies(id)).erinnertAm).toMatch(/^2031-05-01T12:00:/);
  expect(await um('2031-05-01T14:30:00+02:00')).toEqual({});
  // Auch wenn danach noch ein Zeitraum dazukommt, bleibt es bei einer.
  const august = { von: '2031-08-01', bis: '2031-08-03' };
  await schlageVor('ida', id, august);
  for (const name of ['merle', 'tarek'] as const) await stimme(name, id);
  expect(await um('2031-05-01T15:00:00+02:00')).toEqual({});
});

it('erinnert niemanden ans Festlegen, der allein in der Gruppe ist', async () => {
  const server = await testserver();
  const merle = await server.mitglied('Merle');
  const empfaenger = geraet();
  await klappt(merle.sende('PUT', '/api/push', empfaenger));
  await stelle(server, '2031-05-01T12:00:00+02:00');
  const see = { id: randomUUID(), art: 'ausflug', titel: 'See', zeitraeume: [JUNI] };
  await klappt(merle.sende('POST', '/api/termine', see));
  await stelle(server, '2031-05-01T13:00:00+02:00');
  const an = encodeURIComponent(empfaenger.endpunkt);
  expect(await json(server.hole(`/api/test/push?an=${an}`))).toEqual([]);
});

it('lässt drei Tage nach dieser Erinnerung alle festlegen', async () => {
  const { ausflug, stimme, legeFest, stelleUhr } = await gruppe();
  const id = await ausflug(JUNI);
  await stimme('tarek', id);
  await stimme('ida', id);
  // Nachts stimmte die Letzte ab. Die Erinnerung und mit ihr die Frist kommen erst am Morgen.
  await stelleUhr('2031-05-02T02:00:00+02:00');
  await stelleUhr('2031-05-02T09:30:00+02:00');
  await stelleUhr('2031-05-05T09:29:00+02:00');
  expect(await legeFest('tarek', id)).toBe(403);
  await stelleUhr('2031-05-05T09:31:00+02:00');
  expect(await legeFest('tarek', id)).toBe(204);
});

it('lässt nach einer Woche alle festlegen, wenn die Erinnerung erst spät kam', async () => {
  const { ausflug, stimme, legeFest, stelleUhr } = await gruppe();
  const id = await ausflug(JUNI);
  await stelleUhr('2031-05-07T12:00:00+02:00');
  await stimme('tarek', id);
  await stimme('ida', id);
  await stelleUhr('2031-05-08T11:59:00+02:00');
  expect(await legeFest('tarek', id)).toBe(403);
  await stelleUhr('2031-05-08T12:01:00+02:00');
  expect(await legeFest('tarek', id)).toBe(204);
});

it('beginnt nach dem Öffnen der Abstimmung von vorn', async () => {
  const { ausflug, stimme, legeFest, lies, merle, um, stelleUhr } = await gruppe();
  const id = await ausflug(JUNI);
  await stimme('tarek', id);
  await stimme('ida', id);
  expect(await um('2031-05-01T13:00:00+02:00')).toEqual({ merle: FESTLEGEN(id) });
  const [juni] = (await lies(id)).zeitraeume;
  expect(await legeFest('merle', id)).toBe(204);
  await stelleUhr('2031-05-05T12:00:00+02:00');
  await klappt(merle.sende('POST', `/api/termine/${id}/oeffnung`));
  // Die alte Erinnerung ist vier Tage her, gilt aber nicht mehr.
  expect(await lies(id)).not.toHaveProperty('erinnertAm');
  expect(await legeFest('tarek', id, juni!.id)).toBe(403);
  expect(await um('2031-05-05T13:00:00+02:00')).toEqual({ merle: FESTLEGEN(id) });
  await stelleUhr('2031-05-08T13:01:00+02:00');
  expect(await legeFest('tarek', id, juni!.id)).toBe(204);
});

it('lässt weg, was sich vorher erledigt hat', async () => {
  const { ausflug, treffen, stimme, antworte, legeFest, merle, um, stelleUhr } = await gruppe();
  const abgestimmt = await ausflug(JUNI);
  const abgesagt = await ausflug(JUNI);
  const beantwortet = await treffen('2031-05-10');
  const faelltAus = await treffen('2031-05-10');
  await stelleUhr('2031-05-04T08:00:00+02:00');
  // Alle haben abgestimmt, aber bis zum Morgen steht der Zeitraum schon fest.
  await stimme('tarek', abgestimmt);
  await stimme('ida', abgestimmt);
  expect(await legeFest('merle', abgestimmt)).toBe(204);
  for (const name of ['merle', 'tarek', 'ida'] as const) await antworte(name, beantwortet);
  for (const id of [abgesagt, faelltAus])
    await klappt(merle.sende('POST', `/api/termine/${id}/absage`));
  for (const zeit of ['04T13', '09T09', '09T15'])
    expect(await um(`2031-05-${zeit}:00:00+02:00`)).toEqual({});
});

it('erinnert nachts nicht, sondern am Morgen, in der Zeit der Gruppe', async () => {
  const { ausflug, stimme, stelleUhr, um } = await gruppe();
  await stelleUhr('2031-05-01T20:58:00+02:00');
  const id = await ausflug(JUNI);
  await stimme('tarek', id);
  for (const nacht of ['04T21:00', '04T23:59', '05T03:00', '05T08:59'])
    expect(await um(`2031-05-${nacht}:00+02:00`), nacht).toEqual({});
  expect(await um('2031-05-05T09:00:00+02:00')).toEqual({ ida: STIMME_FEHLT(id) });

  // Im Winter geht die Gruppe eine Stunde anders als im Sommer.
  await stelleUhr('2031-11-02T02:00:00+01:00');
  const winter = await ausflug({ von: '2031-12-05', bis: '2031-12-07' });
  await stimme('tarek', winter);
  await stimme('ida', winter);
  expect(await um('2031-11-03T08:59:00+01:00')).toEqual({});
  expect(await um('2031-11-03T09:00:00+01:00')).toEqual({ merle: FESTLEGEN(winter) });
});

it('übersteht einen Neustart, und auch zwei Server erinnern nur einmal', async () => {
  const { datenbank, ausflug, stimme, um, merle, tarek, ida } = await gruppe();
  const id = await ausflug(JUNI);
  expect(await um('2031-05-04T12:01:00+02:00')).toEqual({
    tarek: STIMME_FEHLT(id),
    ida: STIMME_FEHLT(id),
  });
  // Diese wird erst fällig, wenn der nächste Server läuft.
  const zweiter = await ausflug(JULI);
  await stimme('tarek', zweiter);
  const wieder = await testserver({ DATABASE_URL: datenbank.url });
  const bei = async (client: Client) => {
    const { endpunkt } = await json<{ endpunkt: string }>(client.hole('/api/push'));
    return json<unknown[]>(wieder.hole(`/api/test/push?an=${encodeURIComponent(endpunkt)}`));
  };
  await stelle(wieder, '2031-05-07T12:02:00+02:00');
  expect(await bei(ida)).toEqual(STIMME_FEHLT(zweiter));
  expect(await bei(tarek)).toEqual([]);
  expect(await um('2031-05-07T12:03:00+02:00')).toEqual({});

  // Beide prüfen im selben Moment.
  for (let i = 0; i < 5; i++) {
    const noch = await ausflug(JUNI);
    await stimme('tarek', noch);
    await stimme('ida', noch);
  }
  const vorher = (await bei(merle)).length;
  const [hier] = await Promise.all([
    um('2031-05-07T12:04:00+02:00'),
    stelle(wieder, '2031-05-07T12:04:00+02:00'),
  ]);
  const dort = (await bei(merle)).length - vorher;
  expect((hier.merle?.length ?? 0) + dort).toBe(5);
});

/** Tarek schuldet Merle 10 €. `zahle` trägt ein, dass er sie ihr gegeben hat. */
async function mitSchuld(server: Awaited<ReturnType<typeof gruppe>>) {
  const { merle, tarek } = server;
  const schluessel = neuerSchluessel(1);
  const { version, kennung } = schluessel;
  await klappt(merle.sende('POST', '/api/schluessel', { version, kennung }));
  const [vonMerle, vonTarek] = await Promise.all(
    [merle, tarek].map(async (client) => (await json<Ich>(client.hole('/api/ich'))).id),
  );
  const ausgabe = randomUUID();
  const inhalt = await verschluessle(schluessel, stelleDerAusgabe(ausgabe, vonMerle!), {
    titel: 'Hotel',
  });
  const fuer = [vonMerle, vonTarek];
  await klappt(
    merle.sende('POST', '/api/ausgaben', {
      id: ausgabe,
      inhalt,
      betrag: 2000,
      bezahltVon: vonMerle,
      fuer,
    }),
  );
  const zahle = async () => {
    const id = randomUUID();
    await klappt(
      tarek.sende('POST', '/api/zahlungen', {
        id,
        von: vonTarek,
        an: vonMerle,
        betrag: 1000,
        art: 'bar',
      }),
    );
    return id;
  };
  const tu = (client: Client, id: string, aktion: string) =>
    klappt(client.sende('POST', `/api/zahlungen/${id}/aktion`, { aktion }));
  return { zahle, tu, schluessel };
}

const FRAGE = (id: string) => [
  {
    titel: 'Zahlung von Tarek',
    text: 'Ist das Geld inzwischen da?',
    pfad: `/geld#${id}`,
    gruppe: `zahlung/${id}`,
  },
];

it('fragt den Empfänger zwei Tage nach „Noch nicht da“ einmal wieder', async () => {
  const server = await gruppe();
  const { merle, tarek, um, neu, stelleUhr } = server;
  const { zahle, tu: handle } = await mitSchuld(server);
  let id = await zahle();
  const tu = (client: Client, aktion: string) => handle(client, id, aktion);

  // Ohne „Noch nicht da“ bleibt es bei der ersten Nachricht.
  expect(await um('2031-05-05T12:00:00+02:00')).toEqual({});
  await tu(merle, 'nochNichtDa');
  expect(await um('2031-05-07T11:59:00+02:00')).toEqual({});
  expect(await um('2031-05-07T12:01:00+02:00')).toEqual({ merle: FRAGE(id) });
  expect(await um('2031-05-08T12:00:00+02:00')).toEqual({});

  // Jedes „Noch nicht da“ zählt neu. Abends gesagt, kommt die Frage erst am Morgen.
  await stelleUhr('2031-05-08T21:30:00+02:00');
  await tu(merle, 'nochNichtDa');
  expect(await um('2031-05-10T21:31:00+02:00')).toEqual({});
  expect(await um('2031-05-11T09:00:00+02:00')).toEqual({ merle: FRAGE(id) });

  // Ist sie vorher geklärt, kommt nichts mehr.
  await tu(merle, 'nochNichtDa');
  await tu(merle, 'nichtsBekommen');
  expect(await um('2031-05-14T12:00:00+02:00')).toEqual({});
  await tu(tarek, 'nochEinmalFragen');
  await neu();
  await tu(merle, 'nochNichtDa');
  await tu(tarek, 'zurueckziehen');
  expect(await um('2031-05-17T12:00:00+02:00')).toEqual({});
  id = await zahle();
  await tu(merle, 'nochNichtDa');
  await tu(merle, 'bestaetigen');
  expect(await um('2031-05-20T12:00:00+02:00')).toEqual({});
});

const verlasse = (client: Client) => klappt(client.sende('DELETE', '/api/ich'));

/**
 * Für wen der Server eine Erinnerung vermerkt hat. Ohne Sitzung käme bei Ausgeschiedenen ohnehin
 * keine an, und der Test sähe nicht, dass der Server sie noch erinnern wollte.
 */
async function vermerkte(url: string) {
  const pg = new Pg({ connectionString: url });
  await pg.connect();
  const { rows } = await pg.query<{ name: string }>(
    'SELECT name FROM erinnerungen JOIN mitglieder ON id = mitglied ORDER BY name',
  );
  await pg.end();
  return rows.map((r) => r.name);
}

it('erinnert Ausgeschiedene weder an ihre Stimme noch an ihre Antwort', async () => {
  const { ausflug, treffen, antworte, um, tarek, datenbank } = await gruppe();
  const see = await ausflug(JUNI);
  const pizza = await treffen('2031-05-20');
  await antworte('merle', pizza);
  await verlasse(tarek);
  const { ida, ...andere } = await um('2031-05-04T12:01:00+02:00');
  expect(andere).toEqual({});
  expect(ida).toHaveLength(2);
  expect(ida).toEqual(
    expect.arrayContaining([...STIMME_FEHLT(see), ...ANTWORT_FEHLT(pizza, 'Di 20. Mai um 18:00')]),
  );
  expect(await vermerkte(datenbank.url)).toEqual(['Ida', 'Ida']);
});

it('wartet beim Festlegen nicht auf die Stimme von Ausgeschiedenen', async () => {
  const { ausflug, stimme, um, legeFest, stelleUhr, ida } = await gruppe();
  const id = await ausflug(JUNI);
  await stimme('tarek', id);
  expect(await um('2031-05-01T13:00:00+02:00')).toEqual({});
  await verlasse(ida);
  expect(await um('2031-05-01T14:00:00+02:00')).toEqual({ merle: FESTLEGEN(id) });
  // Der Organisator ist noch da. Für die anderen gilt weiter die Frist.
  expect(await legeFest('tarek', id)).toBe(403);
  await stelleUhr('2031-05-04T14:01:00+02:00');
  expect(await legeFest('tarek', id)).toBe(204);
});

it('erinnert alle Verbliebenen ans Festlegen, wenn der Organisator gegangen ist', async () => {
  const { ausflug, stimme, um, lies, legeFest, merle, datenbank } = await gruppe();
  const id = await ausflug(JUNI);
  const [juni] = (await lies(id)).zeitraeume;
  await stimme('tarek', id);
  await stimme('ida', id);
  await verlasse(merle);
  expect(await um('2031-05-01T14:00:00+02:00')).toEqual({
    tarek: FESTLEGEN(id),
    ida: FESTLEGEN(id),
  });
  expect(await um('2031-05-01T14:30:00+02:00')).toEqual({});
  expect(await vermerkte(datenbank.url)).toEqual(['Ida', 'Tarek']);
  expect(await legeFest('tarek', id, juni!.id)).toBe(204);
});

it('erinnert die Verbliebenen auch, wenn der Organisator seine Erinnerung noch bekam', async () => {
  const { ausflug, stimme, um, merle, ida } = await gruppe();
  const id = await ausflug(JUNI);
  await stimme('tarek', id);
  await stimme('ida', id);
  expect(await um('2031-05-01T13:00:00+02:00')).toEqual({ merle: FESTLEGEN(id) });
  await verlasse(merle);
  await verlasse(ida);
  // Auch wer als Einziger übrig ist, hat über den Vorschlag eines anderen abgestimmt.
  expect(await um('2031-05-01T14:00:00+02:00')).toEqual({ tarek: FESTLEGEN(id) });
});

it('fragt Ausgeschiedene nicht nach einer Zahlung, Verbliebene schon', async () => {
  for (const geht of ['merle', 'tarek'] as const) {
    const server = await gruppe();
    const { merle, tarek, ida, um, datenbank } = server;
    const { zahle, tu, schluessel } = await mitSchuld(server);
    const id = await zahle();
    await tu(merle, id, 'nochNichtDa');
    // Ohne ein Gerät mit Zugang, das bleibt, darf niemand gehen.
    const { geraet: dieses } = await json<Schluesselring>(ida.hole('/api/schluessel'));
    const teil = await oeffentlicherTeil(await neuesPaar());
    const ausweis = await neuerAusweis(schluessel, dieses.id, teil);
    await klappt(ida.sende('PUT', '/api/schluessel/ausweis', ausweis));
    await verlasse({ merle, tarek }[geht]);
    // Der Empfänger kann dann allein bestätigen oder zurückziehen.
    const erwartet = geht === 'merle' ? {} : { merle: FRAGE(id) };
    expect(await um('2031-05-03T12:01:00+02:00'), geht).toEqual(erwartet);
    expect(await vermerkte(datenbank.url), geht).toEqual(geht === 'merle' ? [] : ['Merle']);
  }
});
