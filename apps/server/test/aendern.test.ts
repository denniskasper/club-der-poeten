import { randomUUID } from 'node:crypto';
import type { Ich } from '@cdp/regeln/schnittstelle';
import { rueckmeldungen } from '@cdp/regeln/termine';
import type { Mitglied, Termin } from '@cdp/regeln/typen';
import { expect, it } from 'vitest';
import { testserver, type Client } from './hilfe.ts';

const json = async <T>(antwort: Promise<Response>) => (await (await antwort).json()) as T;
const legeAn = (client: Client, inhalt: object) => client.sende('POST', '/api/termine', inhalt);
const lies = async (client: Client, id: string) =>
  (await json<Termin[]>(client.hole('/api/termine'))).find((t) => t.id === id)!;
const aendere = (client: Client, id: string, inhalt: object) =>
  client.sende('PUT', `/api/termine/${id}`, inhalt);
const oeffne = (client: Client, id: string) => client.sende('POST', `/api/termine/${id}/oeffnung`);
const antworte = (client: Client, id: string, inhalt: object) =>
  client.sende('PUT', `/api/termine/${id}/antwort`, inhalt);
const stimme = (client: Client, id: string, zeitraum: string, stimme: string) =>
  client.sende('PUT', `/api/termine/${id}/zeitraeume/${zeitraum}/stimme`, { stimme });
const legeFest = (client: Client, id: string, zeitraum: string) =>
  client.sende('POST', `/api/termine/${id}/festlegung`, { zeitraum });

const JUNI = { von: '2031-06-06', bis: '2031-06-08' };
const JULI = { von: '2031-07-04', bis: '2031-07-06' };
const AUGUST = { von: '2031-08-01', bis: '2031-08-03' };
const SAMSTAG = { von: '2031-05-10', bis: '2031-05-10', uhrzeit: '18:00' };
const SONNTAG = { von: '2031-05-11', bis: '2031-05-11', uhrzeit: '19:30' };
const AENDERUNG = { art: 'aenderung', bereich: 'termine' };

/**
 * Merle organisiert, Tarek ist auch dabei. Es gibt ein Treffen mit feststehendem Datum und einen
 * Ausflug zur Wahl, für den Tarek im Juni nicht kann.
 */
async function gruppe() {
  const server = await testserver();
  const merle = await server.mitglied('Merle');
  const tarek = await server.mitglied('Tarek');
  const leute: Mitglied[] = [
    await json<Ich>(merle.hole('/api/ich')),
    await json<Ich>(tarek.hole('/api/ich')),
  ];
  const stelleUhr = (zeit: string) => server.sende('PUT', '/api/test/uhr', { zeit });
  await stelleUhr('2031-05-01T10:00:00Z');
  const pizza = randomUUID();
  const see = randomUUID();
  await legeAn(merle, {
    id: pizza,
    titel: 'Pizza essen',
    tag: SAMSTAG.von,
    uhrzeit: SAMSTAG.uhrzeit,
    ort: 'Pizzeria am Eck',
    kartenlink: 'https://maps.app.goo.gl/abc123',
    notiz: 'Bringt Hunger mit',
  });
  await legeAn(merle, {
    id: see,
    art: 'ausflug',
    titel: 'Wochenende am See',
    zeitraeume: [JUNI, JULI],
  });
  const [juni, juli] = (await lies(merle, see)).zeitraeume.map((z) => z.id);
  await stimme(tarek, see, juni!, 'nein');
  /** Wessen Antwort zu einem feststehenden Datum fehlt. */
  const offen = async (id: string) =>
    rueckmeldungen(await lies(merle, id), leute).offen.map((m) => m.name);
  return {
    ...server,
    stelleUhr,
    merle,
    tarek,
    vonMerle: leute[0]!.id,
    vonTarek: leute[1]!.id,
    offen,
    pizza,
    see,
    juni: juni!,
    juli: juli!,
  };
}

const fest = (termin: Termin) => termin.zeitraeume.find((z) => z.id === termin.festgelegt);

