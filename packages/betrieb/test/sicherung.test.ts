import { spawnSync } from 'node:child_process';
import { chmod, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { richteEin } from '@cdp/werkzeug/server';
import { expect, it as basis } from 'vitest';
import { mitgliederAus, umgebung } from './hilfe.ts';

/**
 * Die Skripte brauchen Linux und pg_dump 18. Wo das fehlt, prüft sie erst der Pull Request: Dort wird
 * nichts übersprungen.
 */
const pgDump = spawnSync('pg_dump', ['--version'], { encoding: 'utf8' }).stdout ?? '';
const kannSichern = process.platform === 'linux' && /\b18\.\d/.test(pgDump);
const it = basis.skipIf(!kannSichern && !process.env.CI);

const EMAIL = 'merle@example.org';
const NAME = /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\dZ$/;

/** Fertige Sicherungen, die älteste zuerst. */
const liste = async (ablage: string) =>
  (await readdir(ablage)).filter((name) => !name.startsWith('.')).sort();

/** Eine Umgebung, in der es Merle und ein Foto gibt. */
async function mitMerle() {
  const quelle = await umgebung();
  expect(await richteEin(quelle.url, '--name', 'Merle', '--email', EMAIL)).toBe(0);
  await mkdir(join(quelle.dateien, 'fotos'));
  await writeFile(join(quelle.dateien, 'fotos', 'eins'), Buffer.from([0, 255, 10, 13]));
  return quelle;
}

it('stellt eine Sicherung in einer leeren Umgebung wieder her', async () => {
  const quelle = await mitMerle();
  await quelle.skript('sichern');
  const [name] = await liste(quelle.sicherungen);
  expect(name).toMatch(NAME);

  const ziel = await umgebung(quelle.sicherungen);
  await ziel.skript('wiederherstellen', name!);

  const { api } = await ziel.server();
  expect(await mitgliederAus(api, EMAIL)).toEqual(['Merle']);
  expect(await readdir(ziel.dateien)).toEqual(['fotos']);
  expect([...(await readFile(join(ziel.dateien, 'fotos', 'eins')))]).toEqual([0, 255, 10, 13]);
});

it('ersetzt den alten Stand vollständig, auch Tabellen und Dateien, die später dazukamen', async () => {
  const quelle = await mitMerle();
  await quelle.skript('sichern');
  const [name] = await liste(quelle.sicherungen);
  await quelle.sql('CREATE TABLE spaeter (id int); DELETE FROM mitglieder');
  await writeFile(join(quelle.dateien, 'spaeter'), 'x');

  await quelle.skript('wiederherstellen', name!);

  expect(await quelle.sql("SELECT to_regclass('spaeter') IS NULL")).toBe('t');
  expect(await readdir(quelle.dateien)).toEqual(['fotos']);
  const { api } = await quelle.server();
  expect(await mitgliederAus(api, EMAIL)).toEqual(['Merle']);
});

it('lässt den alten Stand stehen, wenn die Sicherung fehlt oder beschädigt ist', async () => {
  const quelle = await mitMerle();
  await quelle.skript('sichern');
  const [name] = await liste(quelle.sicherungen);
  const dump = join(quelle.sicherungen, name!, 'datenbank.dump');
  await writeFile(dump, (await readFile(dump)).subarray(0, -200));

  await expect(quelle.skript('wiederherstellen', name!)).rejects.toThrow();
  await expect(quelle.skript('wiederherstellen', '2030-01-31T00-00-00Z')).rejects.toThrow(
    /gibt es nicht/,
  );

  expect(await quelle.sql('SELECT name FROM mitglieder')).toBe('Merle');
  expect(await readdir(quelle.dateien)).toEqual(['fotos']);
});

it('lässt auch die Dateien stehen, wenn die Datenbank das Ersetzen ablehnt', async () => {
  const quelle = await mitMerle();
  await quelle.skript('sichern');
  const [name] = await liste(quelle.sicherungen);
  await rm(join(quelle.dateien, 'fotos'), { recursive: true });
  await writeFile(join(quelle.dateien, 'spaeter'), 'x');
  await quelle.sql(`UPDATE mitglieder SET name = 'Spaeter';
    CREATE FUNCTION lehnt_ab() RETURNS event_trigger LANGUAGE plpgsql AS
      $$ BEGIN RAISE EXCEPTION 'abgelehnt'; END $$;
    CREATE EVENT TRIGGER lehnt_ab ON ddl_command_start WHEN TAG IN ('DROP SCHEMA')
      EXECUTE FUNCTION lehnt_ab();`);

  await expect(quelle.skript('wiederherstellen', name!)).rejects.toThrow(/abgelehnt/);

  expect(await quelle.sql('SELECT name FROM mitglieder')).toBe('Spaeter');
  expect(await readdir(quelle.dateien)).toEqual(['spaeter']);
});

it('lässt auch die Datenbank stehen, wenn sich die Dateien nicht ersetzen lassen', async () => {
  const quelle = await mitMerle();
  await quelle.skript('sichern');
  const [name] = await liste(quelle.sicherungen);
  await quelle.sql("UPDATE mitglieder SET name = 'Spaeter'");
  await writeFile(join(quelle.dateien, 'spaeter'), 'x');
  // Einen Ordner ohne Schreibrecht kann nur root verschieben oder leeren.
  await chmod(join(quelle.dateien, 'fotos'), 0o500);

  await expect(quelle.skript('wiederherstellen', name!)).rejects.toThrow();
  await chmod(join(quelle.dateien, 'fotos'), 0o700);

  expect(await quelle.sql('SELECT name FROM mitglieder')).toBe('Spaeter');
  expect((await readdir(quelle.dateien)).sort()).toEqual(['fotos', 'spaeter']);
});

it('hinterlässt keine halbe Sicherung, wenn das Sichern scheitert', async () => {
  const quelle = await umgebung();
  await rm(quelle.dateien, { recursive: true });
  await expect(quelle.skript('sichern')).rejects.toThrow();
  expect(await liste(quelle.sicherungen)).toEqual([]);
});

/** Der Name einer Sicherung, die so viele Tage alt ist. */
const vor = (tage: number) =>
  new Date(Date.now() - tage * 86_400_000).toISOString().replace(/\.\d+/, '').replaceAll(':', '-');

it('sichert einmal am Tag und löscht, was älter als 14 Tage ist', async () => {
  const quelle = await mitMerle();
  const [alt, noch] = [vor(16), vor(13)];
  for (const name of [alt, noch, 'eigener-ordner'])
    await mkdir(join(quelle.sicherungen, name), { recursive: true });

  await quelle.skript('taeglich');
  const danach = await liste(quelle.sicherungen);
  expect(danach).toEqual([noch, expect.stringMatching(NAME), 'eigener-ordner']);

  await quelle.skript('taeglich');
  expect(await liste(quelle.sicherungen)).toEqual(danach);
});

it('löscht nichts, solange das Sichern scheitert', async () => {
  const quelle = await umgebung();
  const alt = vor(16);
  await mkdir(join(quelle.sicherungen, alt));
  await rm(quelle.dateien, { recursive: true });
  await expect(quelle.skript('taeglich')).rejects.toThrow();
  expect(await liste(quelle.sicherungen)).toEqual([alt]);
});
