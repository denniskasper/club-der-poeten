import { sql } from 'drizzle-orm';
import { expect, it, onTestFinished } from 'vitest';
import { oeffneDatenbank } from '../src/db/datenbank.ts';
import { testserver } from './hilfe.ts';

it('startet mit einer leeren Datenbank und meldet sich bereit', async () => {
  const { hole } = await testserver();
  const antwort = await hole('/api/zustand');
  expect(antwort.status).toBe(200);
  expect(await antwort.json()).toEqual({ zeit: expect.any(String), fassung: 'unbekannt' });
});

it('nennt die Fassung, aus der das Image gebaut ist', async () => {
  const { hole } = await testserver({ FASSUNG: 'a1b2c3d' });
  expect(await (await hole('/api/zustand')).json()).toMatchObject({ fassung: 'a1b2c3d' });
});

it('meldet 503, wenn die Datenbank fehlt', async () => {
  const { hole, datenbank } = await testserver();
  await datenbank.loesche();
  const antwort = await hole('/api/zustand');
  expect(antwort.status).toBe(503);
});

it('läuft weiter, wenn die Datenbank mitten in einer Transaktion ausfällt', async () => {
  const { datenbank } = await testserver();
  const { db, schliesse } = await oeffneDatenbank(datenbank.url);
  onTestFinished(schliesse);
  // Ohne Empfänger bräche dieser Fehler den ganzen Prozess ab, hier den Testlauf.
  const abbruch = db.transaction(async (tx) => {
    const { rows } = await tx.execute<{ pid: number }>(sql`SELECT pg_backend_pid() AS pid`);
    await db.execute(sql`SELECT pg_terminate_backend(${rows[0]!.pid})`);
    await new Promise((fertig) => setTimeout(fertig, 200));
    await tx.execute(sql`SELECT 1`);
  });
  await expect(abbruch).rejects.toThrow();
  expect((await db.execute(sql`SELECT 1 AS da`)).rows).toEqual([{ da: 1 }]);
});

it('beantwortet unbekannte Adressen mit 404 und JSON', async () => {
  const { mitglied } = await testserver();
  const { hole } = await mitglied('Merle');
  const antwort = await hole('/api/gibtsnicht');
  expect(antwort.status).toBe(404);
  expect(await antwort.json()).toEqual({ fehler: 'Nicht gefunden' });
});