it('ändert Titel, Ort, Kartenlink und Notiz, und die Antworten bleiben', async () => {
  const { merle, tarek, vonMerle, vonTarek, pizza, see, juni } = await gruppe();
  await antworte(merle, pizza, { antwort: 'dabei' });
  await antworte(tarek, pizza, { antwort: 'nichtDabei' });
  const vorher = await lies(tarek, pizza);
  const naechste = await tarek.hoereZu();
  const neu = {
    titel: 'Nudeln essen',
    ort: 'Trattoria am Park',
    kartenlink: 'https://maps.app.goo.gl/xyz789',
    notiz: 'Draußen',
  };
  expect((await aendere(merle, pizza, { ...neu, titel: ' Nudeln essen ' })).status).toBe(204);
  expect(await naechste()).toEqual(AENDERUNG);
  expect(await lies(tarek, pizza)).toEqual({ ...vorher, ...neu });
  expect(vorher.antworten).toEqual({ [vonMerle]: 'dabei', [vonTarek]: 'nichtDabei' });

  // Was fehlt, bleibt. So überschreibt ein Gerät nichts, was es gar nicht ändern wollte.
  expect((await aendere(merle, pizza, { notiz: 'Drinnen' })).status).toBe(204);
  expect((await aendere(merle, pizza, { titel: 'Nudeln' })).status).toBe(204);
  expect((await aendere(merle, pizza, {})).status).toBe(204);
  expect(await lies(tarek, pizza)).toEqual({
    ...vorher,
    ...neu,
    titel: 'Nudeln',
    notiz: 'Drinnen',
  });

  // `null` leert eine Angabe.
  const leer = { ort: null, kartenlink: null, notiz: null };
  expect((await aendere(merle, pizza, leer)).status).toBe(204);
  const ohne = await lies(tarek, pizza);
  for (const feld of Object.keys(leer)) expect(ohne).not.toHaveProperty(feld);
  expect(ohne.titel).toBe('Nudeln');
  expect(ohne.antworten).toEqual(vorher.antworten);

  // Auch während der Abstimmung, und die Stimmen bleiben.
  expect((await aendere(merle, see, { titel: 'Hütte am See' })).status).toBe(204);
  const huette = await lies(tarek, see);
  expect(huette.titel).toBe('Hütte am See');
  expect(huette.zeitraeume.find((z) => z.id === juni)!.stimmen).toEqual({
    [vonMerle]: 'ja',
    [vonTarek]: 'nein',
  });
});

it('fragt nach einer Änderung des Datums alle neu', async () => {
  const { merle, tarek, vonTarek, offen, pizza } = await gruppe();
  await antworte(merle, pizza, { antwort: 'dabei' });
  await antworte(tarek, pizza, { antwort: 'dabei' });
  expect(await offen(pizza)).toEqual([]);
  // Dasselbe Datum ist keine Änderung.
  const titel = 'Pizza essen';
  expect((await aendere(merle, pizza, { titel, datum: SAMSTAG })).status).toBe(204);
  expect(await offen(pizza)).toEqual([]);

  const alt = (await lies(tarek, pizza)).festgelegt;
  const naechste = await tarek.hoereZu();
  expect((await aendere(merle, pizza, { datum: SONNTAG })).status).toBe(204);
  expect(await naechste()).toEqual(AENDERUNG);
  expect(fest(await lies(tarek, pizza))).toMatchObject(SONNTAG);
  expect(await offen(pizza)).toEqual(['Merle', 'Tarek']);

  // Wer noch das alte Datum vor sich hat, sagt damit nicht für das neue zu.
  expect((await antworte(tarek, pizza, { antwort: 'dabei', zeitraum: alt })).status).toBe(409);
  expect(await offen(pizza)).toEqual(['Merle', 'Tarek']);
  const { festgelegt: neu } = await lies(tarek, pizza);
  expect((await antworte(tarek, pizza, { antwort: 'dabei', zeitraum: neu })).status).toBe(204);
  // Kam nur die Antwort nicht an, schickt das Gerät dieselbe Änderung noch einmal.
  expect((await aendere(merle, pizza, { titel, datum: SONNTAG })).status).toBe(204);
  expect((await lies(merle, pizza)).antworten).toEqual({ [vonTarek]: 'dabei' });
  // Schon die Uhrzeit gehört zum Datum.
  const spaeter = { ...SONNTAG, uhrzeit: '20:00' };
  expect((await aendere(merle, pizza, { titel, datum: spaeter })).status).toBe(204);
  expect(await offen(pizza)).toEqual(['Merle', 'Tarek']);
  // Das alte Datum stand nie zur Wahl und kommt auch nicht dazu.
  expect((await lies(merle, pizza)).zeitraeume).toHaveLength(1);
});

