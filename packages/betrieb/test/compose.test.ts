// Startet den ganzen Betrieb in Docker. Das dauert Minuten und braucht feste Namen, deshalb nur auf
// Wunsch: BETRIEB_IN_DOCKER=1. Bei jedem Pull Request läuft der Test mit.
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { cp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, it, onTestFinished } from 'vitest';
import { ordner } from './hilfe.ts';

const ausfuehren = promisify(execFile);
const ARBEITSKOPIE = fileURLToPath(new URL('../../..', import.meta.url));
const ADRESSE = 'http://127.0.0.1:18080';
const EMAIL = 'merle@example.org';

it.runIf(process.env.BETRIEB_IN_DOCKER)(
  'startet, aktualisiert, sichert und stellt wieder her',
  { timeout: 900_000 },
  async () => {
    // Eine Kopie, damit weder Einstellungen noch Sicherungen in der Arbeitskopie landen.
    const kopie = join(await ordner(), 'app');
    await cp(ARBEITSKOPIE, kopie, {
      recursive: true,
      filter: (pfad) => !/\/(node_modules|dist|\.git)$/.test(pfad),
    });
    const betrieb = join(kopie, 'packages/betrieb');
    const passwort = randomBytes(16).toString('hex');
    await writeFile(
      join(betrieb, '.env'),
      `ADRESSE=':80'
DB_PASSWORT='${passwort}'
MAIL_URL='smtp://club:${passwort}@127.0.0.1:1'
MAIL_VON='club@example.org'
HTTP_PORT=127.0.0.1:18080
HTTPS_PORT=127.0.0.1:18443
COMPOSE_PROJECT_NAME=cdp-probe
`,
    );
    const rufe = async (befehl: string, ...argumente: string[]) => {
      const { stdout, stderr } = await ausfuehren(befehl, argumente, {
        cwd: betrieb,
        maxBuffer: 64 * 1024 * 1024,
      });
      return stdout + stderr;
    };
    const skript = (...argumente: string[]) => rufe('./betrieb.sh', ...argumente);
    const compose = (...argumente: string[]) => rufe('docker', 'compose', ...argumente);
    const sql = async (befehl: string) =>
      (await compose('exec', '-T', 'db', 'psql', '-U', 'cdp', '-Atqc', befehl)).trim();
    const zustand = async () => (await fetch(`${ADRESSE}/api/zustand?geheim=1`)).status;
    // Die Sicherungen gehören im Container root, deshalb räumt auch einer auf.
    onTestFinished(async () => {
      await compose(
        'run',
        '--rm',
        '-T',
        'sicherung',
        'bash',
        '-c',
        'rm -rf /sicherungen/{*,.[!.]*}',
      );
      await compose('down', '--volumes', '--rmi', 'local');
    }, 120_000);

    await skript('start');
    expect(await zustand()).toBe(200);
    expect(await (await fetch(ADRESSE)).text()).toContain('<div id="root">');
    await skript('einrichten', '--name', 'Merle', '--email', EMAIL);
    await compose('exec', '-T', 'server', 'sh', '-c', 'echo Foto > /dateien/eins');

    const gesichert = async (ausgabe: Promise<string>) =>
      (await ausgabe).match(/Gesichert: (\S+)/)![1]!;
    // Noch einmal starten ist, was beim Aktualisieren nach dem Holen passiert.
    const vorher = await gesichert(skript('start'));
    expect(await sql('SELECT name FROM mitglieder')).toBe('Merle');

    await sql('DELETE FROM mitglieder');
    await compose('exec', '-T', 'server', 'rm', '/dateien/eins');
    await skript('wiederherstellen', vorher);
    expect(await zustand()).toBe(200);
    expect(await sql('SELECT name FROM mitglieder')).toBe('Merle');
    // Der Server darf wiederhergestellte Dateien lesen und neue anlegen.
    await compose('exec', '-T', 'server', 'sh', '-c', 'cat /dateien/eins && touch /dateien/zwei');

    // Fehlt die Sicherung von heute, holt der Container sie von selbst nach.
    const imOrdner = (befehl: string) => compose('exec', '-T', 'sicherung', 'bash', '-c', befehl);
    await imOrdner('rm -rf /sicherungen/2*');
    await compose('restart', 'sicherung');
    await expect
      .poll(() => imOrdner('ls /sicherungen').catch(String), { timeout: 60_000 })
      .toMatch(/^\d{4}-\d\d-\d\dT\S+Z$/m);

    // Ein Code, eine E-Mail, die nicht hinausgeht, und ein Fehler in der Datenbank.
    const anmeldung = (absender = '203.0.113.99') =>
      fetch(`${ADRESSE}/api/anmeldung?geheim=1`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': absender },
        body: JSON.stringify({ email: EMAIL }),
      });
    expect((await anmeldung()).status).toBe(200);
    await expect
      .poll(() => compose('logs', 'server'), { timeout: 30_000 })
      .toContain('E-Mail nicht verschickt');
    await sql('TRUNCATE codes; ALTER TABLE codes ALTER COLUMN email TYPE uuid USING NULL');
    expect((await anmeldung()).status).toBe(500);

    // Wer sich in der Kopfzeile als jemand anders ausgibt, bleibt für den Server derselbe Absender.
    const gefaelscht: number[] = [];
    for (let i = 0; i < 25; i++) gefaelscht.push((await anmeldung(`203.0.113.${i}`)).status);
    expect(gefaelscht.at(-1)).toBe(429);
    // Caddy glaubt nur sich selbst. Von dort kommt ein anderer Absender beim Server auch als anderer
    // an und scheitert erst an der Datenbank.
    const andererAbsender = compose(
      ...['exec', '-T', 'app', 'wget', '-O', '-', '--header', 'Content-Type: application/json'],
      ...['--header', 'X-Forwarded-For: 203.0.113.200', '--post-data', `{"email":"${EMAIL}"}`],
      'http://127.0.0.1/api/anmeldung',
    );
    await expect(andererAbsender).rejects.toThrow(/HTTP\/1\.1 500/);

    await compose('stop', 'db');
    await expect.poll(zustand, { timeout: 30_000 }).toBe(503);
    await compose('stop', 'server');
    expect(await zustand()).toBe(502);

    const protokolle = await compose('logs');
    expect(protokolle).toContain('22P02');
    for (const geheim of ['merle', 'Merle', 'geheim=1', '203.0.113.', passwort])
      expect(protokolle).not.toContain(geheim);
    // So sieht ein Code in der E-Mail aus.
    expect(protokolle).not.toMatch(/\b\d{4} \d{4}\b/);
  },
);
