import { once } from 'node:events';
import { createServer, type AddressInfo } from 'node:net';
import { expect, it, onTestFinished } from 'vitest';
import { richteEin } from '../src/zugang/einrichten.ts';
import { testserver } from './hilfe.ts';

/** Nimmt E-Mails an wie ein echter SMTP-Server und hält nur ihren Text fest. */
async function postamt() {
  const briefe: string[] = [];
  const server = createServer((s) => {
    let rest = '';
    let brief: string | undefined;
    s.on('error', () => {});
    s.write('220 test\r\n');
    s.on('data', (stueck) => {
      rest += stueck;
      for (let ende; (ende = rest.indexOf('\r\n')) >= 0; rest = rest.slice(ende + 2)) {
        const zeile = rest.slice(0, ende);
        if (brief !== undefined) {
          if (zeile !== '.') brief += `${zeile}\n`;
          else {
            briefe.push(brief);
            brief = undefined;
            s.write('250 ok\r\n');
          }
        } else if (zeile === 'DATA') {
          brief = '';
          s.write('354 los\r\n');
        } else if (zeile === 'QUIT') s.end('221 ade\r\n');
        else s.write('250 ok\r\n');
      }
    });
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  onTestFinished(() => void server.close());
  return { briefe, url: `smtp://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

const BETRIEB = { TESTUHR: 'aus', TESTPOST: 'aus', MAIL_VON: 'club@example.org' };

it('schickt den Code im Betrieb per E-Mail und das Cookie nur über HTTPS', async () => {
  const { briefe, url } = await postamt();
  const { sende, hole, datenbank } = await testserver({
    ...BETRIEB,
    NODE_ENV: 'production',
    MAIL_URL: url,
  });
  await richteEin(datenbank.url, { name: 'Merle', email: 'merle@example.org' });
  const anfrage = await sende('POST', '/api/anmeldung', { email: 'merle@example.org' });
  const { versuch } = (await anfrage.json()) as { versuch: string };
  await expect.poll(() => briefe.length).toBe(1);
  expect(briefe[0]).toMatch(/^From: club@example\.org$/m);
  expect(briefe[0]).toMatch(/^To: merle@example\.org$/m);
  const code = briefe[0]!.match(/^Dein Code: (\d{4} \d{4})$/m)![1]!;
  // Der Code steht schon im Betreff. Wegen des Umlauts ist der kodiert, mit `_` statt Leerzeichen.
  expect(briefe[0]).toContain(`Subject: =?UTF-8?Q?${code.replace(' ', '_')}_ist_dein_Code_`);
  const antwort = await sende('POST', '/api/sitzung', { versuch, code });
  expect(antwort.status).toBe(200);
  expect(antwort.headers.get('set-cookie')).toMatch(/; Secure/);
  // Ohne Sitzung gibt es die Testpost nicht, auch nicht als Hinweis.
  expect((await hole('/api/test/post?an=merle@example.org')).status).toBe(401);
});

it('verschickt außerhalb des Betriebs nichts, auch wenn ein Postausgang eingestellt ist', async () => {
  const { briefe, url } = await postamt();
  const { sende, datenbank } = await testserver({ ...BETRIEB, MAIL_URL: url });
  await richteEin(datenbank.url, { name: 'Merle', email: 'merle@example.org' });
  expect((await sende('POST', '/api/anmeldung', { email: 'merle@example.org' })).status).toBe(200);
  await new Promise((fertig) => setTimeout(fertig, 300));
  expect(briefe).toEqual([]);
});
