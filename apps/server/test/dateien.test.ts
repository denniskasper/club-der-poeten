import { randomUUID } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  DATEI_HOECHSTENS,
  stelleDerAusgabe,
  stelleDesNachweises,
  stelleImChat,
  type GesendeteAusgabe,
  type GesendeteZahlung,
  type GesendeteNachricht,
  type Ich,
} from '@cdp/regeln/schnittstelle';
import { neuerSchluessel, verschluessle, verschluessleDatei } from '@cdp/regeln/verschluesselung';
import { expect, it } from 'vitest';
import { ordner, testserver, type Client } from './hilfe.ts';

const schluessel = neuerSchluessel(1);
const KLAR = new TextEncoder().encode('So sieht ein Foto vom Leuchtturm aus');

/** Merle und Tarek, und der Server kennt den Schlüssel schon. */
async function gruppe() {
  const dateien = await ordner();
  const server = await testserver({ DATEIEN: dateien });
  const merle = await server.mitglied('Merle');
  const tarek = await server.mitglied('Tarek');
  const { version, kennung } = schluessel;
  await merle.sende('POST', '/api/schluessel', { version, kennung });
  return { ...server, dateien, merle, tarek };
}

const ladeHoch = (client: Client, id: string, bytes: Uint8Array, version: unknown = 1) =>
  client.sende('PUT', `/api/dateien/${id}?version=${version}`, bytes);

/** Verschlüsselt eine Datei und lädt sie hoch, so wie die App. */
async function neueDatei(client: Client, id: string = randomUUID()) {
  const geheim = await verschluessleDatei(schluessel, id, KLAR);
  expect((await ladeHoch(client, id, geheim)).status).toBe(204);
  return { id, geheim };
}

const idVon = async (client: Client) => ((await (await client.hole('/api/ich')).json()) as Ich).id;

async function schreibe(client: Client, datei?: string, id: string = randomUUID()) {
  const inhalt = await verschluessle(schluessel, stelleImChat(id, await idVon(client)), {
    text: '',
  });
  const antwort = await client.sende('POST', '/api/nachrichten', { id, inhalt, datei });
  return { id, status: antwort.status };
}

const verlauf = async (client: Client) =>
  (await (await client.hole('/api/nachrichten')).json()) as GesendeteNachricht[];
const status = async (client: Client, id: string) =>
  (await client.hole(`/api/dateien/${id}`)).status;

it('gibt eine Datei unverändert an andere Mitglieder weiter, aber an niemanden sonst', async () => {
  const { merle, tarek, hole, sende } = await gruppe();
  const { id, geheim } = await neueDatei(merle);
  expect((await schreibe(merle, id)).status).toBe(201);

  const antwort = await tarek.hole(`/api/dateien/${id}`);
  expect(antwort.status).toBe(200);
  expect(new Uint8Array(await antwort.arrayBuffer())).toEqual(geheim);
  // Nach dem Löschen oder Abmelden soll sie nicht im Zwischenspeicher des Browsers liegen.
  expect(antwort.headers.get('cache-control')).toBe('no-store');
  expect(antwort.headers.get('content-type')).toBe('application/octet-stream');
  expect(antwort.headers.get('x-content-type-options')).toBe('nosniff');

  expect((await hole(`/api/dateien/${id}`)).status).toBe(401);
  const neu = `/api/dateien/${randomUUID()}?version=1`;
  expect((await sende('PUT', neu, geheim)).status).toBe(401);
  // Ein abgemeldetes Gerät bekommt nichts mehr.
  expect((await tarek.sende('DELETE', '/api/sitzung')).ok).toBe(true);
  expect(await status(tarek, id)).toBe(401);
});

