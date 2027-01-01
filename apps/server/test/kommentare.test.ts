import { randomUUID } from 'node:crypto';
import {
  stelleAmTermin,
  type GesendeterKommentar,
  type Ich,
  type Kommentarinhalt,
} from '@cdp/regeln/schnittstelle';
import type { Termin } from '@cdp/regeln/typen';
import { entschluessle, neuerSchluessel, verschluessle } from '@cdp/regeln/verschluesselung';
import { expect, it } from 'vitest';
import { testserver, type Client } from './hilfe.ts';

const json = async <T>(antwort: Promise<Response>) => (await (await antwort).json()) as T;
const pfad = (termin: string) => `/api/termine/${termin}/kommentare`;
const kommentare = (client: Client, termin: string) =>
  json<GesendeterKommentar[]>(client.hole(pfad(termin)));
const anzahlen = async (client: Client) =>
  Object.fromEntries(
    (await json<Termin[]>(client.hole('/api/termine'))).map((t) => [t.titel, t.kommentare]),
  );

async function legeAn(client: Client, titel: string) {
  const id = randomUUID();
  const neu = { id, titel, tag: '2031-05-10', uhrzeit: '18:00' };
  expect((await client.sende('POST', '/api/termine', neu)).status).toBe(201);
  return id;
}

/** Merle organisiert zwei Treffen, und der Schlüssel ist angemeldet. */
async function gruppe() {
  const server = await testserver();
  const merle = await server.mitglied('Merle');
  const tarek = await server.mitglied('Tarek');
  const schluessel = neuerSchluessel(1);
  const { version, kennung } = schluessel;
  await merle.sende('POST', '/api/schluessel', { version, kennung });
  const pizza = await legeAn(merle, 'Pizza essen');
  const zoo = await legeAn(merle, 'Zoobesuch');
  /** Verschlüsselt und sendet wie die App. */
  const kommentiere = async (client: Client, termin: string, text: string) => {
    const id = randomUUID();
    const { id: von } = await json<Ich>(client.hole('/api/ich'));
    const inhalt = await verschluessle(schluessel, stelleAmTermin(termin, id, von), { text });
    return client.sende('POST', pfad(termin), { id, inhalt });
  };
  return { ...server, merle, tarek, schluessel, pizza, zoo, kommentiere };
}

it('gibt Kommentare an alle weiter und nennt am Termin nur ihre Anzahl', async () => {
  const { merle, tarek, schluessel, pizza, zoo, kommentiere, sende } = await gruppe();
  await sende('PUT', '/api/test/uhr', { zeit: '2031-05-04T10:00:00Z' });
  const naechste = await tarek.hoereZu();
  expect((await kommentiere(merle, pizza, 'Ich reserviere')).status).toBe(201);
  expect(await naechste()).toEqual({ art: 'aenderung', bereich: 'termine' });
  await kommentiere(tarek, pizza, 'Danke!');

  const { id: vonMerle } = await json<Ich>(merle.hole('/api/ich'));
  const { id: vonTarek } = await json<Ich>(tarek.hole('/api/ich'));
  const alle = await kommentare(tarek, pizza);
  expect(alle).toMatchObject([
    { von: vonMerle, zeit: expect.stringMatching(/^2031-05-04T10:00:/), inhalt: { version: 1 } },
    { von: vonTarek, inhalt: { version: 1 } },
  ]);
  const texte = alle.map(({ id, von, inhalt }) =>
    entschluessle<Kommentarinhalt>(schluessel, stelleAmTermin(pizza, id, von), inhalt),
  );
  expect(await Promise.all(texte)).toEqual([{ text: 'Ich reserviere' }, { text: 'Danke!' }]);
  expect(await kommentare(tarek, zoo)).toEqual([]);
  expect(await anzahlen(merle)).toEqual({ 'Pizza essen': 2, Zoobesuch: 0 });
  // Im Chat erscheinen sie nicht, dort stehen nur die beiden Terminkarten.
  expect(await json(merle.hole('/api/nachrichten'))).toHaveLength(2);
});

it('behält die Kommentare eines abgesagten Termins', async () => {
  const { merle, tarek, pizza, kommentiere } = await gruppe();
  await kommentiere(tarek, pizza, 'Ich bringe Nachtisch mit');
  expect((await merle.sende('POST', `/api/termine/${pizza}/absage`)).status).toBe(204);
  expect(await kommentare(tarek, pizza)).toHaveLength(1);
  // Auch danach gibt es noch etwas zu besprechen.
  expect((await kommentiere(merle, pizza, 'Nächste Woche?')).status).toBe(201);
  expect(await anzahlen(tarek)).toMatchObject({ 'Pizza essen': 2 });
});

it('speichert einen Kommentar nur einmal, auch wenn er doppelt ankommt', async () => {
  const { merle, tarek, schluessel, pizza, zoo } = await gruppe();
  const kommentar = { id: randomUUID(), inhalt: await verschluessle(schluessel, 'x', {}) };
  expect((await merle.sende('POST', pfad(pizza), kommentar)).status).toBe(201);
  expect((await merle.sende('POST', pfad(pizza), kommentar)).status).toBe(201);
  expect(await kommentare(merle, pizza)).toHaveLength(1);
  // Dieselbe Kennung gilt weder für jemand anderen noch für einen anderen Termin.
  expect((await tarek.sende('POST', pfad(pizza), kommentar)).status).toBe(409);
  expect((await merle.sende('POST', pfad(zoo), kommentar)).status).toBe(409);
});

it('nimmt Kommentare nur verschlüsselt, mit bekannter Schlüsselversion und zu einem Termin', async () => {
  const { merle, schluessel, pizza } = await gruppe();
  const id = randomUUID();
  const inhalt = await verschluessle(schluessel, 'x', {});
  for (const falsch of [
    { id, text: 'Hallo' },
    { id, inhalt, text: 'Hallo' },
    { id, inhalt, von: randomUUID() },
    { id, inhalt: 'Hallo' },
    { id, inhalt: { ...inhalt, text: 'Hallo' } },
    { id, inhalt: { version: 1, daten: 'Hallo zusammen, wer bringt heute etwas zu trinken mit?' } },
  ])
    expect((await merle.sende('POST', pfad(pizza), falsch)).status).toBe(400);
  const unbekannt = { id, inhalt: { ...inhalt, version: 2 } };
  expect((await merle.sende('POST', pfad(pizza), unbekannt)).status).toBe(409);
  expect((await merle.sende('POST', pfad(randomUUID()), { id, inhalt })).status).toBe(404);
  expect(await kommentare(merle, pizza)).toEqual([]);
});

it('zeigt und nimmt ohne Sitzung nichts', async () => {
  const { hole, sende, merle, pizza, kommentiere } = await gruppe();
  await kommentiere(merle, pizza, 'Nur für uns');
  expect((await hole(pfad(pizza))).status).toBe(401);
  expect((await sende('POST', pfad(pizza), {})).status).toBe(401);
});
