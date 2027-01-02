import type {
  Geraet,
  Geraeteanmeldung,
  Geraetecode,
  Geraetecodestand,
} from '@cdp/regeln/schnittstelle';
import { neuerAusweis, neuesPaar, oeffentlicherTeil } from '@cdp/regeln/schluesselwechsel';
import { neuerSchluessel } from '@cdp/regeln/verschluesselung';
import { Client as Pg } from 'pg';
import { expect, it, onTestFinished } from 'vitest';
import { cookieAus, neuerClient, testserver, type Client } from './hilfe.ts';

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1';

const json = async <T>(antwort: Promise<Response>) => (await (await antwort).json()) as T;
const status = async (antwort: Promise<Response>) => (await antwort).status;

/** Merle hat Handy und Laptop, und der Schlüssel der Gruppe gilt. */
async function merlesGeraete(umgebung?: Record<string, string>) {
  const server = await testserver(umgebung);
  const handy = await server.mitglied('Merle');
  const schluessel = neuerSchluessel(1);
  const { version, kennung } = schluessel;
  expect(await status(handy.sende('POST', '/api/schluessel', { version, kennung }))).toBe(204);
  const laptop = await server.melde('merle@example.org');
  return {
    ...server,
    schluessel,
    handy,
    laptop,
    stelleUhr: (zeit: string) => server.sende('PUT', '/api/test/uhr', { zeit }),
    /** Ein Gerät ohne Sitzung schickt, was im QR-Code stand. */
    loeseEin: (geheimnis: string, kopf: Record<string, string> = {}) =>
      fetch(`${server.adresse}/api/sitzung/geraetecode`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'user-agent': IPHONE, ...kopf },
        body: JSON.stringify({ geheimnis }),
      }),
  };
}

const zeige = (client: Client) =>
  json<Geraetecode>(client.sende('POST', '/api/geraetecode', { version: 1 }));
const stand = (client: Client, { id }: Geraetecode) =>
  json<Geraetecodestand>(client.hole(`/api/geraetecode/${id}`));
const geraete = (client: Client) => json<Geraet[]>(client.hole('/api/geraete'));

it('meldet ein eigenes Gerät an und sagt dem zeigenden, welches es war', async () => {
  const { handy, laptop, adresse, schluessel, loeseEin } = await merlesGeraete();
  const code = await zeige(handy);
  expect(await stand(handy, code)).toEqual({ gilt: true });
  const amHandy = await handy.hoereZu();

  const antwort = await loeseEin(code.geheimnis);
  expect(antwort.status).toBe(200);
  const { ich, stand: schluesselstand } = (await antwort.json()) as Geraeteanmeldung;
  expect(ich).toMatchObject({ name: 'Merle', email: 'merle@example.org' });
  expect(schluesselstand).toEqual({ version: 1, kennung: schluessel.kennung });
  const neu = (await geraete(handy)).find((g) => g.name === 'Safari auf iPhone')!;
  const neues = neuerClient(adresse, cookieAus(antwort));
  expect(await json(neues.hole('/api/ich'))).toEqual(ich);

  expect(await amHandy()).toEqual({ art: 'aenderung', bereich: 'geraete' });
  expect(await stand(handy, code)).toEqual({ gilt: false, angemeldet: 'Safari auf iPhone' });
  // Das erfährt nur das Gerät, das den Code gezeigt hat.
  expect(await stand(laptop, code)).toEqual({ gilt: false });

  expect(await status(handy.sende('DELETE', `/api/geraete/${neu.id}`, {}))).toBe(204);
  expect(await status(neues.hole('/api/ich'))).toBe(401);
});

it('gibt dem neuen Gerät wie jedem anderen künftige Schlüssel', async () => {
  const { handy, adresse, schluessel, loeseEin } = await merlesGeraete();
  const antwort = await loeseEin((await zeige(handy)).geheimnis);
  const neues = neuerClient(adresse, cookieAus(antwort));
  const { id } = (await geraete(neues)).find((g) => g.dieses)!;
  const ausweis = await neuerAusweis(schluessel, id, await oeffentlicherTeil(await neuesPaar()));
  expect(await status(neues.sende('PUT', '/api/schluessel/ausweis', ausweis))).toBe(204);
  const empfaenger = await json<{ id: string }[]>(handy.hole('/api/schluessel/empfaenger'));
  expect(empfaenger.map((e) => e.id)).toContain(id);
});