it('begrenzt die Größe und nimmt nur, was verschlüsselt sein kann', async () => {
  const { merle, dateien } = await gruppe();
  const id = randomUUID();
  const gerade = new Uint8Array(DATEI_HOECHSTENS).fill(7);
  expect((await ladeHoch(merle, id, gerade)).status).toBe(204);
  const zuGross = new Uint8Array(DATEI_HOECHSTENS + 1);
  expect((await ladeHoch(merle, randomUUID(), zuGross)).status).toBe(413);
  expect((await ladeHoch(merle, randomUUID(), new Uint8Array(28))).status).toBe(400);
  const pfad = `/api/dateien/${randomUUID()}?version=1`;
  expect((await merle.sende('PUT', pfad, { foto: 'x'.repeat(100) })).status).toBe(400);

  const geheim = await verschluessleDatei(schluessel, 'x', KLAR);
  for (const version of ['', 0, 'eins'])
    expect((await ladeHoch(merle, randomUUID(), geheim, version)).status).toBe(400);
  expect((await ladeHoch(merle, randomUUID(), geheim, 2)).status).toBe(409);
  expect((await ladeHoch(merle, 'keine-id', geheim)).status).toBe(400);
  for (const falsch of ['keine-id', '..%2f..%2fetc%2fpasswd'])
    expect(await status(merle, falsch)).toBe(400);
  expect(await status(merle, randomUUID())).toBe(404);
  expect(await readdir(dateien)).toEqual([id]);
});

it('lässt sich wiederholen, und die Datei gehört dann genau einer Nachricht', async () => {
  const { merle, tarek } = await gruppe();
  const { id } = await neueDatei(merle);
  // Niemand sonst schreibt unter dieser Kennung oder verschickt die Datei.
  const anderes = await verschluessleDatei(schluessel, id, KLAR);
  expect((await ladeHoch(tarek, id, anderes)).status).toBe(409);
  expect((await schreibe(tarek, id)).status).toBe(409);
  // Bis zum Absenden zählt der letzte Versuch.
  const { geheim } = await neueDatei(merle, id);
  const gesendet = await schreibe(merle, id);
  expect(gesendet.status).toBe(201);

  // Kam nur die Antwort nicht an, schickt das Gerät alles noch einmal.
  expect((await ladeHoch(merle, id, anderes)).status).toBe(204);
  expect((await schreibe(merle, id, gesendet.id)).status).toBe(201);
  const antwort = await tarek.hole(`/api/dateien/${id}`);
  expect(new Uint8Array(await antwort.arrayBuffer())).toEqual(geheim);

  expect((await schreibe(merle, id)).status).toBe(409);
  expect((await schreibe(merle, randomUUID())).status).toBe(409);
  expect(await verlauf(merle)).toHaveLength(1);
});

it('entfernt beim Löschen für alle auch die Datei', async () => {
  const { merle, tarek, dateien } = await gruppe();
  const [weg, bleibt] = [await neueDatei(merle), await neueDatei(merle)];
  const nachricht = await schreibe(merle, weg.id);
  await schreibe(merle, bleibt.id);
  const pfad = `/api/nachrichten/${nachricht.id}`;

  // Nur für sich gelöscht oder ohne Berechtigung bleibt sie für alle da.
  expect((await tarek.sende('PUT', `${pfad}/versteckt`)).status).toBe(204);
  expect((await tarek.sende('DELETE', pfad)).status).toBe(403);
  expect(await status(merle, weg.id)).toBe(200);

  expect((await merle.sende('DELETE', pfad)).status).toBe(204);
  expect(await status(merle, weg.id)).toBe(404);
  expect(await readdir(dateien)).toEqual([bleibt.id]);
  expect(await status(tarek, bleibt.id)).toBe(200);
  expect((await merle.sende('DELETE', pfad)).status).toBe(204);
});

it('räumt nach einem Tag auf, was niemand abgeschickt hat, und sonst nichts', async () => {
  const { merle, sende, dateien } = await gruppe();
  // Was der Server nicht kennt, rührt er nicht an. Vielleicht stimmt nur die Datenbank nicht.
  const unbekannt = randomUUID();
  await writeFile(join(dateien, unbekannt), 'x');
  const stelleUhr = (zeit: string) => sende('PUT', '/api/test/uhr', { zeit });
  await stelleUhr('2031-05-04T10:00:00Z');
  const benutzt = await neueDatei(merle);
  await schreibe(merle, benutzt.id);
  const liegen = await neueDatei(merle);
  await stelleUhr('2031-05-05T09:00:00Z');
  const spaeter = await neueDatei(merle);
  expect(await status(merle, liegen.id)).toBe(200);
  await stelleUhr('2031-05-05T11:00:00Z');
  const zuletzt = await neueDatei(merle);
  expect(await status(merle, liegen.id)).toBe(404);
  expect((await readdir(dateien)).sort()).toEqual(
    [unbekannt, benutzt.id, spaeter.id, zuletzt.id].sort(),
  );
  expect(await readFile(join(dateien, benutzt.id))).toEqual(Buffer.from(benutzt.geheim));
});

