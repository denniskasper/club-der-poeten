import { randomUUID } from 'node:crypto';
import {
  stelleDerAusgabe,
  type Ausgabeninhalt,
  type GesendeteAusgabe,
  type GesendeteNachricht,
  type Ich,
} from '@cdp/regeln/schnittstelle';
import { entschluessle, neuerSchluessel, verschluessle } from '@cdp/regeln/verschluesselung';
import { Client as Pg } from 'pg';
import { expect, it, onTestFinished } from 'vitest';
import { testserver, type Client } from './hilfe.ts';

const json = async <T>(antwort: Promise<Response>) => (await (await antwort).json()) as T;
const ausgaben = (client: Client) => json<GesendeteAusgabe[]>(client.hole('/api/ausgaben'));
const chat = (client: Client) => json<GesendeteNachricht[]>(client.hole('/api/nachrichten'));
const idVon = async (client: Client) => (await json<Ich>(client.hole('/api/ich'))).id;
const trageEin = (client: Client, inhalt: object) => client.sende('POST', '/api/ausgaben', inhalt);
const loesche = (client: Client, id: string) => client.sende('DELETE', `/api/ausgaben/${id}`);

/** Merle ist das erste Mitglied, und ihr Gerät hat den Schlüssel schon angemeldet. */
async function gruppe() {
  const server = await testserver();
  const merle = await server.mitglied('Merle');
  const tarek = await server.mitglied('Tarek');
  const ida = await server.mitglied('Ida');
  const schluessel = neuerSchluessel(1);
  const { version, kennung } = schluessel;
  await merle.sende('POST', '/api/schluessel', { version, kennung });
  const ids = { merle: await idVon(merle), tarek: await idVon(tarek), ida: await idVon(ida) };
  /** Merle trägt ein: 10 € von ihr bezahlt, geteilt unter allen. */
  const hotel = async (titel = 'Hotel') => {
    const id = randomUUID();
    const inhalt = await verschluessle(schluessel, stelleDerAusgabe(id, ids.merle), { titel });
    const fuer = [ids.ida, ids.merle, ids.tarek];
    return { id, inhalt, betrag: 1000, bezahltVon: ids.merle, fuer };
  };
  return { ...server, merle, tarek, ida, schluessel, ids, hotel };
}

it('zeigt eine neue Ausgabe allen und stellt ihre Zeile in den Chat', async () => {
  const { merle, tarek, schluessel, ids, hotel, sende } = await gruppe();
  await sende('PUT', '/api/test/uhr', { zeit: '2031-05-04T10:00:00Z' });
  const naechste = await tarek.hoereZu();
  const neu = await hotel();
  expect((await trageEin(merle, neu)).status).toBe(201);
  expect(await naechste()).toEqual({ art: 'aenderung', bereich: 'geld' });
  expect(await naechste()).toEqual({ art: 'aenderung', bereich: 'chat' });

  const alle = await ausgaben(tarek);
  const zeit = expect.stringMatching(/^2031-05-04T10:00:/);
  expect(alle).toEqual([
    {
      id: neu.id,
      inhalt: neu.inhalt,
      betrag: 1000,
      bezahltVon: ids.merle,
      // Immer in derselben Reihenfolge, damit überall dieselben Mitglieder die übrigen Cent tragen.
      fuer: [ids.merle, ids.tarek, ids.ida],
      eingetragenVon: ids.merle,
      zeit,
    },
  ]);
  const stelle = stelleDerAusgabe(neu.id, ids.merle);
  expect(await entschluessle<Ausgabeninhalt>(schluessel, stelle, alle[0]!.inhalt)).toEqual({
    titel: 'Hotel',
  });
  expect(await chat(tarek)).toEqual([
    { id: expect.any(String), von: ids.merle, zeit, ausgabeId: neu.id, reaktionen: [] },
  ]);
});

it('zählt eine neue Ausgabe bei den anderen als ungelesen', async () => {
  const { merle, tarek, hotel } = await gruppe();
  await trageEin(merle, await hotel());
  const [zeile] = await chat(tarek);
  const ungelesen = (client: Client) => json(client.hole('/api/gelesen'));
  expect(await ungelesen(tarek)).toEqual({ anzahl: 1, ab: zeile!.id });
  expect(await ungelesen(merle)).toEqual({ anzahl: 0, ab: null });
  await tarek.sende('PUT', '/api/gelesen', { bis: zeile!.id });
  expect(await ungelesen(tarek)).toEqual({ anzahl: 0, ab: null });
});

it('ordnet eine Ausgabe auf Wunsch einem Termin zu, und jeder darf für andere eintragen', async () => {
  const { merle, tarek, ids, hotel } = await gruppe();
  const terminId = randomUUID();
  const termin = { id: terminId, titel: 'Pizza essen', tag: '2031-05-10', uhrzeit: '18:00' };
  await merle.sende('POST', '/api/termine', termin);
  const neu = { ...(await hotel()), terminId, fuer: [ids.ida] };
  expect((await trageEin(tarek, neu)).status).toBe(201);
  expect(await ausgaben(merle)).toMatchObject([
    { terminId, bezahltVon: ids.merle, eingetragenVon: ids.tarek, fuer: [ids.ida] },
  ]);
  const unbekannt = { ...(await hotel()), terminId: randomUUID() };
  expect((await trageEin(tarek, unbekannt)).status).toBe(409);
  expect(await ausgaben(merle)).toHaveLength(1);
});

