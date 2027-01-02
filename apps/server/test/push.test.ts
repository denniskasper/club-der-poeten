import { randomUUID } from 'node:crypto';
import type { Ich, Pushstand } from '@cdp/regeln/schnittstelle';
import {
  alsReaktion,
  stelleAmTermin,
  stelleDerAusgabe,
  stelleDerReaktion,
  stelleImChat,
} from '@cdp/regeln/schnittstelle';
import type { Termin } from '@cdp/regeln/typen';
import { neuerSchluessel, verschluessle } from '@cdp/regeln/verschluesselung';
import { Client as Pg } from 'pg';
import { expect, it, onTestFinished } from 'vitest';
import { geraet, testserver, type Client } from './hilfe.ts';

const json = async <T>(antwort: Promise<Response>) => (await (await antwort).json()) as T;

/** Merle, Tarek und Ida. Alle drei haben Push eingeschaltet, Merle auf zwei Geräten. */
async function gruppe() {
  const server = await testserver();
  const merle = await server.mitglied('Merle');
  const tarek = await server.mitglied('Tarek');
  const ida = await server.mitglied('Ida');
  const merlesLaptop = await server.melde('merle@example.org');
  const schluessel = neuerSchluessel(1);
  const { version, kennung } = schluessel;
  await merle.sende('POST', '/api/schluessel', { version, kennung });
  const idVon = async (client: Client) => (await json<Ich>(client.hole('/api/ich'))).id;
  const ids = { merle: await idVon(merle), tarek: await idVon(tarek), ida: await idVon(ida) };
  const schalteEin = async (client: Client, empfaenger = geraet()) => {
    expect((await client.sende('PUT', '/api/push', empfaenger)).status).toBe(204);
    return empfaenger.endpunkt;
  };
  const an = {
    merle: await schalteEin(merle),
    merlesLaptop: await schalteEin(merlesLaptop),
    tarek: await schalteEin(tarek),
    ida: await schalteEin(ida),
  };
  /** Was seit dem letzten Mal bei diesem Gerät angekommen ist. */
  const gesehen = new Map<string, number>();
  const neuBei = async (wer: keyof typeof an | (string & {})) => {
    const endpunkt = an[wer as keyof typeof an] ?? wer;
    const alle = await json<unknown[]>(
      server.hole(`/api/test/push?an=${encodeURIComponent(endpunkt)}`),
    );
    const bisher = gesehen.get(endpunkt) ?? 0;
    gesehen.set(endpunkt, alle.length);
    return alle.slice(bisher);
  };
  const schreibe = async (client: Client, von: string, text = 'Hallo zusammen') => {
    const id = randomUUID();
    const inhalt = await verschluessle(schluessel, stelleImChat(id, von), { text });
    const nachricht = { id, inhalt };
    expect((await client.sende('POST', '/api/nachrichten', nachricht)).status).toBe(201);
    return nachricht;
  };
  return {
    ...server,
    merle,
    merlesLaptop,
    tarek,
    ida,
    ids,
    an,
    schluessel,
    schalteEin,
    neuBei,
    schreibe,
  };
}

it('meldet eine neue Nachricht allen anderen, aber auf keinem Gerät dem, der sie schreibt', async () => {
  const { merle, ids, neuBei, schreibe } = await gruppe();
  const nachricht = await schreibe(merle, ids.merle);
  const erwartet = {
    titel: 'Neue Nachricht von Merle',
    pfad: `/chat#${nachricht.id}`,
    gruppe: `chat/${ids.merle}`,
  };
  expect(await neuBei('tarek')).toEqual([erwartet]);
  expect(await neuBei('ida')).toEqual([erwartet]);
  expect(await neuBei('merle')).toEqual([]);
  expect(await neuBei('merlesLaptop')).toEqual([]);
  // Kam nur die Antwort nicht an, schickt das Gerät dieselbe Nachricht noch einmal.
  await merle.sende('POST', '/api/nachrichten', nachricht);
  expect(await neuBei('tarek')).toEqual([]);
});

const TREFFEN = { titel: 'Pizza essen', tag: '2031-05-10', uhrzeit: '18:00' };
const JUNI = { von: '2031-06-06', bis: '2031-06-08' };
const JULI = { von: '2031-07-04', bis: '2031-07-06' };

