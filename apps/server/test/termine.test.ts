import { randomUUID } from 'node:crypto';
import type { GesendeteNachricht, Ich } from '@cdp/regeln/schnittstelle';
import type { Termin } from '@cdp/regeln/typen';
import { neuerSchluessel, verschluessle } from '@cdp/regeln/verschluesselung';
import { expect, it } from 'vitest';
import { testserver, type Client } from './hilfe.ts';

const json = async <T>(antwort: Promise<Response>) => (await (await antwort).json()) as T;
const termine = (client: Client) => json<Termin[]>(client.hole('/api/termine'));
const chat = (client: Client) => json<GesendeteNachricht[]>(client.hole('/api/nachrichten'));
const idVon = async (client: Client) => (await json<Ich>(client.hole('/api/ich'))).id;

const pizza = () => ({
  id: randomUUID(),
  titel: 'Pizza essen',
  tag: '2031-05-10',
  uhrzeit: '18:00',
});
const legeAn = (client: Client, inhalt: object) => client.sende('POST', '/api/termine', inhalt);
const antworte = (client: Client, id: string, inhalt: object) =>
  client.sende('PUT', `/api/termine/${id}/antwort`, inhalt);
const sageAb = (client: Client, id: string) => client.sende('POST', `/api/termine/${id}/absage`);

/** Merle organisiert, Tarek ist auch dabei. */
async function gruppe() {
  const server = await testserver();
  const merle = await server.mitglied('Merle');
  const tarek = await server.mitglied('Tarek');
  return { ...server, merle, tarek, vonMerle: await idVon(merle), vonTarek: await idVon(tarek) };
}

it('zeigt ein neues Treffen allen und stellt seine Terminkarte in den Chat', async () => {
  const { merle, tarek, vonMerle, sende } = await gruppe();
  await sende('PUT', '/api/test/uhr', { zeit: '2031-05-04T10:00:00Z' });
  const naechste = await tarek.hoereZu();
  const neu = {
    ...pizza(),
    titel: '  Pizza essen ',
    ort: 'Pizzeria am Eck',
    kartenlink: 'https://maps.app.goo.gl/abc123',
    notiz: 'Bringt Hunger mit',
  };
  expect((await legeAn(merle, neu)).status).toBe(201);
  expect(await naechste()).toEqual({ art: 'aenderung', bereich: 'termine' });
  expect(await naechste()).toEqual({ art: 'aenderung', bereich: 'chat' });

  const [termin, ...weitere] = await termine(tarek);
  expect(weitere).toEqual([]);
  expect(termin).toMatchObject({
    art: 'treffen',
    id: neu.id,
    titel: 'Pizza essen',
    ort: 'Pizzeria am Eck',
    kartenlink: 'https://maps.app.goo.gl/abc123',
    notiz: 'Bringt Hunger mit',
    organisator: vonMerle,
    zeitraeume: [{ von: '2031-05-10', bis: '2031-05-10', uhrzeit: '18:00' }],
    // Auch der Organisator antwortet selbst.
    antworten: {},
  });
  expect(termin!.festgelegt).toBe(termin!.zeitraeume[0]!.id);
  expect(termin!.abgesagt).toBeFalsy();

  const karten = await chat(tarek);
  expect(karten).toEqual([
    {
      id: expect.any(String),
      von: vonMerle,
      zeit: expect.stringMatching(/^2031-05-04T10:00:/),
      terminId: neu.id,
      reaktionen: [],
    },
  ]);
});

it('verlangt Titel, Datum und Uhrzeit, alles andere ist freiwillig', async () => {
  const { merle } = await gruppe();
  for (const falsch of [
    { titel: undefined },
    { titel: '   ' },
    { titel: 'x'.repeat(101) },
    { tag: undefined },
    { tag: '2031-02-30' },
    { uhrzeit: undefined },
    { uhrzeit: '' },
    { uhrzeit: '07:45' },
    { uhrzeit: '18:10' },
    { uhrzeit: '24:00' },
    { kartenlink: 'javascript:alert(1)' },
    { kartenlink: 'http://example.org' },
    { organisator: randomUUID() },
  ])
    expect((await legeAn(merle, { ...pizza(), ...falsch })).status, JSON.stringify(falsch)).toBe(
      400,
    );
  expect(await termine(merle)).toEqual([]);
  expect(await chat(merle)).toEqual([]);

  for (const uhrzeit of ['08:00', '23:45'])
    expect((await legeAn(merle, { ...pizza(), uhrzeit })).status).toBe(201);
  const [termin] = await termine(merle);
  for (const feld of ['ort', 'kartenlink', 'notiz']) expect(termin).not.toHaveProperty(feld);
});

