import { randomUUID } from 'node:crypto';
import { connect, createServer, type AddressInfo } from 'node:net';
import { once } from 'node:events';
import {
  alsReaktion,
  alsZahlungsweg,
  stelleAmTermin,
  stelleDerAusgabe,
  stelleDerZahlung,
  stelleDerReaktion,
  stelleImChat,
  type GesendeteNachricht,
  type Ich,
  type Nachrichteninhalt,
  type Ungelesen,
  type Reaktionsinhalt,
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
async function schreibe(
  client: Client,
  schluessel: Gruppenschluessel,
  text: string,
  antwortAuf?: string,
) {
  const id = randomUUID();
  const ich = await json<Ich>(client.hole('/api/ich'));
  const inhalt = await verschluessle(schluessel, stelleImChat(id, ich.id, antwortAuf), { text });
  return client.sende('POST', '/api/nachrichten', { id, inhalt, antwortAuf });
}

/** Verschlüsselt und reagiert wie die App. Es gelten danach genau diese Emojis. */
async function reagiere(
  client: Client,
  schluessel: Gruppenschluessel,
  nachricht: string,
  emojis: string[],
) {
  const ich = await json<Ich>(client.hole('/api/ich'));
  const stelle = stelleDerReaktion(nachricht, ich.id);
  const inhalt = await verschluessle(schluessel, stelle, alsReaktion(emojis));
  return client.sende('PUT', `/api/nachrichten/${nachricht}/reaktion`, { inhalt });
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
  expect(await stand(tarek)).toMatchObject({ version: 1, kennung });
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

  const { merle, tarek, schluessel, datenbank, port } = await gruppe();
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
  const gesendet = await schreibe(ueberLeitung, schluessel, text);
  expect(gesendet.status).toBe(201);
  const { id } = await json<GesendeteNachricht>(Promise.resolve(gesendet));
  expect((await reagiere(ueberLeitung, schluessel, id, ['😮'])).status).toBe(204);
  const { id: ich } = await json<Ich>(merle.hole('/api/ich'));
  const { id: tarekId } = await json<Ich>(tarek.hole('/api/ich'));
  const ausgabe = randomUUID();
  const titel = { titel: 'Seeblickzimmer' };
  const eingetragen = await ueberLeitung.sende('POST', '/api/ausgaben', {
    id: ausgabe,
    inhalt: await verschluessle(schluessel, stelleDerAusgabe(ausgabe, ich), titel),
    betrag: 4850,
    bezahltVon: ich,
    fuer: [ich, tarekId],
  });
  expect(eingetragen.status).toBe(201);
  const zahlung = randomUUID();
  const weg = alsZahlungsweg('Goldmünzen');
  const beglichen = await ueberLeitung.sende('POST', '/api/zahlungen', {
    id: zahlung,
    von: tarekId,
    an: ich,
    betrag: 1000,
    art: 'anders',
    inhalt: await verschluessle(schluessel, stelleDerZahlung(zahlung, ich), weg),
  });
  expect(beglichen.status).toBe(201);
  const termin = randomUUID();
  const treffen = { id: termin, titel: 'Zelten', tag: '2031-05-10', uhrzeit: '18:00' };
  expect((await merle.sende('POST', '/api/termine', treffen)).status).toBe(201);
  const kommentar = 'Der Schatz liegt unterm Ahornbaum';
  const kommentiere = async () => {
    const id = randomUUID();
    const stelle = stelleAmTermin(termin, id, ich);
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
  // Die Probe greift: Verschlüsselt ist alles überall angekommen, und es gab ein Protokoll.
  const verschluesselt = [...angekommen.matchAll(/"daten":"([\w-]+)"/g)];
  expect(verschluesselt).toHaveLength(5);
  for (const [, daten] of verschluesselt) expect(gesehen.datenbank).toContain(daten);
  expect(gesehen.protokoll).toContain('42P01');
  expect(gesehen.protokoll).toMatch(/chat\.ts:\d+/);
  expect(gesehen.protokoll).toMatch(/kommentare\.ts:\d+/);

  const bytes = Buffer.from(schluessel.geheimnis, 'base64url');
  const verraeter = [
    text,
    'Leuchtturm',
    '😮',
    kommentar,
    'Ahornbaum',
    'Seeblickzimmer',
    'Goldmünzen',
    schluessel.geheimnis,
  ].flatMap((wort) => [
    wort,
    Buffer.from(wort).toString('latin1'),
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
  // Was dazwischen liegt, kommt auf einmal, auch wenn es mehr als eine Seite ist.
  expect(await seite(`?ab=${ids[20]}&vor=${ids[200]}`)).toEqual(ids.slice(20, 200));
  expect(await seite(`?ab=${ids[200]}&vor=${ids[20]}`)).toEqual([]);
  // Wer schon weit geblättert hat, lädt genau diesen Teil neu.
  expect(await seite(`?ab=${ids[20]}`)).toEqual(ids.slice(20));
  // Kam seitdem zu viel dazu, beginnt es wieder mit dem neuesten Teil.
  const mehr = await fuelle(datenbank.url, [await kennung(merle)], 400);
  expect(await seite(`?ab=${ids[20]}`)).toEqual(mehr.slice(300));
  // Die App holt den Rest mit weiteren Anfragen.
  const alle = [...ids, ...mehr];
  expect(await seite(`?ab=${ids[20]}&vor=${mehr[399]}`)).toEqual(alle.slice(149, 649));
  expect((await merle.hole('/api/nachrichten?vor=x')).status).toBe(400);
  for (const suche of [`ab=${randomUUID()}`, `vor=${ids[20]}&ab=${randomUUID()}`])
    expect((await merle.hole(`/api/nachrichten?${suche}`)).status).toBe(404);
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

it('zählt nicht mit, was ein Mitglied ungelesen für sich gelöscht hat', async () => {
  const { merle, tarek, schluessel } = await gruppe();
  for (const text of ['Eins', 'Zwei']) await schreibe(tarek, schluessel, text);
  const [eins, zwei] = await verlauf(merle);
  await merle.sende('PUT', `/api/nachrichten/${eins!.id}/versteckt`);
  expect(await ungelesen(merle)).toEqual({ anzahl: 1, ab: zwei!.id });
  await merle.sende('PUT', `/api/nachrichten/${zwei!.id}/versteckt`);
  expect(await ungelesen(merle)).toEqual({ anzahl: 0, ab: null });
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

it('sagt, worauf eine Nachricht antwortet, und gibt auch eine einzelne heraus', async () => {
  const { merle, tarek, schluessel, hole } = await gruppe();
  const frage = await json<GesendeteNachricht>(schreibe(merle, schluessel, 'Wer kommt mit?'));
  expect(frage).not.toHaveProperty('antwortAuf');
  expect((await schreibe(tarek, schluessel, 'Ich!', frage.id)).status).toBe(201);
  expect(await verlauf(merle)).toMatchObject([{ id: frage.id }, { antwortAuf: frage.id }]);
  expect(await json(tarek.hole(`/api/nachrichten/${frage.id}`))).toEqual(frage);

  expect((await hole(`/api/nachrichten/${frage.id}`)).status).toBe(401);
  expect((await tarek.hole(`/api/nachrichten/${randomUUID()}`)).status).toBe(404);
  expect((await tarek.hole('/api/nachrichten/keine-id')).status).toBe(400);
  expect((await schreibe(tarek, schluessel, 'Worauf?', randomUUID())).status).toBe(409);
  expect(await verlauf(merle)).toHaveLength(2);
});

it('gibt Reaktionen verschlüsselt an alle weiter, bis das Mitglied sie zurücknimmt', async () => {
  const { merle, tarek, schluessel, hole, sende } = await gruppe();
  const { id } = await json<GesendeteNachricht>(schreibe(merle, schluessel, 'Wer kommt mit?'));
  const { id: vonTarek } = await json<Ich>(tarek.hole('/api/ich'));
  const pfad = `/api/nachrichten/${id}/reaktion`;
  const gelesen = async () => {
    const [n] = await verlauf(merle);
    return Promise.all(
      n!.reaktionen.map(async ({ von, inhalt }) => {
        const stelle = stelleDerReaktion(id, von);
        return { von, ...(await entschluessle<Reaktionsinhalt>(schluessel, stelle, inhalt)) };
      }),
    );
  };

  const naechste = await merle.hoereZu();
  expect((await reagiere(tarek, schluessel, id, ['👍'])).status).toBe(204);
  expect(await naechste()).toEqual({ art: 'aenderung', bereich: 'chat' });
  expect(await gelesen()).toMatchObject([{ von: vonTarek, emojis: ['👍'] }]);

  // Eine Reaktion ersetzt nur die eigene, nie die eines anderen Mitglieds.
  await reagiere(merle, schluessel, id, ['🎉']);
  await reagiere(tarek, schluessel, id, ['👍', '❤️']);
  // Wer länger dabei ist, steht vorn.
  expect(await gelesen()).toMatchObject([
    { emojis: ['🎉'] },
    { von: vonTarek, emojis: ['👍', '❤️'] },
  ]);
  // Auch an der Länge ist nicht zu erkennen, womit jemand reagiert.
  const [n] = await verlauf(merle);
  expect(new Set(n!.reaktionen.map((r) => r.inhalt.daten.length)).size).toBe(1);

  expect((await tarek.sende('DELETE', pfad)).status).toBe(204);
  expect(await naechste()).toEqual({ art: 'aenderung', bereich: 'chat' });
  expect(await gelesen()).toMatchObject([{ emojis: ['🎉'] }]);

  const inhalt = await verschluessle(schluessel, 'x', {});
  expect((await sende('PUT', pfad, { inhalt })).status).toBe(401);
  expect((await sende('DELETE', pfad)).status).toBe(401);
  expect((await hole(pfad)).status).toBe(401);
  for (const falsch of [{ emoji: '👍' }, { inhalt, emoji: '👍' }, { inhalt: '👍' }])
    expect((await tarek.sende('PUT', pfad, falsch)).status).toBe(400);
  const unbekannt = { inhalt: { ...inhalt, version: 2 } };
  expect((await tarek.sende('PUT', pfad, unbekannt)).status).toBe(409);
  expect((await reagiere(tarek, schluessel, randomUUID(), ['👍'])).status).toBe(404);
});

it('löscht für alle nur, wer gesendet hat, und entfernt dann den Inhalt', async () => {
  const { merle, tarek, schluessel, datenbank, sende } = await gruppe();
  const eigene = {
    id: randomUUID(),
    inhalt: await verschluessle(schluessel, 'x', { text: 'Ups' }),
  };
  const pfad = `/api/nachrichten/${eigene.id}`;
  await merle.sende('POST', '/api/nachrichten', eigene);
  await reagiere(tarek, schluessel, eigene.id, ['😮']);
  await schreibe(tarek, schluessel, 'Was denn?', eigene.id);

  expect((await sende('DELETE', pfad)).status).toBe(401);
  expect((await tarek.sende('DELETE', pfad)).status).toBe(403);
  expect(await verlauf(merle)).toMatchObject([{ inhalt: eigene.inhalt }, {}]);

  const naechste = await tarek.hoereZu();
  expect((await merle.sende('DELETE', pfad)).status).toBe(204);
  expect(await naechste()).toEqual({ art: 'aenderung', bereich: 'chat' });
  const { id: von } = await json<Ich>(merle.hole('/api/ich'));
  const geloescht = { id: eigene.id, von, zeit: expect.any(String), reaktionen: [] };
  expect(await verlauf(tarek)).toEqual([
    geloescht,
    expect.objectContaining({ antwortAuf: eigene.id }),
  ]);
  const pg = new Pg({ connectionString: datenbank.url });
  await pg.connect();
  onTestFinished(() => pg.end());
  const { rows } = await pg.query('SELECT t::text AS zeile FROM nachrichten t');
  expect(JSON.stringify(rows)).not.toContain(eigene.inhalt.daten);

  // Weder ein zweites Senden noch eine späte Reaktion bringt etwas zurück.
  expect((await merle.sende('POST', '/api/nachrichten', eigene)).status).toBe(201);
  expect((await reagiere(tarek, schluessel, eigene.id, ['👍'])).status).toBe(409);
  expect((await merle.sende('DELETE', pfad)).status).toBe(204);
  expect((await verlauf(tarek))[0]).toEqual(geloescht);
  expect((await merle.sende('DELETE', `/api/nachrichten/${randomUUID()}`)).status).toBe(404);
});

it('löscht nur für mich auf allen eigenen Geräten und ändert nichts für andere', async () => {
  const { merle, tarek, schluessel, melde: meldeAn, sende } = await gruppe();
  const n = await json<GesendeteNachricht>(schreibe(merle, schluessel, 'Weg damit'));
  await reagiere(merle, schluessel, n.id, ['👍']);
  const vorher = await verlauf(merle);
  const pfad = `/api/nachrichten/${n.id}/versteckt`;
  const zweites = await meldeAn('tarek@example.org');
  const naechste = await zweites.hoereZu();

  expect((await sende('PUT', pfad)).status).toBe(401);
  expect((await tarek.sende('PUT', pfad)).status).toBe(204);
  expect(await naechste()).toEqual({ art: 'aenderung', bereich: 'chat' });
  const { id, von, zeit } = n;
  for (const geraet of [tarek, zweites]) {
    expect(await verlauf(geraet)).toEqual([{ id, von, zeit, reaktionen: [], versteckt: true }]);
    expect(await json(geraet.hole(`/api/nachrichten/${id}`))).not.toHaveProperty('inhalt');
  }
  expect(await verlauf(merle)).toEqual(vorher);
  expect((await tarek.sende('PUT', pfad)).status).toBe(204);
  const fremd = `/api/nachrichten/${randomUUID()}/versteckt`;
  expect((await tarek.sende('PUT', fremd)).status).toBe(404);
});
