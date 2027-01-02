import { randomUUID } from 'node:crypto';
import { cp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  stelleImChat,
  type GesendeteNachricht,
  type Ich,
  type Schluesselring,
  type Wiederherstellung,
} from '@cdp/regeln/schnittstelle';
import { neuerAusweis, neuesPaar, oeffentlicherTeil } from '@cdp/regeln/schluesselwechsel';
import {
  alsText,
  entschluessle,
  neuerSchluessel,
  verschluessle,
  type Gruppenschluessel,
} from '@cdp/regeln/verschluesselung';
import { oeffneMitCode } from '@cdp/regeln/wiederherstellung';
import { neueTestdatenbank } from '@cdp/werkzeug/datenbank';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Client as Pg } from 'pg';
import { expect, inject, it, onTestFinished } from 'vitest';
import { hash, neuesGeheimnis } from '../src/zugang/geheimnis.ts';
import { neuerClient, ordner, testserver } from './hilfe.ts';

const MIGRATIONEN = fileURLToPath(new URL('../drizzle', import.meta.url));
/** Die Migration von „Geräte abmelden und Gruppe verlassen“. */
const GERAETE = '20270101093601_quiet_quasar';

/** Eine Datenbank, wie sie vor dieser Migration aussah. */
async function datenbankVor(migration: string) {
  const kopie = await ordner();
  await cp(MIGRATIONEN, kopie, { recursive: true });
  const verzeichnis = join(kopie, 'meta/_journal.json');
  const journal = JSON.parse(await readFile(verzeichnis, 'utf8')) as { entries: { tag: string }[] };
  const stelle = journal.entries.findIndex((e) => e.tag === migration);
  expect(stelle).toBeGreaterThan(0);
  journal.entries.splice(stelle);
  await writeFile(verzeichnis, JSON.stringify(journal));

  const { url, loesche } = await neueTestdatenbank(inject('postgres'));
  onTestFinished(loesche);
  const db = new Pg({ connectionString: url });
  await db.connect();
  onTestFinished(() => db.end());
  await migrate(drizzle(db), { migrationsFolder: kopie });
  return { url, db };
}

/** So entstand ein Wiederherstellungscode, bevor es Schlüsselwechsel gab: ohne eigenes Paar. */
async function alterCode(code: string, mitglied: string, schluessel: Gruppenschluessel) {
  const kennung = randomUUID();
  const ort = `wiederherstellung/${mitglied}/${kennung}`;
  const text = new TextEncoder();
  const roh = await crypto.subtle.importKey('raw', text.encode(code), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: text.encode(ort), iterations: 600_000 },
    roh,
    256,
  );
  const mit = { version: 1, kennung: '', geheimnis: alsText(new Uint8Array(bits)) };
  const { kennung: k, geheimnis } = schluessel;
  return { kennung, inhalt: await verschluessle(mit, ort, { kennung: k, geheimnis }) };
}

it('lässt nach der Migration für „Geräte abmelden“ alle angemeldet, lesen und schreiben', async () => {
  const { url, db } = await datenbankVor(GERAETE);
  const spalten = await db.query(
    `SELECT FROM information_schema.columns WHERE table_name = 'sitzungen' AND column_name = 'ausweis'`,
  );
  expect(spalten.rowCount).toBe(0);

  const schluessel = neuerSchluessel(1);
  const leute = ['Merle', 'Tarek', 'Ida'].map((name) => ({
    id: randomUUID(),
    name,
    geheimnisse: name === 'Merle' ? [neuesGeheimnis(), neuesGeheimnis()] : [neuesGeheimnis()],
  }));
  const merle = leute[0]!;
  for (const [i, { id, name, geheimnisse }] of leute.entries()) {
    await db.query(`INSERT INTO mitglieder (id, name, email, dabei_seit) VALUES ($1, $2, $3, $4)`, [
      id,
      name,
      `${name.toLowerCase()}@example.org`,
      `2027-01-01T0${i}:00:00Z`,
    ]);
    for (const geheimnis of geheimnisse)
      await db.query(`INSERT INTO sitzungen (hash, mitglied, seit) VALUES ($1, $2, now())`, [
        hash(geheimnis),
        id,
      ]);
  }
  await db.query(`INSERT INTO schluessel (version, kennung, von, seit) VALUES (1, $1, $2, now())`, [
    schluessel.kennung,
    merle.id,
  ]);
  const CODE = '0000-0000-0000-0000-0000-0000';
  const bisheriger = await alterCode(CODE, merle.id, schluessel);
  await db.query(
    `INSERT INTO wiederherstellungen (mitglied, kennung, version, daten, seit)
     VALUES ($1, $2, 1, $3, now())`,
    [merle.id, bisheriger.kennung, bisheriger.inhalt.daten],
  );
  const alte = randomUUID();
  const inhalt = await verschluessle(schluessel, stelleImChat(alte, merle.id), { text: 'Vorher' });
  await db.query(
    `INSERT INTO nachrichten (id, von, zeit, version, daten) VALUES ($1, $2, now(), 1, $3)`,
    [alte, merle.id, inhalt.daten],
  );

  // Der Server führt beim Start alle weiteren Migrationen aus.
  const { adresse } = await testserver({ DATABASE_URL: url });
  const erwartet = ['Vorher'];
  for (const { id, name, geheimnisse } of leute)
    for (const geheimnis of geheimnisse) {
      const client = neuerClient(adresse, `sitzung=${geheimnis}`);
      const hole = async <T>(pfad: string) => {
        const antwort = await client.hole(pfad);
        expect(antwort.status, `${name}: ${pfad}`).toBe(200);
        return (await antwort.json()) as T;
      };
      expect(await hole<Ich>('/api/ich')).toMatchObject({ id, name });
      const ring = await hole<Schluesselring>('/api/schluessel');
      const { version, kennung } = schluessel;
      expect(ring).toMatchObject({ version, kennung, gesperrt: false, geraet: { ausweis: null } });

      const neue = randomUUID();
      const text = `Nachher von ${name}`;
      const geheim = await verschluessle(schluessel, stelleImChat(neue, id), { text });
      const gesendet = await client.sende('POST', '/api/nachrichten', { id: neue, inhalt: geheim });
      expect(gesendet.status).toBe(201);
      erwartet.push(text);
      const alle = await hole<GesendeteNachricht[]>('/api/nachrichten');
      const gelesen = alle.map((n) =>
        entschluessle<{ text: string }>(schluessel, stelleImChat(n.id, n.von), n.inhalt!),
      );
      expect((await Promise.all(gelesen)).map((n) => n.text)).toEqual(erwartet);

      // Beim ersten Öffnen sorgt die App dafür, dass auch künftige Schlüssel hier ankommen.
      const oeffentlich = await oeffentlicherTeil(await neuesPaar());
      const ausweis = await neuerAusweis(schluessel, ring.geraet.id, oeffentlich);
      expect((await client.sende('PUT', '/api/schluessel/ausweis', ausweis)).status).toBe(204);
    }

  // Auch der alte Wiederherstellungscode öffnet noch alles. Die App ersetzt ihn beim nächsten Öffnen.
  const client = neuerClient(adresse, `sitzung=${merle.geheimnisse[0]}`);
  const stand = (await (await client.hole('/api/wiederherstellung')).json()) as Wiederherstellung;
  expect(stand).toMatchObject({ kennung: bisheriger.kennung, veraltet: true });
  expect(await oeffneMitCode(CODE, merle.id, stand)).toEqual(schluessel);
});
