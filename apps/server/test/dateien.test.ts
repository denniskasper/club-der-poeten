import { randomUUID } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  DATEI_HOECHSTENS,
  stelleImChat,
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

async function schreibe(client: Client, datei?: string, id: string = randomUUID()) {
  const ich = (await (await client.hole('/api/ich')).json()) as Ich;
  const inhalt = await verschluessle(schluessel, stelleImChat(id, ich.id), { text: '' });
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