/** Eine Ausgabe über 20 €, von Merle für sich und Tarek bezahlt. */
async function neueAusgabe(merle: Client, tarek: Client, datei?: string) {
  const [von, mit] = await Promise.all([merle, tarek].map(idVon));
  const id = randomUUID();
  const klar = { titel: 'Hotel' };
  const inhalt = await verschluessle(schluessel, stelleDerAusgabe(id, von!), klar);
  return { id, inhalt, betrag: 2000, bezahltVon: von, fuer: [von, mit], datei };
}
const ausgaben = async (client: Client) =>
  (await (await client.hole('/api/ausgaben')).json()) as GesendeteAusgabe[];

it('hebt einen Beleg auf, bis die Ausgabe gelöscht wird', async () => {
  const { merle, tarek, dateien } = await gruppe();
  const { id, geheim } = await neueDatei(merle);
  const ausgabe = await neueAusgabe(merle, tarek, id);
  const trageEin = (client: Client, neu: object) => client.sende('POST', '/api/ausgaben', neu);
  // Fremde oder unbekannte Dateien gelten nicht, und dann entsteht auch keine Ausgabe.
  expect((await trageEin(tarek, ausgabe)).status).toBe(409);
  expect((await trageEin(merle, { ...ausgabe, datei: randomUUID() })).status).toBe(409);
  expect(await ausgaben(merle)).toEqual([]);
  expect(await verlauf(merle)).toEqual([]);

  expect((await trageEin(merle, ausgabe)).status).toBe(201);
  // Kam nur die Antwort nicht an, schickt das Gerät alles noch einmal.
  expect((await ladeHoch(merle, id, geheim)).status).toBe(204);
  expect((await trageEin(merle, ausgabe)).status).toBe(201);
  expect(await ausgaben(tarek)).toHaveLength(1);
  const antwort = await tarek.hole(`/api/dateien/${id}`);
  expect(new Uint8Array(await antwort.arrayBuffer())).toEqual(geheim);

  const pfad = `/api/ausgaben/${ausgabe.id}`;
  expect((await tarek.sende('DELETE', pfad)).status).toBe(403);
  expect(await status(tarek, id)).toBe(200);
  expect((await merle.sende('DELETE', pfad)).status).toBe(204);
  expect(await status(merle, id)).toBe(404);
  expect(await readdir(dateien)).toEqual([]);
  expect((await merle.sende('DELETE', pfad)).status).toBe(204);
});

/** Tarek hat Merle 10 € gegeben, und sie hat nichts bekommen. Ida ist nicht beteiligt. */
async function ungeklaert() {
  const gruppeMitIda = await gruppe();
  const { merle, tarek } = gruppeMitIda;
  const ida = await gruppeMitIda.mitglied('Ida');
  await merle.sende('POST', '/api/ausgaben', await neueAusgabe(merle, tarek));
  const [an, von] = await Promise.all([merle, tarek].map(idVon));
  const id = randomUUID();
  const zahlung = { id, von, an, betrag: 1000, art: 'bar' };
  expect((await tarek.sende('POST', '/api/zahlungen', zahlung)).status).toBe(201);
  const tu = async (client: Client, aktion: string, mehr: object = {}) =>
    (await client.sende('POST', `/api/zahlungen/${id}/aktion`, { aktion, ...mehr })).status;
  const widersprich = async () => expect(await tu(merle, 'nichtsBekommen')).toBe(204);
  await widersprich();
  /** Ein Nachweis, wie ihn die App schickt, zur schon hochgeladenen Datei. */
  const nachweis = async (datei: string) => {
    const foto = { datei: { id: datei, version: 1, typ: 'image/jpeg' }, breite: 3, hoehe: 4 };
    const stelle = stelleDesNachweises(id, von!);
    return { datei, inhalt: await verschluessle(schluessel, stelle, { nachweis: foto }) };
  };
  const sieh = async (client: Client) =>
    ((await (await client.hole('/api/zahlungen')).json()) as GesendeteZahlung[])[0];
  return { ...gruppeMitIda, ida, id, tu, widersprich, nachweis, sieh };
}

