import { randomUUID } from 'node:crypto';
import { connect, createServer, type AddressInfo } from 'node:net';
import { once } from 'node:events';
import {
  stelleImChat,
  type GesendeteNachricht,
  type Ich,
  type Nachrichteninhalt,
  type Ungelesen,
} from '@cdp/regeln/schnittstelle';
import {
  entschluessle,
  neuerSchluessel,
  verschluessle,
  type Gruppenschluessel,
} from '@cdp/regeln/verschluesselung';
import { Client as Pg } from 'pg';
import { expect, it, onTestFinished, vi } from 'vitest';
import { testserver, type Client } from './hilfe.ts';

const json = async <T>(antwort: Promise<Response>) => (await (await antwort).json()) as T;
const verlauf = (client: Client) => json<GesendeteNachricht[]>(client.hole('/api/nachrichten'));
const melde = (client: Client, { version, kennung }: Gruppenschluessel) =>
  client.sende('POST', '/api/schluessel', { version, kennung });

/** Verschlüsselt und sendet wie die App. */
async function schreibe(client: Client, schluessel: Gruppenschluessel, text: string) {
  const id = randomUUID();
  const ich = await json<Ich>(client.hole('/api/ich'));
  const inhalt = await verschluessle(schluessel, stelleImChat(id, ich.id), { text });
  return client.sende('POST', '/api/nachrichten', { id, inhalt });
}

/** Merle ist das erste Mitglied, und ihr Gerät hat den Schlüssel schon angemeldet. */
async function gruppe() {
  const server = await testserver();
  const merle = await server.mitglied('Merle');
  const tarek = await server.mitglied('Tarek');
  const schluessel = neuerSchluessel(1);
  expect((await melde(merle, schluessel)).status).toBe(204);
  return { ...server, merle, tarek, schluessel };
}

it('gibt Nachrichten mit Absender, Zeit und Schlüsselversion an alle Mitglieder weiter', async () => {
  const { merle, tarek, schluessel, sende } = await gruppe();
  await sende('PUT', '/api/test/uhr', { zeit: '2031-05-04T10:00:00Z' });
  const naechste = await tarek.hoereZu();
  expect((await schreibe(merle, schluessel, 'Wer kommt mit?')).status).toBe(201);
  expect(await naechste()).toEqual({ art: 'aenderung', bereich: 'chat' });
  await schreibe(tarek, schluessel, 'Ich!');

  const { id: vonMerle } = await json<Ich>(merle.hole('/api/ich'));
  const { id: vonTarek } = await json<Ich>(tarek.hole('/api/ich'));
  const nachrichten = await verlauf(tarek);
  expect(nachrichten).toMatchObject([
    { von: vonMerle, zeit: expect.stringMatching(/^2031-05-04T10:00:/), inhalt: { version: 1 } },
    { von: vonTarek, inhalt: { version: 1 } },
  ]);
  const texte = nachrichten.map(({ id, von, inhalt }) =>
    entschluessle<Nachrichteninhalt>(schluessel, stelleImChat(id, von), inhalt!),
  );
  expect(await Promise.all(texte)).toEqual([{ text: 'Wer kommt mit?' }, { text: 'Ich!' }]);
});

it('zeigt und nimmt ohne Sitzung nichts', async () => {
  const { hole, sende, merle, schluessel } = await gruppe();
  await schreibe(merle, schluessel, 'Nur für uns');
  for (const pfad of ['/api/nachrichten', '/api/schluessel']) {
    expect((await hole(pfad)).status, pfad).toBe(401);
    expect((await sende('POST', pfad, {})).status, pfad).toBe(401);
  }
});

it('speichert eine Nachricht nur einmal, auch wenn sie doppelt ankommt', async () => {
  const { merle, tarek, schluessel } = await gruppe();
  const nachricht = { id: randomUUID(), inhalt: await verschluessle(schluessel, 'x', {}) };
  expect((await merle.sende('POST', '/api/nachrichten', nachricht)).status).toBe(201);
  expect((await merle.sende('POST', '/api/nachrichten', nachricht)).status).toBe(201);
  expect(await verlauf(merle)).toHaveLength(1);
  // Unter derselben Kennung kommt niemand anderes zu Wort.
  expect((await tarek.sende('POST', '/api/nachrichten', nachricht)).status).toBe(409);
});