it('lässt einen Code nur einmal und nur 60 Sekunden lang gelten', async () => {
  const { handy, stelleUhr, loeseEin } = await merlesGeraete();
  await stelleUhr('2031-05-04T10:00:00Z');
  const erster = await zeige(handy);
  await stelleUhr('2031-05-04T10:00:58Z');
  expect((await loeseEin(erster.geheimnis)).status).toBe(200);
  expect((await loeseEin(erster.geheimnis)).status).toBe(410);

  await stelleUhr('2031-05-04T10:05:00Z');
  const zweiter = await zeige(handy);
  await stelleUhr('2031-05-04T10:06:01Z');
  const zuSpaet = await loeseEin(zweiter.geheimnis);
  expect(zuSpaet.status).toBe(410);
  expect(cookieAus(zuSpaet)).toBe('');
  expect(await stand(handy, zweiter)).toEqual({ gilt: false });
});

it('meldet nur eines an, wenn zwei Geräte denselben Code zugleich scannen', async () => {
  const { handy, hole, loeseEin } = await merlesGeraete();
  const { geheimnis } = await zeige(handy);
  // Öffnet vorher genug Verbindungen zur Datenbank, sonst kommen die Anfragen dort nacheinander an.
  await Promise.all(Array.from({ length: 10 }, () => hole('/api/zustand')));
  const antworten = await Promise.all(Array.from({ length: 4 }, () => loeseEin(geheimnis)));
  expect(antworten.map((a) => a.status).sort()).toEqual([200, 410, 410, 410]);
  expect(await geraete(handy)).toHaveLength(3);
});

it('macht mit einem neuen Code und beim Schließen den bisherigen ungültig', async () => {
  const { handy, laptop, mitglied, loeseEin } = await merlesGeraete();
  const erster = await zeige(handy);
  const zweiter = await zeige(handy);
  expect((await loeseEin(erster.geheimnis)).status).toBe(410);
  // Auch einer auf einem anderen eigenen Gerät, und das zeigende erfährt es.
  const amHandy = await handy.hoereZu();
  const dritter = await zeige(laptop);
  expect(await amHandy()).toEqual({ art: 'aenderung', bereich: 'geraete' });
  expect(await stand(handy, zweiter)).toEqual({ gilt: false });
  expect((await loeseEin(zweiter.geheimnis)).status).toBe(410);

  // Die Codes anderer Mitglieder bleiben davon unberührt, und schließen kann man nur eigene.
  const tarek = await mitglied('Tarek');
  const vonTarek = await zeige(tarek);
  expect(await stand(laptop, dritter)).toEqual({ gilt: true });
  expect(await status(tarek.sende('DELETE', `/api/geraetecode/${dritter.id}`))).toBe(204);
  expect(await stand(laptop, dritter)).toEqual({ gilt: true });
  expect(await status(laptop.sende('DELETE', `/api/geraetecode/${dritter.id}`))).toBe(204);
  expect((await loeseEin(dritter.geheimnis)).status).toBe(410);
  expect((await loeseEin(vonTarek.geheimnis)).status).toBe(200);
});

it('lässt von gleichzeitig angeforderten Codes nur einen gelten', async () => {
  const { handy, datenbank } = await merlesGeraete();
  const pg = new Pg({ connectionString: datenbank.url });
  await pg.connect();
  onTestFinished(() => pg.end());
  // Hält das Speichern auf, bis beide Anfragen so weit sind, wie sie kommen.
  await pg.query('BEGIN');
  await pg.query('SELECT id FROM sitzungen FOR UPDATE');
  const angefordert = Promise.all([zeige(handy), zeige(handy)]);
  const wartende = async () =>
    (
      await pg.query(
        `SELECT DISTINCT l.pid FROM pg_locks l JOIN pg_stat_activity a USING (pid)
         WHERE NOT l.granted AND a.datname = current_database()`,
      )
    ).rowCount;
  await expect.poll(wartende, { timeout: 4000 }).toBe(2);
  await pg.query('COMMIT');
  const staende = await Promise.all((await angefordert).map((c) => stand(handy, c)));
  expect(staende.filter((s) => s.gilt)).toHaveLength(1);
});

it('widerruft einen offenen Code, wenn das zeigende Gerät abgemeldet wird', async () => {
  const { handy, laptop, loeseEin } = await merlesGeraete();
  const { geheimnis } = await zeige(laptop);
  const { id } = (await geraete(handy)).find((g) => !g.dieses)!;
  expect(await status(handy.sende('DELETE', `/api/geraete/${id}`, {}))).toBe(204);
  expect((await loeseEin(geheimnis)).status).toBe(410);
});

it('widerruft einen offenen Code, wenn sich das zeigende Gerät selbst abmeldet', async () => {
  const { handy, loeseEin } = await merlesGeraete();
  const { geheimnis } = await zeige(handy);
  expect(await status(handy.sende('DELETE', '/api/sitzung'))).toBe(204);
  expect((await loeseEin(geheimnis)).status).toBe(410);
});