it('meldet ein neues Treffen und einen neuen Ausflug', async () => {
  const { merle, neuBei } = await gruppe();
  const pizza = { id: randomUUID(), ...TREFFEN };
  await merle.sende('POST', '/api/termine', pizza);
  await merle.sende('POST', '/api/termine', pizza);
  const see = { id: randomUUID(), art: 'ausflug', titel: 'Wochenende am See', zeitraeume: [JUNI] };
  await merle.sende('POST', '/api/termine', see);
  const erwartet = [
    {
      titel: 'Merle plant ein Treffen',
      text: 'Pizza essen: Sa 10. Mai um 18:00',
      pfad: `/termin/${pizza.id}`,
      gruppe: `termin/${pizza.id}`,
    },
    {
      titel: 'Merle plant einen Ausflug',
      text: 'Wochenende am See',
      pfad: `/termin/${see.id}`,
      gruppe: `termin/${see.id}`,
    },
  ];
  expect(await neuBei('tarek')).toEqual(erwartet);
  expect(await neuBei('ida')).toEqual(erwartet);
  expect(await neuBei('merle')).toEqual([]);
});

it('meldet, wenn ein Zeitraum feststeht, sich das Datum ändert oder der Termin ausfällt', async () => {
  const { merle, tarek, neuBei, sende } = await gruppe();
  const stelleUhr = (zeit: string) => sende('PUT', '/api/test/uhr', { zeit });
  await stelleUhr('2031-05-01T10:00:00Z');
  const id = randomUUID();
  const see = { id, art: 'ausflug', titel: 'Wochenende am See', zeitraeume: [JUNI, JULI] };
  await merle.sende('POST', '/api/termine', see);
  const [termin] = await json<Termin[]>(merle.hole('/api/termine'));
  const [juni, juli] = termin!.zeitraeume.map((z) => z.id);
  for (const wer of ['merle', 'tarek', 'ida']) await neuBei(wer);
  const wo = { pfad: `/termin/${id}`, gruppe: `termin/${id}` };
  /** Genau das bekommen alle außer dem, der es getan hat. */
  const erwarte = async (wer: 'merle' | 'tarek', ...nachrichten: object[]) => {
    for (const name of ['merle', 'tarek', 'ida'])
      expect(await neuBei(name), name).toEqual(
        name === wer ? [] : nachrichten.map((n) => ({ ...n, ...wo })),
      );
  };

  // Stimmen und Vorschläge melden sich nicht.
  await tarek.sende('PUT', `/api/termine/${id}/zeitraeume/${juni}/stimme`, { stimme: 'ja' });
  await erwarte('tarek');

  // Nach einer Woche darf auch Tarek festlegen. Dann erfährt es Merle, obwohl sie organisiert.
  await stelleUhr('2031-05-09T10:00:00Z');
  // Die Erinnerungen an fehlende Stimmen prüft `erinnerungen.test.ts`.
  for (const wer of ['merle', 'tarek', 'ida']) await neuBei(wer);
  for (let i = 0; i < 2; i++)
    await tarek.sende('POST', `/api/termine/${id}/festlegung`, { zeitraum: juni });
  await erwarte('tarek', {
    titel: 'Tarek hat einen Zeitraum festgelegt',
    text: 'Wochenende am See: Fr 6. bis So 8. Juni',
  });
  await merle.sende('POST', `/api/termine/${id}/festlegung`, { zeitraum: juli });
  await erwarte('merle');

  // Ein neuer Titel allein ist kein Anlass, und dasselbe Datum auch nicht.
  await merle.sende('PUT', `/api/termine/${id}`, { titel: 'Am See', datum: JUNI });
  await erwarte('merle');
  await merle.sende('PUT', `/api/termine/${id}`, { titel: 'Ab an den See', datum: JULI });
  await erwarte('merle', {
    titel: 'Merle hat das Datum geändert',
    text: 'Ab an den See: Fr 4. bis So 6. Juli',
  });

  for (let i = 0; i < 2; i++) await merle.sende('POST', `/api/termine/${id}/oeffnung`);
  await erwarte('merle', { titel: 'Merle sucht ein neues Datum', text: 'Ab an den See' });

  await tarek.sende('POST', `/api/termine/${id}/absage`);
  await erwarte('tarek');
  for (let i = 0; i < 2; i++) await merle.sende('POST', `/api/termine/${id}/absage`);
  await erwarte('merle', { titel: 'Merle hat den Termin abgesagt', text: 'Ab an den See' });
});

