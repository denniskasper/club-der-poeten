import { Client as Pg } from 'pg';
import { expect, it, onTestFinished } from 'vitest';
import { testserver, type Client } from './hilfe.ts';

const ladeEin = async (von: Client) => {
  const antwort = await von.sende('POST', '/api/einladungen');
  expect(antwort.status).toBe(201);
  return (await antwort.json()) as { id: string; token: string; laeuftAb: string };
};
const offene = async (client: Client) =>
  (await (await client.hole('/api/einladungen')).json()) as unknown[];

it('nimmt eine eingeladene Person mit Name und bestätigter Adresse auf', async () => {
  const { mitglied, sende, bestaetige } = await testserver();
  const merle = await mitglied('Merle');
  const { token } = await ladeEin(merle);
  const naechste = await merle.hoereZu();

  const email = 'tarek@example.org';
  const anfrage = await sende('POST', '/api/beitritt', { token, name: ' Tarek ', email });
  // Ohne Code gehört noch niemand dazu.
  expect(await (await merle.hole('/api/mitglieder')).json()).toHaveLength(1);

  const antwort = await bestaetige(anfrage, email);
  expect(antwort.status).toBe(200);
  expect(await antwort.json()).toMatchObject({ name: 'Tarek', kuerzel: 'Ta', email });
  expect(await naechste()).toEqual({ art: 'aenderung', bereich: 'mitglieder' });
  expect(await (await merle.hole('/api/mitglieder')).json()).toMatchObject([
    { name: 'Merle' },
    { name: 'Tarek' },
  ]);
});

it('gibt den Link nur einmal heraus und zeigt allen, welche Einladungen offen sind', async () => {
  const { mitglied, datenbank } = await testserver();
  const merle = await mitglied('Merle');
  const tarek = await mitglied('Tarek');
  const { id, token, laeuftAb } = await ladeEin(tarek);
  const { id: vonTarek } = (await (await tarek.hole('/api/ich')).json()) as { id: string };

  const antwort = await (await merle.hole('/api/einladungen')).text();
  expect(JSON.parse(antwort)).toEqual([{ id, von: vonTarek, laeuftAb }]);
  expect(antwort).not.toContain(token);
  // Was in der Datenbank steht, reicht nicht zum Beitreten.
  const pg = new Pg({ connectionString: datenbank.url });
  await pg.connect();
  onTestFinished(() => pg.end());
  const { rows } = await pg.query('SELECT e::text AS zeile FROM einladungen e');
  expect(rows.map((r) => r.zeile).join()).toContain(id);
  expect(rows.map((r) => r.zeile).join()).not.toContain(token);
});

it('gilt nur für eine Person, auch wenn zwei gleichzeitig beitreten', async () => {
  const { mitglied, sende, bestaetige } = await testserver();
  const merle = await mitglied('Merle');
  const { token } = await ladeEin(merle);
  const anfragen = await Promise.all(
    ['Ida', 'Bosse'].map(async (name) => {
      const email = `${name.toLowerCase()}@example.org`;
      return { email, anfrage: await sende('POST', '/api/beitritt', { token, name, email }) };
    }),
  );
  const antworten = await Promise.all(
    anfragen.map(({ anfrage, email }) => bestaetige(anfrage, email)),
  );
  expect(antworten.map((a) => a.status).sort()).toEqual([200, 410]);
  expect(await (await merle.hole('/api/mitglieder')).json()).toHaveLength(2);
  expect(await offene(merle)).toEqual([]);
});

