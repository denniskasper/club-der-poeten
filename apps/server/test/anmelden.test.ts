import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { cookieAus, testserver } from './hilfe.ts';

const ORDNER = fileURLToPath(new URL('..', import.meta.url));

const richteEin = (url: string, name: string, email: string) =>
  promisify(execFile)(process.execPath, ['src/einrichten.ts', '--name', name, '--email', email], {
    cwd: ORDNER,
    env: { PATH: process.env.PATH, DATABASE_URL: url },
  });

// Startet zwei echte Prozesse, das dauert auf einem ausgelasteten Rechner.
it('legt beim Einrichten das erste Mitglied an, und nur das erste', async () => {
  const { datenbank, melde } = await testserver();
  await richteEin(datenbank.url, 'Merle', 'Merle@Example.org');
  await expect(richteEin(datenbank.url, 'Tarek', 'tarek@example.org')).rejects.toThrow(
    /schon ein Mitglied/,
  );

  const merle = await melde('merle@example.org');
  const ich = { id: expect.any(String), name: 'Merle', kuerzel: 'Me' };
  expect(await (await merle.hole('/api/ich')).json()).toEqual({
    ...ich,
    email: 'merle@example.org',
  });
  expect(await (await merle.hole('/api/mitglieder')).json()).toEqual([ich]);
}, 30_000);

it('lehnt beim Einrichten eine ungültige E-Mail-Adresse ab', async () => {
  const { datenbank } = await testserver();
  await expect(richteEin(datenbank.url, 'Merle', 'merle')).rejects.toThrow(/--email/);
}, 30_000);

it('meldet auch mit anders geschriebener Adresse an', async () => {
  const { mitglied, sende, bestaetige } = await testserver();
  await mitglied('Merle');
  const anfrage = await sende('POST', '/api/anmeldung', { email: ' MERLE@example.org ' });
  expect((await bestaetige(anfrage, 'merle@example.org')).status).toBe(200);
});

it('antwortet bekannten und unbekannten Adressen gleich, schreibt aber nur Mitgliedern', async () => {
  const { mitglied, sende, post } = await testserver();
  await mitglied('Merle');
  const bekannt = 'merle@example.org';
  const fremd = 'fremd@example.org';

  /** Alles, was jemand von außen sieht, wenn er eine Adresse ausprobiert. */
  async function probiere(email: string) {
    const gesehen: unknown[] = [];
    const merke = async (a: Response) => {
      const inhalt = (await a.json()) as Record<string, unknown>;
      gesehen.push([
        a.status,
        [...a.headers.keys()],
        { ...inhalt, versuch: typeof inhalt.versuch },
      ]);
      return inhalt;
    };
    const { versuch } = await merke(await sende('POST', '/api/anmeldung', { email }));
    for (let i = 0; i < 6; i++)
      await merke(await sende('POST', '/api/sitzung', { versuch, code: '00000000' }));
    for (let i = 0; i < 6; i++) await merke(await sende('POST', '/api/anmeldung', { email }));
    return gesehen;
  }
  // Merle wartet gerade selbst auf einen Code. Auch das darf niemand merken.
  await sende('POST', '/api/anmeldung', { email: bekannt });
  expect(await probiere(bekannt)).toEqual(await probiere(fremd));
  // Der erste Code war der zum Einrichten, danach gibt es höchstens fünf.
  expect(await post(bekannt)).toHaveLength(6);
  expect(await post(fremd)).toEqual([]);
});

it('lässt einen Code nur einmal und nur zehn Minuten lang gelten', async () => {
  const { mitglied, sende, codeAn } = await testserver();
  await mitglied('Merle');
  const email = 'merle@example.org';
  const fordere = async () => {
    const { versuch } = (await (await sende('POST', '/api/anmeldung', { email })).json()) as {
      versuch: string;
    };
    return { versuch, code: await codeAn(email) };
  };
  await sende('PUT', '/api/test/uhr', { zeit: '2031-05-04T10:00:00Z' });

  const erster = await fordere();
  await sende('PUT', '/api/test/uhr', { zeit: '2031-05-04T10:09:00Z' });
  expect((await sende('POST', '/api/sitzung', erster)).status).toBe(200);
  expect((await sende('POST', '/api/sitzung', erster)).status).toBe(410);

  const zweiter = await fordere();
  await sende('PUT', '/api/test/uhr', { zeit: '2031-05-04T10:20:00Z' });
  const zuSpaet = await sende('POST', '/api/sitzung', zweiter);
  expect(zuSpaet.status).toBe(410);
  expect(cookieAus(zuSpaet)).toBe('');
});

it('lässt nach fünf falschen Codes auch den richtigen nicht mehr gelten', async () => {
  const { mitglied, sende, codeAn } = await testserver();
  await mitglied('Merle');
  const email = 'merle@example.org';
  const { versuch } = (await (await sende('POST', '/api/anmeldung', { email })).json()) as {
    versuch: string;
  };
  const code = await codeAn(email);
  const falsch = code === '00000000' ? '00000001' : '00000000';
  // Gleichzeitig, damit sich die Grenze nicht umgehen lässt.
  const antworten = await Promise.all(
    Array.from({ length: 12 }, () => sende('POST', '/api/sitzung', { versuch, code: falsch })),
  );
  const status = antworten.map((a) => a.status).sort();
  expect(status).toEqual([400, 400, 400, 400, ...Array(8).fill(410)]);
  expect((await sende('POST', '/api/sitzung', { versuch, code })).status).toBe(410);
});