it('widerruft einen offenen Code, wenn das Mitglied die Gruppe verlässt', async () => {
  const { handy, schluessel, mitglied, melde, loeseEin } = await merlesGeraete();
  // Jemand muss bleiben, der den Schlüssel hat.
  const { id } = (await geraete(handy)).find((g) => g.dieses)!;
  const ausweis = await neuerAusweis(schluessel, id, await oeffentlicherTeil(await neuesPaar()));
  expect(await status(handy.sende('PUT', '/api/schluessel/ausweis', ausweis))).toBe(204);
  await mitglied('Tarek');
  const tareksHandy = await melde('tarek@example.org');
  const tareksLaptop = await melde('tarek@example.org');
  const { geheimnis } = await zeige(tareksHandy);
  expect(await status(tareksLaptop.sende('DELETE', '/api/ich'))).toBe(204);
  expect((await loeseEin(geheimnis)).status).toBe(410);
});

it('widerruft einen offenen Code, sobald sein Schlüssel nicht mehr für Neues gilt', async () => {
  const { handy, mitglied, loeseEin } = await merlesGeraete();
  const tarek = await mitglied('Tarek');
  const { geheimnis } = await zeige(handy);
  // Das neue Gerät könnte sonst nichts senden und bekäme den nächsten Schlüssel nicht.
  expect(await status(tarek.sende('DELETE', '/api/sitzung'))).toBe(204);
  expect((await loeseEin(geheimnis)).status).toBe(410);
  expect(await status(handy.sende('POST', '/api/geraetecode', { version: 1 }))).toBe(409);
});

it('begrenzt die Versuche je Absender, zählt gelungene aber nicht mit', async () => {
  const { handy, stelleUhr, loeseEin } = await merlesGeraete({ PROXY: 'loopback' });
  await stelleUhr('2031-05-04T10:00:00Z');
  const von = (absender: string, geheimnis: string) =>
    loeseEin(geheimnis, { 'x-forwarded-for': absender });
  expect((await von('203.0.113.7', (await zeige(handy)).geheimnis)).status).toBe(200);
  const geraten = await Promise.all(
    Array.from({ length: 25 }, (_, i) => von('203.0.113.7', `geraten${i}`)),
  );
  expect(geraten.map((a) => a.status).sort()).toEqual([
    ...Array(20).fill(410),
    ...Array(5).fill(429),
  ]);
  const { geheimnis } = await zeige(handy);
  expect((await von('203.0.113.7', geheimnis)).status).toBe(429);
  expect((await von('198.51.100.20', geheimnis)).status).toBe(200);
  await stelleUhr('2031-05-04T11:01:00Z');
  expect((await von('203.0.113.7', (await zeige(handy)).geheimnis)).status).toBe(200);
});

it('speichert nur einen Hash und nimmt den Schlüssel der Gruppe nicht an', async () => {
  const { handy, datenbank, schluessel, sende } = await merlesGeraete();
  const { geheimnis } = await zeige(handy);
  const pg = new Pg({ connectionString: datenbank.url });
  await pg.connect();
  onTestFinished(() => pg.end());
  const { rows } = await pg.query('SELECT g::text AS zeile FROM geraetecodes g');
  expect(rows).toHaveLength(1);
  expect(JSON.stringify(rows)).not.toContain(geheimnis);

  const mit = { schluessel: schluessel.geheimnis };
  const versehen = handy.sende('POST', '/api/geraetecode', { version: 1, ...mit });
  expect(await status(versehen)).toBe(400);
  expect(await status(sende('POST', '/api/sitzung/geraetecode', { geheimnis, ...mit }))).toBe(400);
});

it('beendet beim Anmelden eine Sitzung, die das Gerät noch hatte', async () => {
  const { handy, laptop, loeseEin } = await merlesGeraete();
  const { geheimnis } = await zeige(handy);
  expect((await loeseEin(geheimnis, { cookie: laptop.cookie })).status).toBe(200);
  expect(await status(laptop.hole('/api/ich'))).toBe(401);
  expect(await geraete(handy)).toHaveLength(2);
});

it('zeigt ohne Sitzung keinen Code', async () => {
  const { sende, hole } = await merlesGeraete();
  const pfad = '/api/geraetecode/00000000-0000-4000-8000-000000000000';
  expect(await status(sende('POST', '/api/geraetecode', { version: 1 }))).toBe(401);
  expect(await status(hole(pfad))).toBe(401);
  expect(await status(sende('DELETE', pfad))).toBe(401);
});