it('legt ein doppelt gesendetes Treffen nur einmal an', async () => {
  const { merle, tarek } = await gruppe();
  const neu = pizza();
  expect((await legeAn(merle, neu)).status).toBe(201);
  expect((await legeAn(merle, neu)).status).toBe(201);
  expect((await legeAn(tarek, neu)).status).toBe(409);
  expect(await termine(merle)).toHaveLength(1);
  expect(await chat(merle)).toHaveLength(1);
});

it('nimmt Zu- und Absagen an, und jeder antwortet nur für sich', async () => {
  const { merle, tarek, vonMerle, vonTarek } = await gruppe();
  const { id } = pizza();
  await legeAn(merle, { ...pizza(), id });
  await antworte(merle, id, { antwort: 'dabei' });
  const naechste = await merle.hoereZu();
  expect((await antworte(tarek, id, { antwort: 'nichtDabei' })).status).toBe(204);
  expect(await naechste()).toEqual({ art: 'aenderung', bereich: 'termine' });
  const antworten = async () => (await termine(merle))[0]!.antworten;
  expect(await antworten()).toEqual({ [vonMerle]: 'dabei', [vonTarek]: 'nichtDabei' });
  expect((await antworte(tarek, id, { antwort: 'dabei' })).status).toBe(204);
  expect(await antworten()).toEqual({ [vonMerle]: 'dabei', [vonTarek]: 'dabei' });

  for (const falsch of [
    { antwort: 'nichtDabei', mitglied: vonMerle },
    { antwort: 'nichtDabei', von: vonMerle },
    { antwort: 'vielleicht' },
    {},
  ])
    expect((await antworte(tarek, id, falsch)).status).toBe(400);
  expect((await antworte(tarek, `${id}/${vonMerle}`, { antwort: 'dabei' })).status).toBe(404);
  expect(await antworten()).toEqual({ [vonMerle]: 'dabei', [vonTarek]: 'dabei' });
  expect((await antworte(tarek, randomUUID(), { antwort: 'dabei' })).status).toBe(404);
});

it('lässt nur den Organisator absagen, danach antwortet niemand mehr', async () => {
  const { merle, tarek, vonMerle } = await gruppe();
  const { id } = pizza();
  await legeAn(merle, { ...pizza(), id });
  await antworte(merle, id, { antwort: 'dabei' });
  expect((await sageAb(tarek, id)).status).toBe(403);
  expect((await termine(tarek))[0]!.abgesagt).toBeFalsy();

  const naechste = await tarek.hoereZu();
  expect((await sageAb(merle, id)).status).toBe(204);
  expect(await naechste()).toEqual({ art: 'aenderung', bereich: 'termine' });
  // Kam die Antwort nicht an, darf man es noch einmal versuchen.
  expect((await sageAb(merle, id)).status).toBe(204);
  expect((await antworte(tarek, id, { antwort: 'dabei' })).status).toBe(409);
  expect(await termine(tarek)).toMatchObject([
    { id, abgesagt: true, antworten: { [vonMerle]: 'dabei' } },
  ]);
  // Die Terminkarte bleibt im Verlauf.
  expect(await chat(tarek)).toMatchObject([{ terminId: id }]);
  expect((await sageAb(merle, randomUUID())).status).toBe(404);
});

it('hält die Terminkarte im Chat: Niemand löscht sie für alle oder reagiert darauf', async () => {
  const { merle, tarek } = await gruppe();
  const schluessel = neuerSchluessel(1);
  const { version, kennung } = schluessel;
  await merle.sende('POST', '/api/schluessel', { version, kennung });
  await legeAn(merle, pizza());
  const vorher = await chat(merle);
  const pfad = `/api/nachrichten/${vorher[0]!.id}`;
  expect(await json(merle.hole(pfad))).toEqual(vorher[0]);

  const inhalt = await verschluessle(schluessel, 'x', {});
  expect((await merle.sende('DELETE', pfad)).status).toBe(409);
  expect((await tarek.sende('DELETE', pfad)).status).toBe(403);
  expect((await tarek.sende('PUT', `${pfad}/reaktion`, { inhalt })).status).toBe(409);
  expect(await chat(merle)).toEqual(vorher);
});

it('zeigt und nimmt ohne Sitzung nichts', async () => {
  const { merle, ...gast } = await gruppe();
  const neu = pizza();
  await legeAn(merle, neu);
  expect((await gast.hole('/api/termine')).status).toBe(401);
  expect((await legeAn(gast, pizza())).status).toBe(401);
  expect((await antworte(gast, neu.id, { antwort: 'dabei' })).status).toBe(401);
  expect((await sageAb(gast, neu.id)).status).toBe(401);
  expect(await termine(merle)).toHaveLength(1);
});