it('nimmt Inhalte nur verschlüsselt und mit bekannter Schlüsselversion', async () => {
  const { merle, schluessel } = await gruppe();
  const id = randomUUID();
  const inhalt = await verschluessle(schluessel, 'x', {});
  for (const falsch of [
    { id, text: 'Hallo' },
    { id, inhalt, text: 'Hallo' },
    { id, inhalt: 'Hallo' },
    { id, inhalt: { ...inhalt, text: 'Hallo' } },
    { id, inhalt: { version: 1, daten: 'Hallo zusammen, wer kommt heute mit an den See?' } },
    { id, inhalt: { version: 1, daten: 'kurz' } },
    { id, inhalt: { daten: inhalt.daten } },
  ])
    expect((await merle.sende('POST', '/api/nachrichten', falsch)).status).toBe(400);
  const unbekannt = { id, inhalt: { ...inhalt, version: 2 } };
  expect((await merle.sende('POST', '/api/nachrichten', unbekannt)).status).toBe(409);
  expect(await verlauf(merle)).toEqual([]);
});

it('merkt sich nur den Schlüssel, der auf dem Gerät des ersten Mitglieds entstanden ist', async () => {
  const { mitglied, melde: meldeAn } = await testserver();
  const merle = await mitglied('Merle');
  const tarek = await mitglied('Tarek');
  const stand = (client: Client) => json(client.hole('/api/schluessel'));
  expect(await stand(merle)).toBeNull();
  expect((await melde(tarek, neuerSchluessel(1))).status).toBe(403);
  expect(await stand(tarek)).toBeNull();

  // Zwei Geräte von Merle gleichzeitig: Nur eines legt den Schlüssel fest.
  const zweites = await meldeAn('merle@example.org');
  const a = neuerSchluessel(1);
  const b = neuerSchluessel(1);
  const status = await Promise.all([melde(merle, a), melde(zweites, b)]);
  expect(status.map((s) => s.status).sort()).toEqual([204, 409]);
  const { kennung } = status[0].status === 204 ? a : b;
  expect(await stand(tarek)).toEqual({ version: 1, kennung });
  // Kam die Antwort nicht an, darf dasselbe Gerät noch einmal fragen.
  expect((await melde(merle, { ...a, kennung })).status).toBe(204);
});

it('nimmt keinen Schlüssel an, auch nicht aus Versehen', async () => {
  const { mitglied } = await testserver();
  const merle = await mitglied('Merle');
  const antwort = await merle.sende('POST', '/api/schluessel', neuerSchluessel(1));
  expect(antwort.status).toBe(400);
  expect(await json(merle.hole('/api/schluessel'))).toBeNull();
});