it('lehnt ab, was keine gültige Ausgabe ist', async () => {
  const { merle, ids, hotel } = await gruppe();
  const neu = await hotel();
  for (const falsch of [
    { betrag: undefined },
    { betrag: 0 },
    { betrag: -100 },
    { betrag: 10.5 },
    { betrag: '1000' },
    { betrag: 10_000_001 },
    { bezahltVon: undefined },
    { fuer: undefined },
    { fuer: [] },
    { fuer: [ids.tarek, ids.tarek] },
    // Mit sich selbst gibt es nichts zu teilen.
    { fuer: [ids.merle] },
    { inhalt: undefined },
    { inhalt: 'Hotel' },
    { inhalt: { ...neu.inhalt, titel: 'Hotel' } },
    { titel: 'Hotel' },
    { eingetragenVon: ids.tarek },
  ])
    expect((await trageEin(merle, { ...neu, ...falsch })).status, JSON.stringify(falsch)).toBe(400);
  for (const unbekannt of [
    { bezahltVon: randomUUID() },
    { fuer: [ids.tarek, randomUUID()] },
    { inhalt: { ...neu.inhalt, version: 2 } },
  ])
    expect((await trageEin(merle, { ...neu, ...unbekannt })).status).toBe(409);
  expect(await ausgaben(merle)).toEqual([]);
  expect(await chat(merle)).toEqual([]);
});

it('trägt eine doppelt gesendete Ausgabe nur einmal ein', async () => {
  const { merle, tarek, hotel } = await gruppe();
  const neu = await hotel();
  expect((await trageEin(merle, neu)).status).toBe(201);
  expect((await trageEin(merle, neu)).status).toBe(201);
  expect((await trageEin(tarek, neu)).status).toBe(409);
  expect(await ausgaben(merle)).toHaveLength(1);
  expect(await chat(merle)).toHaveLength(1);
});

it('lässt nur löschen, wer eingetragen hat, und entfernt dann den Titel', async () => {
  const { merle, tarek, hotel, datenbank } = await gruppe();
  // Bezahlt hat Merle. Löschen darf trotzdem nur Tarek.
  const neu = await hotel();
  await trageEin(tarek, neu);
  expect((await loesche(merle, neu.id)).status).toBe(403);
  expect(await ausgaben(merle)).toHaveLength(1);

  const naechste = await merle.hoereZu();
  expect((await loesche(tarek, neu.id)).status).toBe(204);
  const gemeldet = [await naechste(), await naechste()];
  expect(gemeldet).toContainEqual({ art: 'aenderung', bereich: 'geld' });
  expect(gemeldet).toContainEqual({ art: 'aenderung', bereich: 'chat' });
  expect(await ausgaben(merle)).toEqual([]);
  expect(await chat(merle)).toMatchObject([{ ausgabeId: neu.id, ausgabeGeloescht: true }]);
  const pg = new Pg({ connectionString: datenbank.url });
  await pg.connect();
  onTestFinished(() => pg.end());
  const { rows } = await pg.query('SELECT t::text AS zeile FROM ausgaben t');
  expect(JSON.stringify(rows)).not.toContain(neu.inhalt.daten);

  // Kam eine Antwort nicht an, darf man es noch einmal versuchen. Zurück kommt dadurch nichts.
  expect((await loesche(tarek, neu.id)).status).toBe(204);
  expect((await trageEin(tarek, neu)).status).toBe(201);
  expect(await ausgaben(merle)).toEqual([]);
  expect((await loesche(tarek, randomUUID())).status).toBe(404);
  expect((await loesche(tarek, 'keine-id')).status).toBe(400);
});

it('hält die Zeile im Chat: Niemand löscht sie für alle oder reagiert darauf', async () => {
  const { merle, tarek, hotel } = await gruppe();
  const neu = await hotel();
  await trageEin(merle, neu);
  const vorher = await chat(merle);
  const pfad = `/api/nachrichten/${vorher[0]!.id}`;
  expect((await merle.sende('DELETE', pfad)).status).toBe(409);
  const reaktion = { inhalt: neu.inhalt };
  expect((await tarek.sende('PUT', `${pfad}/reaktion`, reaktion)).status).toBe(409);
  expect(await chat(merle)).toEqual(vorher);
});

it('zeigt und nimmt ohne Sitzung nichts', async () => {
  const { merle, hotel, ...gast } = await gruppe();
  const neu = await hotel();
  await trageEin(merle, neu);
  expect((await gast.hole('/api/ausgaben')).status).toBe(401);
  expect((await trageEin(gast, await hotel())).status).toBe(401);
  expect((await loesche(gast, neu.id)).status).toBe(401);
  expect(await ausgaben(merle)).toHaveLength(1);
});