it('lässt nach einer Änderung des Datums auch keine Stimme als Antwort gelten', async () => {
  const { merle, tarek, vonMerle, vonTarek, offen, see, juni, juli } = await gruppe();
  await stimme(tarek, see, juli, 'ja');
  await legeFest(merle, see, juni);
  await antworte(tarek, see, { antwort: 'dabei' });
  const titel = 'Wochenende am See';
  // Über den Juli hat die Gruppe schon abgestimmt.
  expect((await aendere(merle, see, { titel, datum: JULI })).status).toBe(204);
  expect(fest(await lies(tarek, see))).toMatchObject(JULI);
  expect(await offen(see)).toEqual(['Merle', 'Tarek']);
  // Der August ist ganz neu.
  expect((await aendere(merle, see, { titel, datum: AUGUST })).status).toBe(204);
  expect(fest(await lies(tarek, see))).toMatchObject(AUGUST);
  expect(await offen(see)).toEqual(['Merle', 'Tarek']);

  // Nach dem Öffnen steht alles wieder zur Wahl, mit allen Stimmen.
  expect((await oeffne(merle, see)).status).toBe(204);
  expect((await lies(merle, see)).zeitraeume).toEqual([
    { id: juni, ...JUNI, stimmen: { [vonMerle]: 'ja', [vonTarek]: 'nein' } },
    { id: juli, ...JULI, stimmen: { [vonMerle]: 'ja', [vonTarek]: 'ja' } },
    { id: expect.any(String), ...AUGUST, stimmen: {} },
  ]);
});

it('stellt ein Datum, über das schon abgestimmt wurde, nach dem Öffnen nur einmal zur Wahl', async () => {
  const { merle, tarek, offen, see, juni } = await gruppe();
  const { zeitraeume } = await lies(merle, see);
  await legeFest(merle, see, juni);
  const titel = 'Wochenende am See';
  await aendere(merle, see, { titel, datum: JULI });
  // Zurück zum Juni: Auch dafür gilt weder die alte Stimme noch eine verspätete Antwort.
  await aendere(merle, see, { titel, datum: JUNI });
  expect(fest(await lies(tarek, see))).toMatchObject(JUNI);
  expect(await offen(see)).toEqual(['Merle', 'Tarek']);
  expect((await antworte(tarek, see, { antwort: 'dabei', zeitraum: juni })).status).toBe(409);

  await oeffne(merle, see);
  expect((await lies(merle, see)).zeitraeume).toEqual(zeitraeume);
  expect((await legeFest(merle, see, juni)).status).toBe(204);
});

it('öffnet die Abstimmung wieder: Stimmen bleiben, Zu- und Absagen verfallen', async () => {
  const { merle, tarek, vonMerle, vonTarek, see, juni, juli } = await gruppe();
  const vorher = await lies(merle, see);
  await legeFest(merle, see, juni);
  await antworte(tarek, see, { antwort: 'dabei' });
  const naechste = await tarek.hoereZu();
  expect((await oeffne(merle, see)).status).toBe(204);
  expect(await naechste()).toEqual(AENDERUNG);
  const offen = await lies(tarek, see);
  expect(offen).not.toHaveProperty('festgelegt');
  expect(offen.antworten).toEqual({});
  expect(offen.zeitraeume).toEqual(vorher.zeitraeume);
  expect(offen.zeitraeume[0]!.stimmen).toEqual({ [vonMerle]: 'ja', [vonTarek]: 'nein' });

  expect((await antworte(tarek, see, { antwort: 'dabei' })).status).toBe(409);
  expect((await stimme(tarek, see, juli, 'ja')).status).toBe(204);
  // Nach erneutem Festlegen gilt wieder die Stimme.
  expect((await legeFest(merle, see, juni)).status).toBe(204);
  expect(await lies(tarek, see)).toMatchObject({ festgelegt: juni, antworten: {} });
});

