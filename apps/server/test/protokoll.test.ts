import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { neueTestdatenbank } from '@cdp/werkzeug/datenbank';
import { Client } from 'pg';
import { expect, inject, it, onTestFinished, vi } from 'vitest';
import { oeffneDatenbank } from '../src/db/datenbank.ts';
import { testserver } from './hilfe.ts';

// Ein eigener Prozess braucht auf einem ausgelasteten Rechner länger als die üblichen fünf Sekunden.
const PROZESS = { timeout: 30_000 };
const SERVER = fileURLToPath(new URL('..', import.meta.url));

/** Startet den Server als eigenen Prozess und gibt zurück, was er beim Abbruch geschrieben hat. */
async function abbruch(umgebung: Record<string, string>) {
  const { stdout, stderr } = await promisify(execFile)(process.execPath, ['src/main.ts'], {
    cwd: SERVER,
    env: { ...process.env, PORT: '0', ...umgebung },
  }).then(
    () => expect.unreachable('Der Server hätte nicht starten dürfen'),
    (fehler: { stdout: string; stderr: string }) => fehler,
  );
  return stdout + stderr;
}

async function aendere(url: string, befehl: string) {
  const client = new Client({ connectionString: url });
  await client.connect();
  await client.query(befehl).finally(() => client.end());
}

it('nennt bei einem Fehler Art und Stelle, aber weder Eingabe noch E-Mail-Adresse', async () => {
  const { sende, datenbank } = await testserver();
  // PostgreSQL wiederholt den Wert dann in der Fehlermeldung.
  await aendere(datenbank.url, 'ALTER TABLE codes ALTER COLUMN email TYPE uuid USING NULL');
  const ausgabe = vi.spyOn(console, 'error').mockImplementation(() => {});
  onTestFinished(() => ausgabe.mockRestore());
  const antwort = await sende('POST', '/api/anmeldung', { email: 'merle@example.org' });
  expect(antwort.status).toBe(500);
  const protokoll = ausgabe.mock.calls.flat().map(String).join('\n');
  expect(protokoll).toContain('22P02');
  expect(protokoll).toMatch(/code\.ts:\d+/);
  expect(protokoll).not.toContain('merle');
});

it('verrät beim Abbruch einer Migration nichts aus der Datenbank', PROZESS, async () => {
  const datenbank = await neueTestdatenbank(inject('postgres'));
  onTestFinished(datenbank.loesche);
  await (await oeffneDatenbank(datenbank.url)).schliesse();
  // Beim nächsten Start scheitert das Migrieren an zwei gleichen Adressen.
  await aendere(
    datenbank.url,
    `ALTER TABLE mitglieder DROP CONSTRAINT mitglieder_email_unique;
     INSERT INTO mitglieder (name, email, dabei_seit)
       VALUES ('Merle', 'merle@example.org', now()), ('Merle', 'merle@example.org', now());
     CREATE FUNCTION bricht_ab() RETURNS event_trigger LANGUAGE plpgsql AS
       $$ BEGIN CREATE UNIQUE INDEX doppelt ON mitglieder (email); END $$;
     CREATE EVENT TRIGGER bricht_ab ON ddl_command_start WHEN TAG IN ('CREATE TABLE')
       EXECUTE FUNCTION bricht_ab();`,
  );
  const protokoll = await abbruch({ DATABASE_URL: datenbank.url });
  expect(protokoll).toContain('23505');
  expect(protokoll).not.toMatch(/merle/i);
});

it('sagt beim Start, welche Einstellung fehlt', PROZESS, async () => {
  const protokoll = await abbruch({ DATABASE_URL: 'geheim' });
  expect(protokoll).toContain('DATABASE_URL');
  expect(protokoll).not.toContain('geheim');
});
