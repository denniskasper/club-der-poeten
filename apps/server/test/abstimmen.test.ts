import { randomUUID } from 'node:crypto';
import type { GesendeteNachricht, Ich } from '@cdp/regeln/schnittstelle';
import type { Termin } from '@cdp/regeln/typen';
import { expect, it } from 'vitest';
import { testserver, type Client } from './hilfe.ts';

const json = async <T>(antwort: Promise<Response>) => (await (await antwort).json()) as T;
const idVon = async (client: Client) => (await json<Ich>(client.hole('/api/ich'))).id;
const legeAn = (client: Client, inhalt: object) => client.sende('POST', '/api/termine', inhalt);
const lies = async (client: Client, id: string) =>
  (await json<Termin[]>(client.hole('/api/termine'))).find((t) => t.id === id)!;
const stimme = (client: Client, id: string, zeitraum: string, inhalt: object) =>
  client.sende('PUT', `/api/termine/${id}/zeitraeume/${zeitraum}/stimme`, inhalt);
const schlageVor = (client: Client, id: string, ...zeitraeume: object[]) =>
  client.sende('POST', `/api/termine/${id}/zeitraeume`, { zeitraeume });
const legeFest = (client: Client, id: string, zeitraum: string) =>
  client.sende('POST', `/api/termine/${id}/festlegung`, { zeitraum });

const tag = (von: string, uhrzeit?: string) => ({ von, bis: von, uhrzeit });
const JUNI = { von: '2031-06-06', bis: '2031-06-08' };
const JULI = { von: '2031-07-04', bis: '2031-07-06' };
const AUGUST = { von: '2031-08-01', bis: '2031-08-03' };
const ausflug = () => ({
  id: randomUUID(),
  art: 'ausflug',
  titel: 'Wochenende am See',
  zeitraeume: [JUNI, JULI],
});
const treffen = () => ({
  id: randomUUID(),
  art: 'treffen',
  titel: 'Pizza essen',
  zeitraeume: [tag('2031-05-10', '18:00'), tag('2031-05-11')],
});

/** Merle organisiert, Tarek und Ida sind auch dabei. Merle hat einen Ausflug zur Wahl gestellt. */
async function gruppe() {
  const server = await testserver();
  const merle = await server.mitglied('Merle');
  const tarek = await server.mitglied('Tarek');
  const ida = await server.mitglied('Ida');
  const stelleUhr = (zeit: string) => server.sende('PUT', '/api/test/uhr', { zeit });
  await stelleUhr('2031-05-01T10:00:00Z');
  const { id, ...rest } = ausflug();
  expect((await legeAn(merle, { id, ...rest })).status).toBe(201);
  const [juni, juli] = (await lies(merle, id)).zeitraeume.map((z) => z.id);
  return {
    ...server,
    stelleUhr,
    merle,
    tarek,
    ida,
    vonMerle: await idVon(merle),
    vonTarek: await idVon(tarek),
    id,
    juni: juni!,
    juli: juli!,
  };
}

it('stellt mehrere Zeiträume oder Tage mit Uhrzeit zur Wahl', async () => {
  const { merle, tarek, vonMerle, id } = await gruppe();
  const see = await lies(tarek, id);
  expect(see).toMatchObject({
    art: 'ausflug',
    titel: 'Wochenende am See',
    organisator: vonMerle,
    abstimmungSeit: expect.stringMatching(/^2031-05-01T10:00:/),
    // Wer etwas vorschlägt, kann dann auch.
    zeitraeume: [
      { ...JUNI, stimmen: { [vonMerle]: 'ja' } },
      { ...JULI, stimmen: { [vonMerle]: 'ja' } },
    ],
  });
  expect(see).not.toHaveProperty('festgelegt');

  const pizza = treffen();
  expect((await legeAn(merle, pizza)).status).toBe(201);
  // Kam nur die Antwort nicht an, schickt das Gerät dasselbe noch einmal.
  expect((await legeAn(merle, pizza)).status).toBe(201);
  expect(await lies(tarek, pizza.id)).toMatchObject({
    art: 'treffen',
    zeitraeume: [{ von: '2031-05-10', bis: '2031-05-10', uhrzeit: '18:00' }, { von: '2031-05-11' }],
  });
  const karten = await json<GesendeteNachricht[]>(tarek.hole('/api/nachrichten'));
  expect(karten.map((n) => n.terminId)).toEqual([id, pizza.id]);
});