it('beginnt die Woche bis zum Festlegen durch alle beim Öffnen neu', async () => {
  const { stelleUhr, merle, tarek, see, juni } = await gruppe();
  await legeFest(merle, see, juni);
  await stelleUhr('2031-05-20T10:00:00Z');
  await oeffne(merle, see);
  const seit = (await lies(tarek, see)).abstimmungSeit;
  expect(seit).toMatch(/^2031-05-20T10:00:/);
  expect((await legeFest(tarek, see, juni)).status).toBe(403);
  await stelleUhr('2031-05-27T09:59:00Z');
  // Ist sie schon offen, fängt die Woche nicht noch einmal an.
  expect((await oeffne(merle, see)).status).toBe(204);
  expect((await lies(tarek, see)).abstimmungSeit).toBe(seit);
  expect((await legeFest(tarek, see, juni)).status).toBe(403);
  await stelleUhr('2031-05-27T10:01:00Z');
  expect((await legeFest(tarek, see, juni)).status).toBe(204);
});

it('lässt nur den Organisator ändern und öffnen', async () => {
  const { merle, tarek, pizza, see, juni, vonTarek, ...gast } = await gruppe();
  await legeFest(merle, see, juni);
  await antworte(tarek, pizza, { antwort: 'dabei' });
  const vorher = [await lies(merle, pizza), await lies(merle, see)];
  for (const [client, stand] of [[tarek, 403] as const, [gast, 401] as const]) {
    expect((await aendere(client, pizza, { titel: 'Nudeln' })).status).toBe(stand);
    expect((await aendere(client, pizza, { titel: 'x', datum: SONNTAG })).status).toBe(stand);
    expect((await oeffne(client, see)).status).toBe(stand);
  }
  expect([await lies(merle, pizza), await lies(merle, see)]).toEqual(vorher);
});

it('lehnt ab, was nicht zum Termin passt', async () => {
  const { merle, tarek, pizza, see, juni } = await gruppe();
  await antworte(tarek, pizza, { antwort: 'dabei' });
  const vorher = await lies(merle, pizza);
  const titel = 'Nudeln essen';
  for (const falsch of [
    { titel: null },
    { titel: ' ' },
    { titel: 'x'.repeat(101) },
    { titel, kartenlink: 'javascript:alert(1)' },
    { titel, organisator: randomUUID() },
    { titel, datum: JUNI },
    { titel, datum: { von: SONNTAG.von, bis: SONNTAG.bis } },
    { titel, datum: { ...SONNTAG, uhrzeit: '18:10' } },
    { titel, datum: { ...SONNTAG, von: '2031-02-30', bis: '2031-02-30' } },
  ])
    expect((await aendere(merle, pizza, falsch)).status, JSON.stringify(falsch)).toBe(400);
  expect(await lies(merle, pizza)).toEqual(vorher);

  // Solange abgestimmt wird, gibt es kein Datum zu ändern. Dann bleibt auch der Titel.
  expect((await aendere(merle, see, { titel, datum: AUGUST })).status).toBe(409);
  expect((await lies(merle, see)).titel).toBe('Wochenende am See');
  await legeFest(merle, see, juni);
  for (const datum of [SONNTAG, { von: '2031-06-08', bis: '2031-06-06' }])
    expect((await aendere(merle, see, { titel, datum })).status).toBe(400);

  for (const fremd of [aendere(merle, randomUUID(), { titel }), oeffne(merle, randomUUID())])
    expect((await fremd).status).toBe(404);
  await merle.sende('POST', `/api/termine/${pizza}/absage`);
  expect((await aendere(merle, pizza, { titel })).status).toBe(409);
  expect((await oeffne(merle, pizza)).status).toBe(409);
  expect((await lies(merle, pizza)).titel).toBe('Pizza essen');
});