/** Tarek schuldet Merle 10 €. */
async function mitSchuld() {
  const g = await gruppe();
  const { merle, ids, schluessel } = g;
  const id = randomUUID();
  const inhalt = await verschluessle(schluessel, stelleDerAusgabe(id, ids.merle), {
    titel: 'Hotel',
  });
  const ausgabe = { id, inhalt, betrag: 2000, bezahltVon: ids.merle, fuer: [ids.merle, ids.tarek] };
  expect((await merle.sende('POST', '/api/ausgaben', ausgabe)).status).toBe(201);
  const neu = { id: randomUUID(), von: ids.tarek, an: ids.merle, betrag: 1000, art: 'bar' };
  const tu = async (client: Client, aktion: string, betrag?: number) =>
    expect(
      (await client.sende('POST', `/api/zahlungen/${neu.id}/aktion`, { aktion, betrag })).status,
    ).toBe(204);
  return { ...g, neu, tu, inhalt };
}

it('meldet eine Zahlung nur dem Mitglied, das etwas tun muss', async () => {
  const { merle, tarek, neuBei, neu, tu } = await mitSchuld();
  const erwarte = async (wer: 'merle' | 'tarek' | undefined, titel?: string, text?: string) => {
    const wo = { pfad: `/geld#${neu.id}`, gruppe: `zahlung/${neu.id}` };
    for (const name of ['merle', 'tarek', 'ida'])
      expect(await neuBei(name), name).toEqual(name === wer ? [{ titel, text, ...wo }] : []);
  };
  for (let i = 0; i < 2; i++) await tarek.sende('POST', '/api/zahlungen', neu);
  await erwarte('merle', 'Tarek hat eine Zahlung eingetragen', 'Ist das Geld da?');
  await tu(merle, 'nochNichtDa');
  await erwarte(undefined);
  await tu(merle, 'nichtsBekommen');
  await erwarte(
    'tarek',
    'Merle hat nichts bekommen',
    'Frag noch einmal oder zieh die Zahlung zurück.',
  );
  await tu(tarek, 'nochEinmalFragen');
  await erwarte('merle', 'Tarek fragt noch einmal nach', 'Ist das Geld da?');
  await tu(merle, 'teilbetrag', 300);
  await erwarte('tarek', 'Merle hat nur einen Teil bekommen', 'Stimmt das?');
  await tu(tarek, 'zustimmen', 300);
  await erwarte(undefined);
  await tu(merle, 'rueckgaengig');
  await erwarte(undefined);
  // Trägt die Empfängerin selbst ein, ist nichts mehr zu tun.
  await merle.sende('POST', '/api/zahlungen', { ...neu, id: randomUUID() });
  await erwarte(undefined);
});

it('verrät nie etwas Verschlüsseltes, auch nicht verschlüsselt', async () => {
  const { merle, tarek, ids, schluessel, neuBei, schreibe, inhalt: titel } = await mitSchuld();
  const nachricht = await schreibe(tarek, ids.tarek, 'Der Geheimtipp am See');
  const reaktion = await verschluessle(
    schluessel,
    stelleDerReaktion(nachricht.id, ids.merle),
    alsReaktion(['🎉']),
  );
  await merle.sende('PUT', `/api/nachrichten/${nachricht.id}/reaktion`, { inhalt: reaktion });
  const termin = randomUUID();
  await merle.sende('POST', '/api/termine', { id: termin, ...TREFFEN });
  const kommentar = randomUUID();
  const gesagt = await verschluessle(schluessel, stelleAmTermin(termin, kommentar, ids.merle), {
    text: 'Der Geheimtipp am See',
  });
  await merle.sende('POST', `/api/termine/${termin}/kommentare`, { id: kommentar, inhalt: gesagt });

  const alle = [...(await neuBei('merle')), ...(await neuBei('tarek')), ...(await neuBei('ida'))];
  // Die Nachricht bei zweien, das Treffen bei zweien. Mehr gibt es hier nicht zu melden.
  expect(alle).toHaveLength(4);
  for (const push of alle) {
    expect(['titel', 'text', 'pfad', 'gruppe']).toEqual(expect.arrayContaining(Object.keys(push!)));
    const text = JSON.stringify(push);
    for (const geheim of [nachricht.inhalt, reaktion, gesagt, titel])
      expect(text).not.toContain(geheim.daten);
    expect(text).not.toMatch(/Geheimtipp|Hotel|🎉/);
  }
});

