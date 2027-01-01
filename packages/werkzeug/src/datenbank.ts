import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Client, escapeIdentifier } from 'pg';

export const ARBEITSKOPIE = fileURLToPath(new URL('../../..', import.meta.url));
const COMPOSE = fileURLToPath(new URL('../compose.yaml', import.meta.url));

const ausfuehren = promisify(execFile);

/** Liest `.env`, falls es sie gibt. */
export function ladeEnv() {
  const env = join(ARBEITSKOPIE, '.env');
  if (existsSync(env)) process.loadEnvFile(env);
}

/** Kurzes Kennzeichen eines Ordners. Trennt die Datenbanken mehrerer Arbeitskopien. */
export const kennung = (ordner: string) =>
  createHash('sha256').update(ordner).digest('hex').slice(0, 8);

/**
 * Zugang zu einem PostgreSQL, in dem sich Datenbanken anlegen lassen: das aus `DATABASE_URL`,
 * sonst ein eigenes dieser Arbeitskopie in Docker. Das läuft danach weiter.
 */
export async function postgres(): Promise<string> {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const compose = ['compose', '-f', COMPOSE, '-p', `cdp-${kennung(ARBEITSKOPIE)}`];
  await ausfuehren('docker', [...compose, 'up', '--detach', '--wait']);
  const { stdout } = await ausfuehren('docker', [...compose, 'port', 'db', '5432']);
  return `postgres://cdp@${stdout.trim()}/postgres`;
}

/** Führt einen einzelnen Befehl auf einer eigenen Verbindung aus. */
export async function verwalte(zugang: string, befehl: string, werte?: unknown[]) {
  const client = new Client({ connectionString: zugang });
  await client.connect();
  try {
    await client.query(befehl, werte);
  } finally {
    await client.end();
  }
}

function adresseVon(zugang: string, name: string) {
  const url = new URL(zugang);
  url.pathname = `/${name}`;
  return url.href;
}

/** Die Datenbank bleibt erhalten, falls es sie schon gibt. */
export async function sorgeFuerDatenbank(zugang: string, name: string): Promise<string> {
  await verwalte(zugang, `CREATE DATABASE ${escapeIdentifier(name)}`).catch((fehler) => {
    if (fehler.code !== '42P04') throw fehler;
  });
  return adresseVon(zugang, name);
}

/** Die Datenbank, die `pnpm dev` in diesem Ordner benutzt. */
export const entwicklungsdatenbank = (zugang: string, ordner: string) =>
  sorgeFuerDatenbank(zugang, `cdp_dev_${kennung(ordner)}`);

/** Beendet auch Verbindungen, die noch offen sind. */
export const loescheDatenbank = (zugang: string, name: string) =>
  verwalte(zugang, `DROP DATABASE IF EXISTS ${escapeIdentifier(name)} WITH (FORCE)`);

/** Eine leere Datenbank nur für diesen Test. */
export async function neueTestdatenbank(zugang: string) {
  const name = `cdp_test_${randomUUID().replaceAll('-', '')}`;
  await verwalte(zugang, `CREATE DATABASE ${escapeIdentifier(name)}`);
  return {
    url: adresseVon(zugang, name),
    loesche: () => loescheDatenbank(zugang, name),
  };
}