it('bekommt weder Text noch Schlüssel zu sehen: nicht in der Leitung, in Adressen, in der Datenbank oder in Protokollen', async () => {
  const protokoll: unknown[] = [];
  for (const art of ['log', 'info', 'warn', 'error', 'debug'] as const)
    vi.spyOn(console, art).mockImplementation((...a) => void protokoll.push(...a));
  for (const aus of [process.stdout, process.stderr])
    vi.spyOn(aus, 'write').mockImplementation((text) => !!protokoll.push(text));
  onTestFinished(() => void vi.restoreAllMocks());

  const { merle, schluessel, datenbank, port } = await gruppe();
  // Schneidet jedes Byte mit, das beim Server ankommt, auch Adressen und Kopfzeilen.
  const leitung: Buffer[] = [];
  const zapfstelle = createServer((von) => {
    const zu = connect(port, '127.0.0.1');
    von.on('data', (stueck) => leitung.push(stueck));
    von.pipe(zu).pipe(von);
    for (const s of [von, zu]) s.on('error', () => s.destroy());
  }).listen(0, '127.0.0.1');
  await once(zapfstelle, 'listening');
  onTestFinished(() => void zapfstelle.close());
  const { port: abgehoert } = zapfstelle.address() as AddressInfo;
  const ueberLeitung: Client = {
    ...merle,
    sende: (methode, pfad, inhalt) =>
      fetch(`http://127.0.0.1:${abgehoert}${pfad}`, {
        method: methode,
        headers: { cookie: merle.cookie, 'content-type': 'application/json' },
        body: JSON.stringify(inhalt),
      }),
  };

  const text = 'Geheimtreffen am Leuchtturm';
  expect((await melde(ueberLeitung, schluessel)).status).toBe(204);
  expect((await schreibe(ueberLeitung, schluessel, text)).status).toBe(201);

  const pg = new Pg({ connectionString: datenbank.url });
  await pg.connect();
  onTestFinished(() => pg.end());
  const { rows: tabellen } = await pg.query<{ name: string }>(
    `SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public'`,
  );
  const gespeichert: string[] = [];
  for (const { name } of tabellen) {
    const { rows } = await pg.query<{ zeile: string }>(`SELECT t::text AS zeile FROM "${name}" t`);
    gespeichert.push(...rows.map((r) => r.zeile));
  }
  // Auch wenn das Speichern scheitert, steht nichts im Protokoll.
  await pg.query('ALTER TABLE nachrichten RENAME TO weg');
  expect((await schreibe(ueberLeitung, schluessel, text)).status).toBe(500);

  const gesehen = {
    leitung: Buffer.concat(leitung).toString('latin1'),
    datenbank: gespeichert.join('\n'),
    protokoll: protokoll.join('\n'),
  };
  // Die Probe greift: Verschlüsselt ist die Nachricht überall angekommen, und es gab ein Protokoll.
  const [, daten] = gesehen.leitung.match(/"daten":"([\w-]+)"/)!;
  expect(gesehen.datenbank).toContain(daten);
  expect(gesehen.protokoll).toContain('42P01');
  expect(gesehen.protokoll).toMatch(/chat\.ts:\d+/);

  const bytes = Buffer.from(schluessel.geheimnis, 'base64url');
  const verraeter = [text, 'Leuchtturm', schluessel.geheimnis].flatMap((wort) => [
    wort,
    Buffer.from(wort).toString('base64url').slice(0, -2),
    Buffer.from(wort).toString('hex'),
  ]);
  verraeter.push(bytes.toString('hex'), bytes.toString('base64'), bytes.toString('latin1'));
  for (const [wo, inhalt] of Object.entries(gesehen))
    for (const wort of verraeter) expect(inhalt.includes(wort), `${wo}: ${wort}`).toBe(false);
});

/** Legt viele Nachrichten direkt in die Datenbank, abwechselnd von beiden. Gibt ihre Kennungen zurück. */
async function fuelle(url: string, von: string[], anzahl: number) {
  const pg = new Pg({ connectionString: url });
  await pg.connect();
  const ids = Array.from({ length: anzahl }, () => randomUUID());
  await pg.query(
    `INSERT INTO nachrichten (id, von, zeit, version, daten)
     SELECT id, ($2::uuid[])[1 + nr % $3], now(), 1, repeat('A', 80)
     FROM unnest($1::uuid[]) WITH ORDINALITY AS t(id, nr) ORDER BY nr`,
    [ids, von, von.length],
  );
  await pg.end();
  return ids;
}
const kennung = async (client: Client) => (await json<Ich>(client.hole('/api/ich'))).id;
const ungelesen = (client: Client) => json<Ungelesen>(client.hole('/api/gelesen'));
const lies = (client: Client, bis: string) => client.sende('PUT', '/api/gelesen', { bis });

