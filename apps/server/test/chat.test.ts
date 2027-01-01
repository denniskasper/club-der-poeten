import { randomUUID } from 'node:crypto';
import { connect, createServer, type AddressInfo } from 'node:net';
import { once } from 'node:events';
import {
  stelleAmTermin,
  stelleImChat,
  type GesendeteNachricht,
  type Ich,
  type Nachrichteninhalt,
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
  const termin = randomUUID();
  const treffen = { id: termin, titel: 'Zelten', tag: '2031-05-10', uhrzeit: '18:00' };
  expect((await merle.sende('POST', '/api/termine', treffen)).status).toBe(201);
  const kommentar = 'Der Schatz liegt unterm Ahornbaum';
  const kommentiere = async () => {
    const id = randomUUID();
    const ich = await json<Ich>(merle.hole('/api/ich'));
    const stelle = stelleAmTermin(termin, id, ich.id);
    const inhalt = await verschluessle(schluessel, stelle, { text: kommentar });
    return ueberLeitung.sende('POST', `/api/termine/${termin}/kommentare`, { id, inhalt });
  };
  expect((await kommentiere()).status).toBe(201);
  const angekommen = Buffer.concat(leitung).toString('latin1');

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
  await pg.query('ALTER TABLE kommentare RENAME TO auch_weg');
  expect((await kommentiere()).status).toBe(500);

  const gesehen = {
    leitung: Buffer.concat(leitung).toString('latin1'),
    datenbank: gespeichert.join('\n'),
    protokoll: protokoll.join('\n'),
  };
  // Die Probe greift: Verschlüsselt ist beides überall angekommen, und es gab ein Protokoll.
  const verschluesselt = [...angekommen.matchAll(/"daten":"([\w-]+)"/g)];
  expect(verschluesselt).toHaveLength(2);
  for (const [, daten] of verschluesselt) expect(gesehen.datenbank).toContain(daten);
  expect(gesehen.protokoll).toContain('42P01');
  expect(gesehen.protokoll).toMatch(/chat\.ts:\d+/);
  expect(gesehen.protokoll).toMatch(/kommentare\.ts:\d+/);

  const bytes = Buffer.from(schluessel.geheimnis, 'base64url');
  const verraeter = [text, 'Leuchtturm', kommentar, 'Ahornbaum', schluessel.geheimnis].flatMap(
    (wort) => [
      wort,
      Buffer.from(wort).toString('base64url').slice(0, -2),
      Buffer.from(wort).toString('hex'),
    ],
  );
  verraeter.push(bytes.toString('hex'), bytes.toString('base64'), bytes.toString('latin1'));
  for (const [wo, inhalt] of Object.entries(gesehen))
    for (const wort of verraeter) expect(inhalt.includes(wort), `${wo}: ${wort}`).toBe(false);
});