it('lehnt beim Anlegen ab, was nicht zur Art des Termins passt', async () => {
  const { merle } = await gruppe();
  for (const falsch of [
    { ...ausflug(), zeitraeume: [] },
    { ...ausflug(), zeitraeume: [{ von: '2031-06-08', bis: '2031-06-06' }] },
    { ...ausflug(), zeitraeume: [{ ...JUNI, uhrzeit: '18:00' }] },
    { ...ausflug(), zeitraeume: [JUNI, JUNI] },
    { ...ausflug(), zeitraeume: [{ ...JUNI, stimmen: {} }] },
    { ...ausflug(), art: 'reise' },
    { ...ausflug(), titel: ' ' },
    { ...treffen(), zeitraeume: [tag('2031-05-10', '18:00')] },
    { ...treffen(), zeitraeume: [tag('2031-05-10'), JUNI] },
    { ...treffen(), zeitraeume: [tag('2031-05-10', '18:10'), tag('2031-05-11')] },
    { ...treffen(), zeitraeume: [tag('2031-05-10'), tag('2031-05-10')] },
  ]) {
    expect((await legeAn(merle, falsch)).status, JSON.stringify(falsch)).toBe(400);
    expect(await lies(merle, falsch.id)).toBeUndefined();
  }
});

it('nimmt je Zeitraum eine änderbare Stimme an, und jeder stimmt nur für sich', async () => {
  const { merle, tarek, vonMerle, vonTarek, id, juni, juli } = await gruppe();
  const naechste = await merle.hoereZu();
  expect((await stimme(tarek, id, juni, { stimme: 'nein' })).status).toBe(204);
  expect(await naechste()).toEqual({ art: 'aenderung', bereich: 'termine' });
  await stimme(tarek, id, juli, { stimme: 'zurNot' });
  const stimmen = async () => (await lies(merle, id)).zeitraeume.map((z) => z.stimmen);
  expect(await stimmen()).toEqual([
    { [vonMerle]: 'ja', [vonTarek]: 'nein' },
    { [vonMerle]: 'ja', [vonTarek]: 'zurNot' },
  ]);
  await stimme(tarek, id, juni, { stimme: 'ja' });
  const danach = [
    { [vonMerle]: 'ja', [vonTarek]: 'ja' },
    { [vonMerle]: 'ja', [vonTarek]: 'zurNot' },
  ];
  expect(await stimmen()).toEqual(danach);

  for (const falsch of [{ stimme: 'nein', mitglied: vonMerle }, { stimme: 'dabei' }, {}])
    expect((await stimme(tarek, id, juni, falsch)).status).toBe(400);
  // Der Zeitraum gehört zu einem anderen Termin.
  const pizza = treffen();
  await legeAn(merle, pizza);
  expect((await stimme(tarek, pizza.id, juni, { stimme: 'nein' })).status).toBe(404);
  expect((await stimme(tarek, id, randomUUID(), { stimme: 'nein' })).status).toBe(404);
  expect((await stimme(tarek, randomUUID(), juni, { stimme: 'nein' })).status).toBe(404);
  expect(await stimmen()).toEqual(danach);
});

it('lässt alle weitere Zeiträume vorschlagen und lehnt doppelte ab', async () => {
  const { merle, tarek, ida, vonTarek, id } = await gruppe();
  const naechste = await merle.hoereZu();
  expect((await schlageVor(tarek, id, AUGUST)).status).toBe(201);
  expect(await naechste()).toEqual({ art: 'aenderung', bereich: 'termine' });
  const zeitraeume = async () => (await lies(merle, id)).zeitraeume;
  expect((await zeitraeume())[2]).toMatchObject({ ...AUGUST, stimmen: { [vonTarek]: 'ja' } });

  // Ist einer doppelt, kommt keiner dazu.
  const neu = { von: '2031-09-05', bis: '2031-09-07' };
  expect((await schlageVor(ida, id, neu, JUNI)).status).toBe(409);
  expect(await zeitraeume()).toHaveLength(3);
  // Auch wenn zwei im selben Moment dasselbe vorschlagen.
  for (let tag = 10; tag < 20; tag++) {
    const gleich = { von: `2031-09-${tag}`, bis: `2031-09-${tag}` };
    const beide = await Promise.all([schlageVor(tarek, id, gleich), schlageVor(ida, id, gleich)]);
    expect(beide.map((a) => a.status).sort()).toEqual([201, 409]);
  }
  expect(await zeitraeume()).toHaveLength(13);

  // Ohne Uhrzeit ist auch eine Angabe.
  const pizza = treffen();
  await legeAn(merle, pizza);
  expect((await schlageVor(tarek, pizza.id, tag('2031-05-11'))).status).toBe(409);
  expect((await schlageVor(tarek, pizza.id, tag('2031-05-11', '18:00'))).status).toBe(201);
  expect((await schlageVor(tarek, pizza.id, JUNI)).status).toBe(400);
  expect((await schlageVor(tarek, id, tag('2031-10-01', '18:00'))).status).toBe(400);
  expect((await schlageVor(tarek, id)).status).toBe(400);
  expect((await schlageVor(tarek, randomUUID(), neu)).status).toBe(404);
});