it('liefert zuerst nur die neuesten Nachrichten und ältere auf Nachfrage', async () => {
  const { merle, datenbank } = await gruppe();
  const ids = await fuelle(datenbank.url, [await kennung(merle)], 250);
  const seite = async (suche = '') =>
    (await json<GesendeteNachricht[]>(merle.hole(`/api/nachrichten${suche}`))).map((n) => n.id);
  expect(await seite()).toEqual(ids.slice(150));
  expect(await seite(`?vor=${ids[150]}`)).toEqual(ids.slice(50, 150));
  expect(await seite(`?vor=${ids[50]}`)).toEqual(ids.slice(0, 50));
  expect(await seite(`?vor=${ids[0]}`)).toEqual([]);
  // Wer schon weit geblättert hat, lädt genau diesen Teil neu.
  expect(await seite(`?ab=${ids[20]}`)).toEqual(ids.slice(20));
  // Kam seitdem zu viel dazu, beginnt es wieder mit dem neuesten Teil.
  const mehr = await fuelle(datenbank.url, [await kennung(merle)], 400);
  expect(await seite(`?ab=${ids[20]}`)).toEqual(mehr.slice(300));
  expect((await merle.hole('/api/nachrichten?vor=x')).status).toBe(400);
  expect((await merle.hole(`/api/nachrichten?ab=${randomUUID()}`)).status).toBe(404);
});

it('liefert beim Öffnen auch alles Ungelesene mit, solange es nicht zu viel ist', async () => {
  const { merle, tarek, datenbank } = await gruppe();
  const vonTarek = [await kennung(tarek)];
  const alte = await fuelle(datenbank.url, vonTarek, 10);
  await lies(merle, alte.at(-1)!);
  const neue = await fuelle(datenbank.url, vonTarek, 300);
  expect((await verlauf(merle)).map((n) => n.id)).toEqual(neue);
  await fuelle(datenbank.url, vonTarek, 300);
  expect(await verlauf(merle)).toHaveLength(100);
});

it('zählt Ungelesenes je Mitglied, ohne eigene Nachrichten und ohne die Zeit vor dem Beitritt', async () => {
  const { merle, tarek, schluessel, mitglied } = await gruppe();
  await schreibe(merle, schluessel, 'Eins');
  await schreibe(tarek, schluessel, 'Zwei');
  await schreibe(merle, schluessel, 'Drei');
  const [eins, zwei, drei] = await verlauf(merle);
  expect(await ungelesen(merle)).toEqual({ anzahl: 1, ab: zwei!.id });
  expect(await ungelesen(tarek)).toEqual({ anzahl: 2, ab: eins!.id });

  expect((await lies(tarek, eins!.id)).status).toBe(204);
  expect(await ungelesen(tarek)).toEqual({ anzahl: 1, ab: drei!.id });
  expect((await lies(tarek, drei!.id)).status).toBe(204);
  // Ein Gerät, das hinterherhinkt, macht nichts wieder ungelesen.
  expect((await lies(tarek, eins!.id)).status).toBe(204);
  expect(await ungelesen(tarek)).toEqual({ anzahl: 0, ab: null });
  expect(await ungelesen(merle)).toEqual({ anzahl: 1, ab: zwei!.id });

  expect(await ungelesen(await mitglied('Ida'))).toEqual({ anzahl: 0, ab: null });
  expect((await lies(tarek, randomUUID())).status).toBe(404);
  expect((await tarek.sende('PUT', '/api/gelesen', { bis: 'x' })).status).toBe(400);
});

it('meldet Gelesenes allen Geräten des Mitglieds, aber niemandem sonst', async () => {
  const { merle, tarek, schluessel, melde: meldeAn, hole, sende } = await gruppe();
  await schreibe(tarek, schluessel, 'Hallo');
  const [hallo] = await verlauf(merle);
  const zweites = await meldeAn('merle@example.org');
  const beiMerle = await zweites.hoereZu();
  const beiTarek = await tarek.hoereZu();
  await lies(merle, hallo!.id);
  expect(await beiMerle()).toEqual({ art: 'aenderung', bereich: 'chat/gelesen' });
  expect(await ungelesen(zweites)).toEqual({ anzahl: 0, ab: null });
  // Tarek erfährt nur von der nächsten Nachricht, nicht vom Lesen davor.
  await schreibe(merle, schluessel, 'Na?');
  expect(await beiTarek()).toEqual({ art: 'aenderung', bereich: 'chat' });
  expect((await hole('/api/gelesen')).status).toBe(401);
  expect((await sende('PUT', '/api/gelesen', { bis: hallo!.id })).status).toBe(401);
});
