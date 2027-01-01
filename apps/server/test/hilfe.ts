import { createECDH, randomBytes, randomUUID } from 'node:crypto';
import { on, once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Pushempfaenger } from '@cdp/regeln/schnittstelle';
import { neueTestdatenbank } from '@cdp/werkzeug/datenbank';
import type {} from '@cdp/werkzeug/vitest';
import { inject, onTestFinished } from 'vitest';
import WebSocket from 'ws';
import { liesEinstellungen } from '../src/einstellungen.ts';
import { richteEin } from '../src/zugang/einrichten.ts';
import { starteServer } from '../src/server.ts';

/** Spricht den Server an, wahlweise mit der Sitzung eines Mitglieds. */
export function neuerClient(adresse: string, cookie = '') {
  return {
    cookie,
    hole: (pfad: string) => fetch(adresse + pfad, { headers: { cookie } }),
    sende: (methode: string, pfad: string, inhalt?: unknown) =>
      fetch(adresse + pfad, {
        method: methode,
        headers: {
          cookie,
          'content-type':
            inhalt instanceof Uint8Array ? 'application/octet-stream' : 'application/json',
        },
        body:
          typeof inhalt === 'string' || inhalt instanceof Uint8Array
            ? (inhalt as string | Uint8Array<ArrayBuffer>)
            : JSON.stringify(inhalt),
      }),
    /** Öffnet eine WebSocket-Verbindung. Jeder Aufruf der Antwort wartet auf die nächste Nachricht. */
    async hoereZu() {
      const ws = new WebSocket(`${adresse.replace('http', 'ws')}/api/ws`, { headers: { cookie } });
      onTestFinished(() => ws.terminate());
      const nachrichten = on(ws, 'message', { close: ['close'] });
      await once(ws, 'open');
      return async (): Promise<unknown> => {
        const { value, done } = await nachrichten.next();
        return done ? 'getrennt' : JSON.parse(String(value?.[0]));
      };
    },
  };
}

export type Client = ReturnType<typeof neuerClient>;

/** Das Cookie aus einer Antwort, so wie der Browser es zurückschickt. */
export const cookieAus = (antwort: Response) =>
  antwort.headers.get('set-cookie')?.split(';')[0] ?? '';

/** So meldet der Browser ein Gerät an. */
export function geraet(): Pushempfaenger {
  const paar = createECDH('prime256v1');
  return {
    endpunkt: `https://fcm.googleapis.com/fcm/send/${randomUUID()}`,
    p256dh: paar.generateKeys('base64url'),
    auth: randomBytes(16).toString('base64url'),
  };
}

/** Ein leerer Ordner nur für diesen Test. */
export async function ordner() {
  const pfad = await mkdtemp(join(tmpdir(), 'cdp-server-'));
  onTestFinished(() => rm(pfad, { recursive: true, force: true }));
  return pfad;
}

/** Ein echter Server mit eigener, leerer Datenbank. Nach dem Test ist beides wieder weg. */
export async function testserver(umgebung: Record<string, string> = {}) {
  const datenbank = await neueTestdatenbank(inject('postgres'));
  onTestFinished(datenbank.loesche);
  const server = await starteServer(
    liesEinstellungen({
      DATABASE_URL: datenbank.url,
      PORT: '0',
      TESTUHR: 'an',
      TESTPOST: 'an',
      DATEIEN: umgebung.DATEIEN ?? (await ordner()),
      ...umgebung,
    }),
  );
  onTestFinished(server.stoppe);
  const adresse = `http://127.0.0.1:${server.port}`;
  const gast = neuerClient(adresse);

  /** Alle E-Mails, die an diese Adresse gegangen wären. */
  const post = async (an: string) =>
    (await (await gast.hole(`/api/test/post?an=${encodeURIComponent(an)}`)).json()) as {
      betreff: string;
      text: string;
    }[];
  const codeAn = async (an: string) =>
    (await post(an))
      .at(-1)!
      .text.match(/\d{4} \d{4}/)![0]
      .replace(' ', '');

  /** Löst den Code ein, der nach der Anfrage an die Adresse ging. */
  async function bestaetige(anfrage: Response, email: string) {
    const { versuch } = (await anfrage.json()) as { versuch: string };
    return gast.sende('POST', '/api/sitzung', { versuch, code: await codeAn(email) });
  }
  const melde = async (email: string) =>
    neuerClient(
      adresse,
      cookieAus(await bestaetige(await gast.sende('POST', '/api/anmeldung', { email }), email)),
    );

  let erstes: Client | undefined;
  return {
    ...gast,
    datenbank,
    port: server.port,
    adresse,
    post,
    codeAn,
    bestaetige,
    /** Meldet ein Mitglied auf einem weiteren Gerät an. */
    melde,
    /** Ein neues, angemeldetes Mitglied. Das erste wird eingerichtet, alle weiteren eingeladen. */
    async mitglied(name: string): Promise<Client> {
      const email = `${name.toLowerCase()}@example.org`;
      if (!erstes) {
        await richteEin(datenbank.url, { name, email });
        return (erstes = await melde(email));
      }
      const { token } = (await (await erstes.sende('POST', '/api/einladungen')).json()) as {
        token: string;
      };
      const anfrage = await gast.sende('POST', '/api/beitritt', { token, name, email });
      return neuerClient(adresse, cookieAus(await bestaetige(anfrage, email)));
    },
  };
}