it('lässt den Organisator sofort festlegen, danach zählt die Stimme als Antwort', async () => {
  const { merle, tarek, vonTarek, id, juni, juli } = await gruppe();
  await stimme(tarek, id, juni, { stimme: 'nein' });
  const naechste = await tarek.hoereZu();
  expect((await legeFest(merle, id, juni)).status).toBe(204);
  expect(await naechste()).toEqual({ art: 'aenderung', bereich: 'termine' });
  // Kam die Antwort nicht an, darf man es noch einmal versuchen.
  expect((await legeFest(merle, id, juni)).status).toBe(204);
  const fest = await lies(tarek, id);
  expect(fest.festgelegt).toBe(juni);
  expect(fest).not.toHaveProperty('abstimmungSeit');
  expect(fest.zeitraeume[0]!.stimmen[vonTarek]).toBe('nein');
  expect(fest.antworten).toEqual({});

  // Die Abstimmung ist vorbei, die Antwort bleibt änderbar.
  expect((await stimme(tarek, id, juni, { stimme: 'ja' })).status).toBe(409);
  expect((await schlageVor(tarek, id, AUGUST)).status).toBe(409);
  expect((await legeFest(merle, id, juli)).status).toBe(409);
  const antwort = await tarek.sende('PUT', `/api/termine/${id}/antwort`, { antwort: 'dabei' });
  expect(antwort.status).toBe(204);
  expect(await lies(merle, id)).toMatchObject({
    festgelegt: juni,
    antworten: { [vonTarek]: 'dabei' },
  });
});

it('lässt alle anderen erst eine Woche nach Beginn der Abstimmung festlegen', async () => {
  const { stelleUhr, merle, tarek, id, juli } = await gruppe();
  expect((await legeFest(tarek, id, juli)).status).toBe(403);
  await stelleUhr('2031-05-08T09:59:00Z');
  expect((await legeFest(tarek, id, juli)).status).toBe(403);
  expect(await lies(merle, id)).not.toHaveProperty('festgelegt');
  // Einen Moment nach dem Anlegen, denn die Uhr lief seit dem Stellen weiter.
  await stelleUhr('2031-05-08T10:01:00Z');
  expect((await legeFest(tarek, id, randomUUID())).status).toBe(404);
  expect((await legeFest(tarek, randomUUID(), juli)).status).toBe(404);
  expect((await legeFest(tarek, id, juli)).status).toBe(204);
  expect((await lies(merle, id)).festgelegt).toBe(juli);
});

it('legt genau einen Zeitraum fest, auch wenn es zwei im selben Moment tun', async () => {
  const { stelleUhr, merle, tarek } = await gruppe();
  const ids = Array.from({ length: 8 }, () => randomUUID());
  for (const id of ids) await legeAn(merle, { ...ausflug(), id });
  await stelleUhr('2031-05-09T10:00:00Z');
  for (const id of ids) {
    const [a, b] = (await lies(merle, id)).zeitraeume.map((z) => z.id);
    const beide = await Promise.all([legeFest(merle, id, a!), legeFest(tarek, id, b!)]);
    const stand = beide.map((antwort) => antwort.status);
    expect([...stand].sort()).toEqual([204, 409]);
    expect((await lies(merle, id)).festgelegt).toBe(stand[0] === 204 ? a : b);
  }
});

it('nimmt nach dem Absagen und ohne Sitzung nichts mehr an', async () => {
  const { merle, id, juni, ...gast } = await gruppe();
  const alle = (client: Client) =>
    Promise.all([
      stimme(client, id, juni, { stimme: 'nein' }),
      schlageVor(client, id, AUGUST),
      legeFest(client, id, juni),
    ]).then((antworten) => antworten.map((a) => a.status));
  expect(await alle(gast)).toEqual([401, 401, 401]);
  await merle.sende('POST', `/api/termine/${id}/absage`);
  expect(await alle(merle)).toEqual([409, 409, 409]);
  expect((await lies(merle, id)).zeitraeume).toHaveLength(2);
});