it('verschickt höchstens fünf Codes je Stunde an eine Adresse', async () => {
  const { mitglied, sende, post } = await testserver();
  await mitglied('Merle');
  await sende('PUT', '/api/test/uhr', { zeit: '2031-05-04T10:00:00Z' });
  const email = 'merle@example.org';
  const bisher = (await post(email)).length;
  const fordere = () => sende('POST', '/api/anmeldung', { email });
  const antworten = await Promise.all(Array.from({ length: 8 }, fordere));
  // Dass es zu viele wurden, steht nicht in der Antwort: Es verriete, dass jemand die Adresse benutzt.
  expect(antworten.map((a) => a.status)).toEqual(Array(8).fill(200));
  expect(await post(email)).toHaveLength(bisher + 5);
  await sende('PUT', '/api/test/uhr', { zeit: '2031-05-04T11:01:00Z' });
  await fordere();
  expect(await post(email)).toHaveLength(bisher + 6);
});

it('lässt einen Code auch dann nur einmal gelten, wenn er gleichzeitig ankommt', async () => {
  const { mitglied, sende, hole, codeAn } = await testserver();
  await mitglied('Merle');
  const email = 'merle@example.org';
  const { versuch } = (await (await sende('POST', '/api/anmeldung', { email })).json()) as {
    versuch: string;
  };
  const code = await codeAn(email);
  // Öffnet vorher genug Verbindungen zur Datenbank, sonst kommen die Codes dort nacheinander an.
  await Promise.all(Array.from({ length: 10 }, () => hole('/api/zustand')));
  const antworten = await Promise.all(
    Array.from({ length: 4 }, () => sende('POST', '/api/sitzung', { versuch, code })),
  );
  expect(antworten.map((a) => a.status).sort()).toEqual([200, 410, 410, 410]);
});

it('bleibt angemeldet, bis man sich abmeldet, und zwar nur auf diesem Gerät', async () => {
  const { mitglied, melde, sende } = await testserver();
  const handy = await mitglied('Merle');
  const laptop = await melde('merle@example.org');
  await sende('PUT', '/api/test/uhr', { zeit: '2031-05-04T10:00:00Z' });
  const antwort = await handy.hole('/api/ich');
  expect(antwort.status).toBe(200);
  // Jeder Besuch verlängert das Cookie, JavaScript kommt nicht heran.
  expect(antwort.headers.get('set-cookie')).toMatch(/Max-Age=\d{8}; .*HttpOnly; SameSite=Lax/);

  const amHandy = await handy.hoereZu();
  const amLaptop = await laptop.hoereZu();
  expect((await handy.sende('DELETE', '/api/sitzung')).status).toBe(204);
  expect(await amHandy()).toBe('getrennt');
  expect((await handy.hole('/api/ich')).status).toBe(401);
  await expect(handy.hoereZu()).rejects.toThrow(/401/);

  expect((await laptop.hole('/api/ich')).status).toBe(200);
  await sende('PUT', '/api/test/uhr', { zeit: null });
  for (const bereich of ['geraete', 'schluessel'])
    expect(await amLaptop()).toEqual({ art: 'aenderung', bereich });
  expect(await amLaptop()).toEqual({ art: 'aenderung' });
});

it.each(['', 'sitzung=', 'sitzung=erfunden', 'anderes=1; sitzung=%zz'])(
  'liefert ohne gültige Sitzung nichts über die Gruppe: „%s“',
  async (cookie) => {
    const { mitglied, adresse } = await testserver();
    await mitglied('Merle');
    for (const [methode, pfad] of [
      ['GET', '/api/ich'],
      ['GET', '/api/mitglieder'],
      ['GET', '/api/einladungen'],
      ['POST', '/api/einladungen'],
      ['DELETE', '/api/einladungen/00000000-0000-4000-8000-000000000000'],
      ['DELETE', '/api/sitzung'],
      // Auch nicht, welche Adressen es gibt.
      ['GET', '/api/gibtsnicht'],
    ]) {
      const antwort = await fetch(adresse + pfad, { method: methode, headers: { cookie } });
      expect(antwort.status, `${methode} ${pfad}`).toBe(401);
      expect(await antwort.json()).toEqual({ fehler: 'Nicht angemeldet' });
    }
    const { default: WebSocket } = await import('ws');
    const ws = new WebSocket(`${adresse.replace('http', 'ws')}/api/ws`, { headers: { cookie } });
    const gemeldet = await new Promise((fertig) => {
      ws.on('error', (fehler) => fertig(fehler.message));
      ws.on('open', () => fertig('offen'));
    });
    expect(gemeldet).toMatch(/401/);
  },
);
