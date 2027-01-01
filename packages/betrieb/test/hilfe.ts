import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { neueTestdatenbank } from '@cdp/werkzeug/datenbank';
import { freierPort, starteServerprozess } from '@cdp/werkzeug/server';
import type {} from '@cdp/werkzeug/vitest';
import { expect, inject, onTestFinished } from 'vitest';

const ausfuehren = promisify(execFile);
const SKRIPTE = fileURLToPath(new URL('../skripte', import.meta.url));

export async function ordner() {
  const pfad = await mkdtemp(join(tmpdir(), 'cdp-betrieb-'));
  onTestFinished(() => rm(pfad, { recursive: true, force: true }));
  return pfad;
}

/** Eine leere Umgebung: eigene Datenbank, eigene Dateien. Die Sicherungen können woanders liegen. */
export async function umgebung(sicherungen?: string) {
  const datenbank = await neueTestdatenbank(inject('postgres'));
  onTestFinished(datenbank.loesche);
  const dateien = await ordner();
  const ablage = sicherungen ?? (await ordner());
  const { hostname, port, username, password, pathname } = new URL(datenbank.url);
  const env = {
    ...process.env,
    PGHOST: hostname,
    PGPORT: port,
    PGUSER: decodeURIComponent(username),
    PGPASSWORD: decodeURIComponent(password),
    PGDATABASE: pathname.slice(1),
    DATEIEN: dateien,
    SICHERUNGEN: ablage,
  };
  return {
    url: datenbank.url,
    dateien,
    sicherungen: ablage,
    /** Führt ein Skript aus, so wie der Container für Sicherungen. */
    skript: async (name: string, ...argumente: string[]) =>
      (await ausfuehren('bash', [join(SKRIPTE, name), ...argumente], { env })).stdout,
    /** Ein Befehl direkt in der Datenbank. */
    sql: async (befehl: string) =>
      (
        await ausfuehren('psql', ['-XAtq', '-v', 'ON_ERROR_STOP=1', '-c', befehl], { env })
      ).stdout.trim(),
    /** Startet den echten Server auf dieser Datenbank. */
    async server() {
      const anschluss = await freierPort();
      const prozess = starteServerprozess({
        DATABASE_URL: datenbank.url,
        HOST: '127.0.0.1',
        PORT: String(anschluss),
        TESTPOST: 'an',
        DATEIEN: dateien,
        NODE_ENV: 'test',
      });
      onTestFinished(() => prozess.stoppe());
      const api = `http://127.0.0.1:${anschluss}/api`;
      await expect
        .poll(() => fetch(`${api}/zustand`).then((a) => a.status, String), { timeout: 20_000 })
        .toBe(200);
      return { api, stoppe: prozess.stoppe };
    },
  };
}

/** Meldet sich an und gibt die Namen aller Mitglieder zurück, die dieses Gerät dann sieht. */
export async function mitgliederAus(api: string, email: string): Promise<string[]> {
  const sende = (pfad: string, inhalt: unknown) =>
    fetch(api + pfad, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(inhalt),
    });
  const { versuch } = (await (await sende('/anmeldung', { email })).json()) as { versuch: string };
  const briefe = (await (
    await fetch(`${api}/test/post?an=${encodeURIComponent(email)}`)
  ).json()) as { text: string }[];
  const code = briefe.at(-1)?.text.match(/\d{4} \d{4}/)?.[0];
  const sitzung = await sende('/sitzung', { versuch, code });
  const cookie = sitzung.headers.get('set-cookie')!.split(';')[0]!;
  const antwort = await fetch(`${api}/mitglieder`, { headers: { cookie } });
  return ((await antwort.json()) as { name: string }[]).map((m) => m.name);
}