it('sagt bei jedem Link, der nicht mehr gilt, woran es liegt', async () => {
  const { mitglied, sende } = await testserver();
  const merle = await mitglied('Merle');
  const stand = async (token: string) =>
    ((await (await sende('POST', '/api/einladung', { token })).json()) as { stand: string }).stand;
  const beitritt = async (token: string) => {
    const antwort = await sende('POST', '/api/beitritt', {
      token,
      name: 'Ida',
      email: 'ida@example.org',
    });
    return [antwort.status, ((await antwort.json()) as { stand?: string }).stand];
  };
  await sende('PUT', '/api/test/uhr', { zeit: '2031-05-04T10:00:00Z' });

  const alt = await ladeEin(merle);
  expect(alt.laeuftAb).toMatch(/^2031-05-11T10:00/);
  expect(await stand(alt.token)).toBe('gueltig');
  const zurueck = await ladeEin(merle);
  const geloescht = await merle.sende('DELETE', `/api/einladungen/${zurueck.id}`);
  expect(geloescht.status).toBe(204);

  await sende('PUT', '/api/test/uhr', { zeit: '2031-05-11T09:59:00Z' });
  expect(await stand(alt.token)).toBe('gueltig');
  await sende('PUT', '/api/test/uhr', { zeit: '2031-05-11T10:01:00Z' });
  for (const [token, erwartet] of [
    [alt.token, 'abgelaufen'],
    [zurueck.token, 'zurueckgezogen'],
    ['erfunden', 'unbekannt'],
  ] as const) {
    expect(await stand(token)).toBe(erwartet);
    expect(await beitritt(token)).toEqual([410, erwartet]);
  }
  expect(await offene(merle)).toEqual([]);
});

it('lässt sich auch von anderen Mitgliedern zurückziehen', async () => {
  const { mitglied } = await testserver();
  const merle = await mitglied('Merle');
  const tarek = await mitglied('Tarek');
  const { id } = await ladeEin(merle);
  expect((await tarek.sende('DELETE', `/api/einladungen/${id}`)).status).toBe(204);
  expect(await offene(merle)).toEqual([]);
});

it('lässt sich noch zurückziehen, während die Person den Code eingibt', async () => {
  const { mitglied, sende, bestaetige } = await testserver();
  const merle = await mitglied('Merle');
  const { id, token } = await ladeEin(merle);
  const email = 'ida@example.org';
  const anfrage = await sende('POST', '/api/beitritt', { token, name: 'Ida', email });
  await merle.sende('DELETE', `/api/einladungen/${id}`);
  const antwort = await bestaetige(anfrage, email);
  expect(antwort.status).toBe(410);
  expect(await antwort.json()).toMatchObject({ stand: 'zurueckgezogen' });
  expect(await (await merle.hole('/api/mitglieder')).json()).toHaveLength(1);
});

it('lässt sich nicht mehr zurückziehen, sobald sie benutzt ist', async () => {
  const { mitglied, sende, bestaetige } = await testserver();
  const merle = await mitglied('Merle');
  const { id, token } = await ladeEin(merle);
  const email = 'ida@example.org';
  await bestaetige(await sende('POST', '/api/beitritt', { token, name: 'Ida', email }), email);
  expect((await merle.sende('DELETE', `/api/einladungen/${id}`)).status).toBe(409);
  const { stand } = (await (await sende('POST', '/api/einladung', { token })).json()) as {
    stand: string;
  };
  expect(stand).toBe('benutzt');
});

it('meldet ein Mitglied, das selbst einem Link folgt, nur an und verbraucht ihn nicht', async () => {
  const { mitglied, sende, bestaetige } = await testserver();
  const merle = await mitglied('Merle');
  const { token } = await ladeEin(merle);
  const email = 'merle@example.org';
  const anfrage = await sende('POST', '/api/beitritt', { token, name: 'Mia', email });
  expect(await (await bestaetige(anfrage, email)).json()).toMatchObject({ name: 'Merle' });
  expect(await offene(merle)).toHaveLength(1);
});

it('verschickt über einen Link höchstens fünf Codes je Stunde, egal an wen', async () => {
  const { mitglied, sende } = await testserver();
  const { token } = await ladeEin(await mitglied('Merle'));
  const status: number[] = [];
  for (let i = 0; i < 6; i++) {
    const email = `ida${i}@example.org`;
    status.push((await sende('POST', '/api/beitritt', { token, name: 'Ida', email })).status);
  }
  expect(status).toEqual([200, 200, 200, 200, 200, 429]);
});

it.each([
  [{ name: ' ' }, ['name']],
  [{ name: 'x'.repeat(41) }, ['name']],
  [{ email: 'ida' }, ['email']],
])('lehnt ungültige Angaben beim Beitreten ab: %j', async (falsch, felder) => {
  const { mitglied, sende } = await testserver();
  const { token } = await ladeEin(await mitglied('Merle'));
  const antwort = await sende('POST', '/api/beitritt', {
    token,
    name: 'Ida',
    email: 'ida@example.org',
    ...falsch,
  });
  expect(antwort.status).toBe(400);
  expect(await antwort.json()).toMatchObject({ felder });
});