it('schaltet Push je Gerät ein und aus, am Anfang ist es aus', async () => {
  const { merle, merlesLaptop, tarek, ids, an, neuBei, schreibe, schalteEin, melde } =
    await gruppe();
  const stand = (client: Client) => json<Pushstand>(client.hole('/api/push'));
  const drittes = await melde('merle@example.org');
  const { schluessel, endpunkt } = await stand(drittes);
  expect(endpunkt).toBeNull();
  // Ein unverpackter Punkt auf der Kurve P-256, so verlangt es der Browser.
  expect(Buffer.from(schluessel, 'base64url')).toHaveLength(65);
  expect(await stand(merle)).toEqual({ schluessel, endpunkt: an.merle });

  expect((await merle.sende('DELETE', '/api/push')).status).toBe(204);
  expect((await stand(merle)).endpunkt).toBeNull();
  await schreibe(tarek, ids.tarek);
  expect(await neuBei('merle')).toEqual([]);
  expect(await neuBei('merlesLaptop')).toHaveLength(1);

  // Vergibt der Browser eine neue Adresse, ersetzt sie die alte.
  const neue = await schalteEin(merlesLaptop);
  await schreibe(tarek, ids.tarek);
  expect(await neuBei('merlesLaptop')).toEqual([]);
  expect(await neuBei(neue)).toHaveLength(1);
});

it('schickt abgemeldeten Geräten nichts mehr', async () => {
  const { merle, tarek, ids, neuBei, schreibe, melde, schalteEin } = await gruppe();
  const handy = geraet();
  const altes = await melde('merle@example.org');
  await schalteEin(altes, handy);
  await schreibe(tarek, ids.tarek);
  expect(await neuBei(handy.endpunkt)).toHaveLength(1);
  expect((await altes.sende('DELETE', '/api/sitzung')).status).toBe(204);
  // Bis zum Wechsel des Schlüssels nimmt der Server keine Nachrichten an, Termine aber schon.
  await tarek.sende('POST', '/api/termine', { id: randomUUID(), ...TREFFEN });
  expect(await neuBei(handy.endpunkt)).toEqual([]);
  expect(await neuBei('merle')).toHaveLength(2);

  // Meldet sich auf demselben Gerät jemand anders an, gehört es ab dem Einschalten ihm allein.
  await schalteEin(merle, handy);
  await schalteEin(await melde('ida@example.org'), handy);
  await tarek.sende('POST', '/api/termine', { id: randomUUID(), ...TREFFEN });
  expect(await neuBei(handy.endpunkt)).toHaveLength(1);
  expect((await json<Pushstand>(merle.hole('/api/push'))).endpunkt).toBeNull();
});

it('schickt auch nichts mehr, was beim Abmelden schon in der Warteschlange steht', async () => {
  const { merle, merlesLaptop, tarek, an, sende, neuBei, datenbank } = await gruppe();
  // Idas Gerät gibt es nicht mehr. Der Server will es vergessen, aber die Datenbank hält es fest.
  // Bis sie es freigibt, wartet alles Weitere in der Schlange.
  await sende('POST', '/api/test/push/ungueltig', { endpunkt: an.ida });
  const db = new Pg({ connectionString: datenbank.url });
  await db.connect();
  onTestFinished(() => db.end());
  await db.query('BEGIN');
  await db.query('SELECT FROM pushempfaenger WHERE endpunkt = $1 FOR UPDATE', [an.ida]);
  const plane = async (titel: string) => {
    const treffen = { id: randomUUID(), ...TREFFEN, titel };
    expect((await tarek.sende('POST', '/api/termine', treffen)).status).toBe(201);
  };
  await plane('Vorne');
  await expect
    .poll(async () => {
      const { rows } = await db.query(
        `SELECT count(*)::int AS anzahl FROM pg_stat_activity
         WHERE datname = current_database() AND wait_event_type = 'Lock'`,
      );
      return rows[0].anzahl;
    })
    .toBe(1);
  await plane('Dahinter');

  const geraete = await json<{ id: string; dieses: boolean }[]>(merle.hole('/api/geraete'));
  const laptop = geraete.find((g) => !g.dieses)!;
  expect((await merle.sende('DELETE', `/api/geraete/${laptop.id}`, {})).status).toBe(204);
  expect((await merlesLaptop.hole('/api/ich')).status).toBe(401);
  await db.query('ROLLBACK');

  const texte = async (wer: string) =>
    (await neuBei(wer)).map((n) => (n as { text: string }).text.split(':')[0]);
  expect(await texte('merle')).toEqual(['Vorne', 'Dahinter']);
  expect(await texte('merlesLaptop')).toEqual(['Vorne']);
});

