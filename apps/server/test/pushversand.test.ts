import { createDecipheriv, createECDH, hkdfSync, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { generateVAPIDKeys } from 'web-push';
import { expect, it, onTestFinished } from 'vitest';
import { webPush } from '../src/push/versand.ts';

/** Nimmt Push-Nachrichten an wie der Dienst eines Browsers und antwortet mit `status`. */
async function pushdienst() {
  const angekommen: { kopf: IncomingHttpHeaders; inhalt: Buffer }[] = [];
  const dienst = { status: 201, angekommen, adresse: '' };
  const server = createServer(async (req, res) => {
    const teile: Buffer[] = [];
    for await (const teil of req) teile.push(teil);
    angekommen.push({ kopf: req.headers, inhalt: Buffer.concat(teile) });
    res.writeHead(dienst.status, { location: '/woanders' }).end();
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  onTestFinished(() => void server.close());
  dienst.adresse = `http://127.0.0.1:${(server.address() as AddressInfo).port}/push/geraet`;
  return dienst;
}

/** Entschlüsselt wie ein Browser, nach RFC 8188 und RFC 8291. */
function entschluessle(paket: Buffer, paar: ReturnType<typeof createECDH>, auth: Buffer) {
  const salz = paket.subarray(0, 16);
  const ende = 21 + paket[20]!;
  const absender = paket.subarray(21, ende);
  const hkdf = (schluessel: Buffer, salz: Buffer, wozu: string | Buffer, laenge: number) =>
    Buffer.from(hkdfSync('sha256', schluessel, salz, wozu, laenge));
  const wozu = Buffer.concat([Buffer.from('WebPush: info\0'), paar.getPublicKey(), absender]);
  const geheim = hkdf(paar.computeSecret(absender), auth, wozu, 32);
  const schluessel = hkdf(geheim, salz, 'Content-Encoding: aes128gcm\0', 16);
  const nonce = hkdf(geheim, salz, 'Content-Encoding: nonce\0', 12);
  const entziffern = createDecipheriv('aes-128-gcm', schluessel, nonce);
  entziffern.setAuthTag(paket.subarray(-16));
  const klar = Buffer.concat([entziffern.update(paket.subarray(ende, -16)), entziffern.final()]);
  // Am Ende steht ein Trennzeichen.
  return JSON.parse(klar.subarray(0, klar.lastIndexOf(2)).toString());
}

const NACHRICHT = { titel: 'Neue Nachricht von Merle', pfad: '/chat', gruppe: 'chat/merle' };

async function aufbau() {
  const dienst = await pushdienst();
  const { publicKey: oeffentlich, privateKey: geheim } = generateVAPIDKeys();
  const versand = webPush({ oeffentlich, geheim, kontakt: 'Club <club@example.org>' });
  const paar = createECDH('prime256v1');
  const p256dh = paar.generateKeys('base64url');
  const auth = randomBytes(16);
  const an = { endpunkt: dienst.adresse, p256dh, auth: auth.toString('base64url') };
  return { dienst, versand, paar, auth, an, oeffentlich };
}

it('verschlüsselt so, dass nur das Gerät sie liest, und weist sich beim Pushdienst aus', async () => {
  const { dienst, versand, paar, auth, an, oeffentlich } = await aufbau();
  expect(await versand.sende(an, NACHRICHT)).toBe('angenommen');
  const [{ kopf, inhalt }] = dienst.angekommen as [(typeof dienst.angekommen)[0]];
  expect(entschluessle(inhalt, paar, auth)).toEqual(NACHRICHT);
  // Der Pushdienst selbst erfährt weder, von wem sie ist, noch, worum es geht.
  expect(JSON.stringify(kopf) + inhalt.toString('latin1')).not.toMatch(/merle|chat/i);

  const [, token, schluessel] = kopf.authorization!.match(/^vapid t=(.+), ?k=(.+)$/)!;
  expect(schluessel).toBe(oeffentlich);
  const angaben = JSON.parse(Buffer.from(token!.split('.')[1]!, 'base64url').toString());
  expect(angaben).toMatchObject({
    aud: new URL(dienst.adresse).origin,
    sub: 'mailto:club@example.org',
  });
});

it('erkennt ungültige Empfänger und hält eine Störung nicht für einen', async () => {
  const { dienst, versand, an } = await aufbau();
  for (const status of [404, 410]) {
    dienst.status = status;
    expect(await versand.sende(an, NACHRICHT)).toBe('ungueltig');
  }
  for (const status of [307, 403, 429, 503]) {
    dienst.status = status;
    await expect(versand.sende(an, NACHRICHT), `${status}`).rejects.toThrow();
  }
  // Einer Umleitung folgt er nicht.
  expect(dienst.angekommen).toHaveLength(6);
});