it('gibt einen Nachweis nur den beiden Beteiligten, bis er im Chat steht', async () => {
  const { merle, tarek, ida, tu, widersprich, nachweis, sieh } = await ungeklaert();
  const { id, geheim } = await neueDatei(tarek);
  // Schon vor dem Fragen bekommt ihn niemand sonst.
  expect(await status(tarek, id)).toBe(200);
  for (const client of [merle, ida]) expect(await status(client, id)).toBe(404);

  const neu = await nachweis(id);
  expect(await tu(tarek, 'nochEinmalFragen', { nachweis: neu })).toBe(204);
  for (const client of [merle, tarek]) {
    expect((await sieh(client))!.nachweis).toEqual(neu.inhalt);
    const antwort = await client.hole(`/api/dateien/${id}`);
    expect(new Uint8Array(await antwort.arrayBuffer())).toEqual(geheim);
  }
  // Ida erfährt nicht einmal, dass es einen gibt.
  expect(await sieh(ida)).toMatchObject({ status: 'offen' });
  expect(await sieh(ida)).not.toHaveProperty('nachweis');
  expect(await status(ida, id)).toBe(404);

  await widersprich();
  expect(await status(ida, id)).toBe(404);
  expect(await tu(merle, 'inDenChat')).toBe(204);
  expect(await sieh(ida)).toMatchObject({ imChat: true, nachweis: neu.inhalt });
  expect(await status(ida, id)).toBe(200);
});

it('behält, ersetzt oder entfernt den Nachweis beim nächsten Fragen', async () => {
  const { merle, tarek, dateien, tu, widersprich, nachweis, sieh } = await ungeklaert();
  const erste = await neueDatei(tarek);
  const neu = await nachweis(erste.id);
  await tu(tarek, 'nochEinmalFragen', { nachweis: neu });
  await widersprich();
  expect(await tu(tarek, 'nochEinmalFragen')).toBe(204);
  expect((await sieh(merle))!.nachweis).toEqual(neu.inhalt);
  expect(await status(merle, erste.id)).toBe(200);

  await widersprich();
  const zweite = await neueDatei(tarek);
  const ersatz = await nachweis(zweite.id);
  expect(await tu(tarek, 'nochEinmalFragen', { nachweis: ersatz })).toBe(204);
  expect((await sieh(merle))!.nachweis).toEqual(ersatz.inhalt);
  expect(await readdir(dateien)).toEqual([zweite.id]);

  await widersprich();
  expect(await tu(tarek, 'nochEinmalFragen', { nachweis: null })).toBe(204);
  expect(await sieh(merle)).not.toHaveProperty('nachweis');
  expect(await readdir(dateien)).toEqual([]);
});

it('nimmt als Nachweis nur eine eigene, freie und verschlüsselte Datei', async () => {
  const { merle, tarek, tu, nachweis, sieh } = await ungeklaert();
  const fremd = await nachweis((await neueDatei(merle)).id);
  const benutzt = await neueDatei(tarek);
  await schreibe(tarek, benutzt.id);
  const frei = await nachweis((await neueDatei(tarek)).id);
  const frage = (neu: unknown) => tu(tarek, 'nochEinmalFragen', { nachweis: neu });
  for (const falsch of [
    fremd,
    await nachweis(benutzt.id),
    await nachweis(randomUUID()),
    { ...frei, inhalt: { ...frei.inhalt, version: 2 } },
  ])
    expect(await frage(falsch)).toBe(409);
  for (const falsch of ['bild', { datei: frei.datei }, { ...frei, foto: 'Kontoauszug' }])
    expect(await frage(falsch)).toBe(400);
  expect(await tu(tarek, 'zurueckziehen', { nachweis: frei })).toBe(400);
  expect(await sieh(merle)).toMatchObject({ status: 'ungeklaert' });
  expect(await frage(frei)).toBe(204);
});

it.each(['zurueckziehen', 'rueckgaengig'])(
  'entfernt beim Löschen der Zahlung auch den Nachweis (%s)',
  async (aktion) => {
    const { merle, tarek, dateien, tu, nachweis } = await ungeklaert();
    const { id } = await neueDatei(tarek);
    await tu(tarek, 'nochEinmalFragen', { nachweis: await nachweis(id) });
    if (aktion === 'rueckgaengig') {
      expect(await tu(merle, 'bestaetigen')).toBe(204);
      expect(await status(merle, id)).toBe(200);
    }
    const wer = aktion === 'rueckgaengig' ? merle : tarek;
    expect(await tu(wer, aktion)).toBe(204);
    expect(await status(merle, id)).toBe(404);
    expect(await readdir(dateien)).toEqual([]);
    expect(await tu(wer, aktion)).toBe(204);
  },
);