it('beendet beim Anmelden, was auf diesem Gerät vorher galt', async () => {
  const { merle, tarek, ida, ids, an, neuBei, schreibe, sende, codeAn } = await gruppe();
  // Zwei Tabs zeigen die Anmeldung. Im einen meldet sich Merle an, danach im anderen Ida.
  const email = 'ida@example.org';
  const { versuch } = await json<{ versuch: string }>(sende('POST', '/api/anmeldung', { email }));
  const falsch = { versuch, code: 'falsch' };
  expect((await merle.sende('POST', '/api/sitzung', falsch)).status).toBe(400);
  expect((await merle.hole('/api/ich')).status).toBe(200);
  const richtig = { versuch, code: await codeAn(email) };
  expect((await merle.sende('POST', '/api/sitzung', richtig)).status).toBe(200);
  expect((await merle.hole('/api/ich')).status).toBe(401);
  await schreibe(tarek, ids.tarek);
  expect(await neuBei(an.merle)).toEqual([]);
  // Andere Geräte beider Mitglieder bleiben angemeldet.
  expect(await neuBei('merlesLaptop')).toHaveLength(1);
  expect((await json<Pushstand>(ida.hole('/api/push'))).endpunkt).toBe(an.ida);
});

it('vergisst einen Empfänger, den der Pushdienst nicht mehr kennt', async () => {
  const { tarek, ida, ids, an, sende, neuBei, schreibe } = await gruppe();
  await sende('POST', '/api/test/push/ungueltig', { endpunkt: an.ida });
  await schreibe(tarek, ids.tarek);
  expect(await neuBei('ida')).toHaveLength(1);
  expect((await json<Pushstand>(ida.hole('/api/push'))).endpunkt).toBeNull();
  await schreibe(tarek, ids.tarek);
  expect(await neuBei('ida')).toEqual([]);
  expect(await neuBei('merle')).toHaveLength(2);
});

it('nimmt nur gültige Empfänger bei einem Pushdienst an, und nur mit Sitzung', async () => {
  const { merle, hole, sende, an } = await gruppe();
  for (const falsch of [
    { endpunkt: 'keine-adresse' },
    { endpunkt: 'http://fcm.googleapis.com/fcm/send/x' },
    { endpunkt: 'https://fcm.googleapis.com:8443/fcm/send/x' },
    { endpunkt: 'https://db:5432/' },
    { endpunkt: 'https://127.0.0.1/' },
    { endpunkt: 'https://fcm.googleapis.com.example.org/x' },
    { endpunkt: 'https://push.apple.com@example.org/x' },
    { p256dh: 'kurz' },
    { auth: '' },
    { mitglied: randomUUID() },
  ]) {
    const antwort = await merle.sende('PUT', '/api/push', { ...geraet(), ...falsch });
    expect(antwort.status, JSON.stringify(falsch)).toBe(400);
  }
  for (const host of [
    'web.push.apple.com',
    'updates.push.services.mozilla.com',
    'wns2-par02p.notify.windows.com',
  ]) {
    const neu = { ...geraet(), endpunkt: `https://${host}/x` };
    expect((await merle.sende('PUT', '/api/push', neu)).status, host).toBe(204);
  }
  expect((await hole('/api/push')).status).toBe(401);
  expect((await sende('PUT', '/api/push', { ...geraet(), endpunkt: an.tarek })).status).toBe(401);
  expect((await sende('DELETE', '/api/push')).status).toBe(401);
});

it('behält nach einem Neustart seinen Schlüssel, sonst gälte kein Gerät mehr', async () => {
  const { merle, datenbank } = await gruppe();
  const vorher = await json<Pushstand>(merle.hole('/api/push'));
  const wieder = await testserver({ DATABASE_URL: datenbank.url });
  const antwort = await fetch(`${wieder.adresse}/api/push`, { headers: { cookie: merle.cookie } });
  expect(await antwort.json()).toEqual(vorher);
});
