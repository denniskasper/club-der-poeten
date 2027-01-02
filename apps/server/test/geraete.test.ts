import { createECDH, randomBytes, randomUUID } from 'node:crypto';
import {
  alsReaktion,
  alsZahlungsweg,
  stelleAmTermin,
  stelleDerAusgabe,
  stelleDerReaktion,
  stelleDerZahlung,
  stelleDesNachweises,
  stelleImChat,
  type Empfaenger,
  type Geraet,
  type GesendeteAusgabe,
  type GesendeteNachricht,
  type GesendeteZahlung,
  type Ich,
  type Schluesselring,
  type Wiederherstellung,
} from '@cdp/regeln/schnittstelle';
import type { Termin } from '@cdp/regeln/typen';
import {
  baueWechsel,
  neuerAusweis,
  neuesPaar,
  oeffentlicherTeil,
  oeffneAeltere,
  oeffneUmschlag,
} from '@cdp/regeln/schluesselwechsel';
import {
  entschluessle,
  neuerSchluessel,
  verschluessle,
  verschluessleDatei,
  type Gruppenschluessel,
} from '@cdp/regeln/verschluesselung';
import {
  neuerWiederherstellungscode,
  oeffneMitCode,
  verschliesseMitCode,
} from '@cdp/regeln/wiederherstellung';
import { Client as Pg } from 'pg';
import { expect, it, onTestFinished } from 'vitest';
import { cookieAus, neuerClient, testserver, type Client } from './hilfe.ts';

const json = async <T>(antwort: Promise<Response>) => (await (await antwort).json()) as T;
const status = async (antwort: Promise<Response>) => (await antwort).status;
const ring = (client: Client) => json<Schluesselring>(client.hole('/api/schluessel'));
const empfaenger = (client: Client) =>
  json<Empfaenger[]>(client.hole('/api/schluessel/empfaenger'));
const geraete = (client: Client) => json<Geraet[]>(client.hole('/api/geraete'));

/** Verhält sich wie die App auf einem Gerät mit Zugang. */
async function mitZugang(client: Client, start: Gruppenschluessel) {
  const paar = await neuesPaar();
  const bekannte = [start];
  const { geraet } = await ring(client);
  const ausweis = await neuerAusweis(start, geraet.id, await oeffentlicherTeil(paar));
  expect(await status(client.sende('PUT', '/api/schluessel/ausweis', ausweis))).toBe(204);
  const { id: ich } = await json<Ich>(client.hole('/api/ich'));
  return {
    ...client,
    id: geraet.id,
    bekannte,
    /** Holt den neuesten Schlüssel und alle dazwischen. */
    async holeNach() {
      const stand = await ring(client);
      const { umschlag } = stand.geraet;
      const neu = await oeffneUmschlag(paar, geraet.id, stand, umschlag!);
      bekannte.splice(0, Infinity, neu, ...(await oeffneAeltere(neu, stand.vorherige)));
    },
    async wechsle(ohne?: string) {
      const alle = await empfaenger(client);
      return baueWechsel(
        bekannte[0]!,
        bekannte,
        alle.filter((e) => e.id !== ohne),
      );
    },
    async schreibe(text: string, schluessel = bekannte[0]!) {
      const id = randomUUID();
      const inhalt = await verschluessle(schluessel, stelleImChat(id, ich), { text });
      return status(client.sende('POST', '/api/nachrichten', { id, inhalt }));
    },
    async lies() {
      const alle = await json<GesendeteNachricht[]>(client.hole('/api/nachrichten'));
      return Promise.all(alle.map((n) => entziffere(n, bekannte)));
    },
  };
}

const entziffere = ({ id, von, inhalt }: GesendeteNachricht, bekannte: Gruppenschluessel[]) => {
  const passender = bekannte.find((s) => s.version === inhalt!.version) ?? bekannte[0]!;
  return entschluessle<{ text: string }>(passender, stelleImChat(id, von), inhalt!).then(
    ({ text }) => text,
    () => 'unlesbar',
  );
};

/** Merle hat Handy und Laptop, Tarek ein Handy. Alle drei haben Zugang. */
async function gruppe() {
  const server = await testserver();
  const schluessel = neuerSchluessel(1);
  const merle = await server.mitglied('Merle');
  const { version, kennung } = schluessel;
  expect(await status(merle.sende('POST', '/api/schluessel', { version, kennung }))).toBe(204);
  const handy = await mitZugang(merle, schluessel);
  const laptop = await mitZugang(await server.melde('merle@example.org'), schluessel);
  const tarek = await mitZugang(await server.mitglied('Tarek'), schluessel);
  return { ...server, schluessel, handy, laptop, tarek };
}

it('zeigt nur die eigenen Geräte, mit Namen und letzter Nutzung', async () => {
  const { sende, adresse, handy, laptop, tarek } = await gruppe();
  await sende('PUT', '/api/test/uhr', { zeit: '2031-05-04T10:00:00Z' });
  await fetch(`${adresse}/api/mitglieder`, {
    headers: {
      cookie: handy.cookie,
      'user-agent':
        'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1',
    },
  });
  await sende('PUT', '/api/test/uhr', { zeit: '2031-05-06T18:30:00Z' });
  const liste = await geraete(laptop);
  expect(liste).toEqual([
    {
      id: laptop.id,
      name: 'Unbekanntes Gerät',
      zuletzt: expect.stringMatching(/^2031-05-06T18:30:/),
      dieses: true,
    },
    {
      id: handy.id,
      name: 'Safari auf iPhone',
      zuletzt: expect.stringMatching(/^2031-05-04T10:00:/),
      dieses: false,
    },
  ]);
  expect((await geraete(tarek)).map((g) => g.id)).toEqual([tarek.id]);
});

it('nimmt einem abgemeldeten Gerät sofort den Zugang, auch die offene Verbindung', async () => {
  const { handy, laptop, tarek } = await gruppe();
  const amLaptop = await laptop.hoereZu();
  const beiTarek = await tarek.hoereZu();
  // Fremde Geräte meldet niemand ab.
  expect(await status(tarek.sende('DELETE', `/api/geraete/${laptop.id}`, {}))).toBe(404);
  expect(await status(laptop.hole('/api/ich'))).toBe(200);

  expect(await status(handy.sende('DELETE', `/api/geraete/${laptop.id}`, {}))).toBe(204);
  expect(await amLaptop()).toBe('getrennt');
  await expect(laptop.hoereZu()).rejects.toThrow(/401/);
  for (const pfad of ['ich', 'nachrichten', 'schluessel', 'schluessel/empfaenger', 'geraete'])
    expect(await status(laptop.hole(`/api/${pfad}`)), pfad).toBe(401);
  expect(await laptop.schreibe('Noch da?')).toBe(401);
  expect(await beiTarek()).toEqual({ art: 'aenderung', bereich: 'geraete' });
  expect(await beiTarek()).toEqual({ art: 'aenderung', bereich: 'schluessel' });
  expect((await geraete(handy)).map((g) => g.id)).toEqual([handy.id]);
});

it('wechselt beim Abmelden den Schlüssel: Verbleibende lesen alles, das entfernte Gerät nichts Neues', async () => {
  const { handy, laptop, tarek, schluessel } = await gruppe();
  expect(await laptop.schreibe('Vorher')).toBe(201);
  const wechsel = await handy.wechsle(laptop.id);
  expect(await status(handy.sende('DELETE', `/api/geraete/${laptop.id}`, { wechsel }))).toBe(204);
  expect(await ring(handy)).toMatchObject({ version: 2, gesperrt: false });

  // Mit dem alten Schlüssel nimmt der Server nichts mehr an, auch nicht von Mitgliedern.
  expect(await tarek.schreibe('Zu alt')).toBe(409);
  await handy.holeNach();
  expect(await handy.schreibe('Nachher')).toBe(201);
  // Tarek war die ganze Zeit nicht da und braucht keinen QR-Code.
  await tarek.holeNach();
  expect(await tarek.lies()).toEqual(['Vorher', 'Nachher']);
  expect(await tarek.schreibe('Bin wieder da')).toBe(201);

  // Das entfernte Gerät kommt an nichts heran. Und selbst mit allem aus der Datenbank läse es nur Altes.
  expect(await status(laptop.hole('/api/nachrichten'))).toBe(401);
  const alle = await json<GesendeteNachricht[]>(handy.hole('/api/nachrichten'));
  const gelesen = await Promise.all(alle.map((n) => entziffere(n, [schluessel])));
  expect(gelesen).toEqual(['Vorher', 'unlesbar', 'unlesbar']);
});

it('nimmt auch Reaktionen und Antworten nach dem Abmelden nur mit dem neuen Schlüssel an', async () => {
  const { handy, laptop, tarek, schluessel } = await gruppe();
  await handy.schreibe('Vorher');
  const [vorher] = await json<GesendeteNachricht[]>(tarek.hole('/api/nachrichten'));
  const { id: ich } = await json<Ich>(tarek.hole('/api/ich'));
  const reagiere = async (mit: Gruppenschluessel) => {
    const stelle = stelleDerReaktion(vorher!.id, ich);
    const inhalt = await verschluessle(mit, stelle, alsReaktion(['👍']));
    return status(tarek.sende('PUT', `/api/nachrichten/${vorher!.id}/reaktion`, { inhalt }));
  };
  const antworte = async (mit: Gruppenschluessel) => {
    const id = randomUUID();
    const antwortAuf = vorher!.id;
    const inhalt = await verschluessle(mit, stelleImChat(id, ich, antwortAuf), { text: 'Ja' });
    return status(tarek.sende('POST', '/api/nachrichten', { id, inhalt, antwortAuf }));
  };
  expect(await reagiere(schluessel)).toBe(204);

  await laptop.sende('DELETE', '/api/sitzung');
  expect(await reagiere(schluessel)).toBe(409);
  expect(await antworte(schluessel)).toBe(409);
  await tarek.sende('POST', '/api/schluessel', await tarek.wechsle());
  await tarek.holeNach();
  expect(await reagiere(schluessel)).toBe(409);
  expect(await antworte(schluessel)).toBe(409);
  expect(await reagiere(tarek.bekannte[0]!)).toBe(204);
  expect(await antworte(tarek.bekannte[0]!)).toBe(201);
  const alle = await json<GesendeteNachricht[]>(handy.hole('/api/nachrichten'));
  expect(alle).toMatchObject([
    { inhalt: { version: 1 }, reaktionen: [{ von: ich, inhalt: { version: 2 } }] },
    { inhalt: { version: 2 }, antwortAuf: vorher!.id },
  ]);
});

/** Der Laptop hat sich abgemeldet, und Tarek hat den Schlüssel schon gewechselt. */
async function nachWechsel(server: Awaited<ReturnType<typeof gruppe>>) {
  const { laptop, tarek } = server;
  expect(await status(laptop.sende('DELETE', '/api/sitzung'))).toBe(204);
  expect(await status(tarek.sende('POST', '/api/schluessel', await tarek.wechsle()))).toBe(204);
  await tarek.holeNach();
  return tarek.bekannte[0]!;
}

it('nimmt Kommentare, Dateien, Ausgaben und den Zahlungsweg nur mit dem aktuellen Schlüssel an', async () => {
  const server = await gruppe();
  const { handy, laptop, tarek, schluessel } = server;
  const { id: merle } = await json<Ich>(handy.hole('/api/ich'));
  const { id: ich } = await json<Ich>(tarek.hole('/api/ich'));
  const termin = randomUUID();
  const treffen = { id: termin, titel: 'Pizza essen', tag: '2031-05-10', uhrzeit: '18:00' };
  expect(await status(handy.sende('POST', '/api/termine', treffen))).toBe(201);

  const wege: Record<string, (mit: Gruppenschluessel, id?: string) => Promise<number>> = {
    async kommentar(mit, id = randomUUID()) {
      const inhalt = await verschluessle(mit, stelleAmTermin(termin, id, ich), { text: 'Gern' });
      return status(tarek.sende('POST', `/api/termine/${termin}/kommentare`, { id, inhalt }));
    },
    async datei(mit, id = randomUUID()) {
      const geheim = await verschluessleDatei(mit, id, new TextEncoder().encode('Ein Foto'));
      return status(tarek.sende('PUT', `/api/dateien/${id}?version=${mit.version}`, geheim));
    },
    async ausgabe(mit, id = randomUUID()) {
      const inhalt = await verschluessle(mit, stelleDerAusgabe(id, ich), { titel: 'Hotel' });
      const ausgabe = { id, inhalt, betrag: 2000, bezahltVon: merle, fuer: [merle, ich] };
      return status(tarek.sende('POST', '/api/ausgaben', ausgabe));
    },
    async zahlung(mit, id = randomUUID()) {
      const inhalt = await verschluessle(mit, stelleDerZahlung(id, ich), alsZahlungsweg('Scheck'));
      const zahlung = { id, von: ich, an: merle, betrag: 100, art: 'anders', inhalt };
      return status(tarek.sende('POST', '/api/zahlungen', zahlung));
    },
  };
  const vorher = randomUUID();
  expect(await wege.ausgabe!(schluessel, vorher)).toBe(201);

  // Solange noch keiner gewechselt hat, geht gar nichts.
  await laptop.sende('DELETE', '/api/sitzung');
  for (const [name, weg] of Object.entries(wege)) expect(await weg(schluessel), name).toBe(409);
  expect(await status(tarek.sende('POST', '/api/schluessel', await tarek.wechsle()))).toBe(204);
  await tarek.holeNach();
  for (const [name, weg] of Object.entries(wege)) {
    expect(await weg(schluessel), name).toBe(409);
    expect([201, 204], name).toContain(await weg(tarek.bekannte[0]!));
  }
  // Fehlte vorher nur die Antwort, kommt sie mit dem neuen Schlüssel nicht doppelt an.
  expect(await wege.ausgabe!(tarek.bekannte[0]!, vorher)).toBe(201);
  const ausgaben = await json<GesendeteAusgabe[]>(tarek.hole('/api/ausgaben'));
  expect(ausgaben.map((a) => a.inhalt.version)).toEqual([1, 2]);
  // Die Terminkarte und je eine Zeile für zwei Ausgaben.
  expect(await json<unknown[]>(tarek.hole('/api/nachrichten'))).toHaveLength(3);
});

it('nimmt eine Nachricht nur mit einer Datei an, die denselben Schlüssel hat', async () => {
  const server = await gruppe();
  const { tarek, schluessel } = server;
  const { id: ich } = await json<Ich>(tarek.hole('/api/ich'));
  const id = randomUUID();
  const ladeHoch = async (mit: Gruppenschluessel) => {
    const geheim = await verschluessleDatei(mit, id, new TextEncoder().encode('Ein Foto'));
    return status(tarek.sende('PUT', `/api/dateien/${id}?version=${mit.version}`, geheim));
  };
  const schreibe = async (mit: Gruppenschluessel) => {
    const inhalt = await verschluessle(mit, stelleImChat(id, ich), { text: '' });
    return status(tarek.sende('POST', '/api/nachrichten', { id, inhalt, datei: id }));
  };
  expect(await ladeHoch(schluessel)).toBe(204);
  const neuer = await nachWechsel(server);
  // Das Foto liegt schon da, aber mit dem alten Schlüssel.
  expect(await schreibe(neuer)).toBe(409);
  expect(await json(tarek.hole('/api/nachrichten'))).toEqual([]);
  expect(await ladeHoch(neuer)).toBe(204);
  expect(await schreibe(neuer)).toBe(201);
});

/** Tarek schuldet Merle 10 €, und laut Merle ist seine Zahlung nicht angekommen. */
async function ungeklaert({ handy, tarek }: Awaited<ReturnType<typeof gruppe>>) {
  const { id: an } = await json<Ich>(handy.hole('/api/ich'));
  const { id: von } = await json<Ich>(tarek.hole('/api/ich'));
  const ausgabe = randomUUID();
  const klar = { titel: 'Hotel' };
  const inhalt = await verschluessle(handy.bekannte[0]!, stelleDerAusgabe(ausgabe, an), klar);
  const neu = { id: ausgabe, inhalt, betrag: 1000, bezahltVon: an, fuer: [von] };
  expect(await status(handy.sende('POST', '/api/ausgaben', neu))).toBe(201);
  const id = randomUUID();
  const zahlung = { id, von, an, betrag: 1000, art: 'bar' };
  expect(await status(tarek.sende('POST', '/api/zahlungen', zahlung))).toBe(201);
  const tu = (client: Client, aktion: string, mehr: object = {}) =>
    status(client.sende('POST', `/api/zahlungen/${id}/aktion`, { aktion, ...mehr }));
  expect(await tu(handy, 'nichtsBekommen')).toBe(204);
  const ladeHoch = async (mit: Gruppenschluessel, datei: string) => {
    const geheim = await verschluessleDatei(mit, datei, new TextEncoder().encode('Ein Bild'));
    return status(tarek.sende('PUT', `/api/dateien/${datei}?version=${mit.version}`, geheim));
  };
  const frage = async (mit: Gruppenschluessel, datei: string) => {
    const foto = { datei: { id: datei, version: mit.version, typ: 'image/jpeg' } };
    const nachweis = await verschluessle(mit, stelleDesNachweises(id, von), { nachweis: foto });
    return tu(tarek, 'nochEinmalFragen', { nachweis: { datei, inhalt: nachweis } });
  };
  return { id, von, an, tu, ladeHoch, frage };
}

it('nimmt Beleg und Nachweis nur mit dem aktuellen Schlüssel an, Bild und Inhalt mit demselben', async () => {
  const server = await gruppe();
  const { handy, laptop, tarek, schluessel } = server;
  const { von, an, tu, ladeHoch, frage } = await ungeklaert(server);
  const [beleg, nachweis] = [randomUUID(), randomUUID()];
  const trageEin = async (mit: Gruppenschluessel) => {
    const inhalt = await verschluessle(mit, stelleDerAusgabe(beleg, von), { titel: 'Eis' });
    const ausgabe = { id: beleg, inhalt, betrag: 800, bezahltVon: von, fuer: [von, an] };
    return status(tarek.sende('POST', '/api/ausgaben', { ...ausgabe, datei: beleg }));
  };
  const wege = [
    { datei: beleg, sende: trageEin, ok: 201 },
    { datei: nachweis, sende: (mit: Gruppenschluessel) => frage(mit, nachweis), ok: 204 },
  ];
  for (const { datei } of wege) expect(await ladeHoch(schluessel, datei)).toBe(204);

  // Der Schlüssel wechselt zwischen Hochladen und Absenden.
  await laptop.sende('DELETE', '/api/sitzung');
  for (const { sende } of wege) expect(await sende(schluessel)).toBe(409);
  expect(await status(tarek.sende('POST', '/api/schluessel', await tarek.wechsle()))).toBe(204);
  await tarek.holeNach();
  const neuer = tarek.bekannte[0]!;
  for (const { datei, sende, ok } of wege) {
    expect(await sende(schluessel)).toBe(409);
    // Das Bild liegt noch mit dem alten da.
    expect(await sende(neuer)).toBe(409);
    expect(await ladeHoch(neuer, datei)).toBe(204);
    expect(await sende(neuer)).toBe(ok);
  }
  expect(await json<GesendeteAusgabe[]>(handy.hole('/api/ausgaben'))).toHaveLength(2);
  const [zahlung] = await json<GesendeteZahlung[]>(handy.hole('/api/zahlungen'));
  expect(zahlung).toMatchObject({ status: 'offen', nachweis: { version: 2 } });

  // Ohne neues Bild braucht das Fragen keinen Schlüssel, und der frühere Nachweis bleibt.
  expect(await tu(handy, 'nichtsBekommen')).toBe(204);
  await handy.sende('DELETE', '/api/sitzung');
  expect(await tu(tarek, 'nochEinmalFragen')).toBe(204);
  expect(await status(tarek.hole(`/api/dateien/${nachweis}`))).toBe(200);
});

it.each(['zahler', 'empfaenger'] as const)(
  'lässt Karte und Nachweis im Chat stehen, wenn der %s die Gruppe verlässt',
  async (geht) => {
    const server = await gruppe();
    const { handy, tarek, mitglied, schluessel } = server;
    const ida = await mitZugang(await mitglied('Ida'), schluessel);
    const { id, tu, ladeHoch, frage } = await ungeklaert(server);
    const datei = randomUUID();
    await ladeHoch(schluessel, datei);
    expect(await frage(schluessel, datei)).toBe(204);
    expect(await tu(handy, 'nichtsBekommen')).toBe(204);
    expect(await tu(handy, 'inDenChat')).toBe(204);
    const [weg, bleibt] = geht === 'zahler' ? [tarek, handy] : [handy, tarek];
    expect(await status(weg.sende('DELETE', '/api/ich'))).toBe(204);

    for (const pfad of [`dateien/${datei}`, 'zahlungen', 'ausgaben'])
      expect(await status(weg.hole(`/api/${pfad}`)), pfad).toBe(401);
    for (const client of [bleibt, ida]) {
      expect(await status(client.hole(`/api/dateien/${datei}`))).toBe(200);
      const zahlungen = await json<GesendeteZahlung[]>(client.hole('/api/zahlungen'));
      expect(zahlungen).toMatchObject([{ id, imChat: true, nachweis: { version: 1 } }]);
      const verlauf = await json<GesendeteNachricht[]>(client.hole('/api/nachrichten'));
      expect(verlauf.filter((n) => n.zahlungId === id)).toHaveLength(1);
    }
    // Zieht das verbliebene Mitglied sie zurück, verschwindet auch das Bild.
    expect(await tu(bleibt, 'zurueckziehen')).toBe(204);
    expect(await status(ida.hole(`/api/dateien/${datei}`))).toBe(404);
  },
);

it('stellt nichts mehr in den Chat, wenn das verbliebene Mitglied allein entscheidet', async () => {
  const server = await gruppe();
  const { handy, tarek } = server;
  const { tu } = await ungeklaert(server);
  expect(await tu(tarek, 'nochEinmalFragen')).toBe(204);
  expect(await tu(handy, 'nichtsBekommen')).toBe(204);
  expect(await status(tarek.sende('DELETE', '/api/ich'))).toBe(204);
  expect(await tu(handy, 'inDenChat')).toBe(403);
  expect(await tu(handy, 'bestaetigen')).toBe(204);
});

it('hebt den neuesten Schlüssel auf, auch wenn ein Gerät mehrere Wechsel verpasst hat', async () => {
  const { handy, laptop, tarek, melde } = await gruppe();
  await handy.schreibe('Eins');
  let wechsel = await handy.wechsle(laptop.id);
  await handy.sende('DELETE', `/api/geraete/${laptop.id}`, { wechsel });
  await handy.holeNach();
  await handy.schreibe('Zwei');
  const drittes = await melde('merle@example.org');
  expect(await status(drittes.sende('DELETE', '/api/sitzung'))).toBe(204);
  wechsel = await handy.wechsle();
  expect(await status(handy.sende('POST', '/api/schluessel', wechsel))).toBe(204);
  await handy.holeNach();
  await handy.schreibe('Drei');
  await tarek.holeNach();
  expect(await tarek.lies()).toEqual(['Eins', 'Zwei', 'Drei']);
});

it('nimmt nach dem Abmelden nichts Neues an, bis ein verbleibendes Gerät den Schlüssel wechselt', async () => {
  const { handy, laptop, tarek } = await gruppe();
  // Ohne Anlass gibt es keinen neuen Schlüssel.
  expect(await status(handy.sende('POST', '/api/schluessel', await handy.wechsle()))).toBe(409);
  // Ein Gerät, das sich selbst abmeldet, kennt den neuen Schlüssel nicht.
  expect(await status(laptop.sende('DELETE', '/api/sitzung'))).toBe(204);
  expect(await ring(tarek)).toMatchObject({ version: 1, gesperrt: true });
  expect(await tarek.schreibe('Zu früh')).toBe(409);

  // Handy und Tarek bemerken es gleichzeitig. Einer gewinnt, beide lesen weiter.
  const [a, b] = await Promise.all([handy.wechsle(), tarek.wechsle()]);
  const ergebnis = await Promise.all([
    status(handy.sende('POST', '/api/schluessel', a)),
    status(tarek.sende('POST', '/api/schluessel', b)),
  ]);
  expect(ergebnis.sort()).toEqual([204, 409]);
  await handy.holeNach();
  await tarek.holeNach();
  expect(handy.bekannte).toEqual(tarek.bekannte);
  expect(await tarek.schreibe('Jetzt geht es')).toBe(201);
  expect(await handy.lies()).toEqual(['Jetzt geht es']);
});

it('lässt bei einem Wechsel niemanden aus und niemanden zu, der nicht dazugehört', async () => {
  const { handy, laptop, tarek } = await gruppe();
  const zuFrueh = await handy.wechsle();
  await laptop.sende('DELETE', '/api/sitzung');
  // Der Umschlag für den abgemeldeten Laptop ist noch dabei.
  expect(await status(handy.sende('POST', '/api/schluessel', zuFrueh))).toBe(409);
  const wechsel = await handy.wechsle();
  const { [tarek.id]: _fehlt, ...umschlaege } = wechsel.umschlaege;
  expect(await status(handy.sende('POST', '/api/schluessel', { ...wechsel, umschlaege }))).toBe(
    409,
  );
  for (const falsch of [
    { ...wechsel, geheimnis: 'x' },
    { ...wechsel, vorheriger: 'kurz' },
    { ...wechsel, umschlaege: { ...wechsel.umschlaege, [tarek.id]: 'offen' } },
  ])
    expect(await status(handy.sende('POST', '/api/schluessel', falsch))).toBe(400);
  expect(await status(handy.sende('POST', '/api/schluessel', { ...wechsel, version: 3 }))).toBe(
    409,
  );
  expect(await ring(tarek)).toMatchObject({ version: 1, gesperrt: true });
});

it('gibt einem Gerät, das nur angemeldet ist, keinen neuen Schlüssel', async () => {
  const { handy, laptop, schluessel, melde } = await gruppe();
  const wechsel = await handy.wechsle(laptop.id);
  await handy.sende('DELETE', `/api/geraete/${laptop.id}`, { wechsel });
  // Wer das verlorene Gerät hat, kommt vielleicht noch an die E-Mails und den alten Schlüssel.
  const finder = await melde('merle@example.org');
  const { geraet } = await ring(finder);
  expect(geraet).toMatchObject({ ausweis: null, umschlag: null });
  const oeffentlich = await oeffentlicherTeil(await neuesPaar());
  const ausweis = await neuerAusweis(schluessel, geraet.id, oeffentlich);
  expect(await status(finder.sende('PUT', '/api/schluessel/ausweis', ausweis))).toBe(409);
  expect((await empfaenger(handy)).map((e) => e.id)).not.toContain(geraet.id);
});

it('nennt die anderen Mitglieder, bei denen kein neuer Schlüssel von selbst ankommt', async () => {
  const { handy, laptop, tarek, schluessel, mitglied, melde } = await gruppe();
  const ohne = (client: Client) => json<string[]>(client.hole('/api/schluessel/ohne-ausweis'));
  const idVon = async (client: Client) => (await json<Ich>(client.hole('/api/ich'))).id;
  expect(await ohne(handy)).toEqual([]);
  const ida = await mitglied('Ida');
  const jonte = await mitglied('Jonte');
  const [idas, jontes] = [await idVon(ida), await idVon(jonte)];
  // Ein zweites Gerät ohne Zugang ändert nichts, solange Tareks Handy einen hat.
  await melde('tarek@example.org');
  expect(await ohne(handy)).toEqual([idas, jontes]);
  // Nach sich selbst fragt niemand.
  expect(await ohne(ida)).toEqual([jontes]);

  // Eine offene Rückfrage erfährt sofort, dass Ida keinen mehr braucht.
  const beiMerle = await handy.hoereZu();
  const mitGeraet = await mitZugang(ida, schluessel);
  expect(await beiMerle()).toEqual({ art: 'aenderung', bereich: 'geraete' });
  expect(await ohne(handy)).toEqual([jontes]);
  // Ohne Gerät genügt auch ein Wiederherstellungscode.
  const paket = await verschliesseMitCode(neuerWiederherstellungscode(), idas, schluessel);
  const code = { ...paket, ersetzt: null };
  expect(await status(mitGeraet.sende('PUT', '/api/wiederherstellung', code))).toBe(204);
  for (const client of [ida, tarek]) await client.sende('DELETE', '/api/sitzung');
  expect(await ohne(laptop)).toEqual([await idVon(await melde('tarek@example.org')), jontes]);
  // Wer die Gruppe verlassen hat, braucht keinen mehr.
  expect(await status(jonte.sende('DELETE', '/api/ich'))).toBe(204);
  expect(await ohne(laptop)).toHaveLength(1);
  expect(await status(jonte.hole('/api/schluessel/ohne-ausweis'))).toBe(401);
});

it('lässt ein entferntes Gerät auch vor dem Wechsel nicht über die E-Mails zurück', async () => {
  const { handy, laptop, tarek, schluessel, melde } = await gruppe();
  // Merles neues Handy ist nur angemeldet und kann den Schlüssel deshalb nicht gleich wechseln.
  const neues = await melde('merle@example.org');
  for (const { id } of [handy, laptop])
    expect(await status(neues.sende('DELETE', `/api/geraete/${id}`, {}))).toBe(204);
  expect(await ring(neues)).toMatchObject({ version: 1, gesperrt: true });

  // Das Gerät hat noch den Schlüssel, der gerade der aktuelle ist.
  const finder = await melde('merle@example.org');
  const weisAus = async (client: Client) => {
    const oeffentlich = await oeffentlicherTeil(await neuesPaar());
    const ausweis = await neuerAusweis(schluessel, (await ring(client)).geraet.id, oeffentlich);
    return status(client.sende('PUT', '/api/schluessel/ausweis', ausweis));
  };
  expect(await weisAus(finder)).toBe(409);
  const { id } = await json<Ich>(finder.hole('/api/ich'));
  const paket = await verschliesseMitCode(neuerWiederherstellungscode(), id, schluessel);
  const neuerCode = { ...paket, ersetzt: null };
  expect(await status(finder.sende('PUT', '/api/wiederherstellung', neuerCode))).toBe(409);
  // Auch wenn es selbst noch ein Gerät abmeldet, zählt es nicht als eines von vorher.
  const zweites = await ring(await melde('merle@example.org'));
  expect(await status(finder.sende('DELETE', `/api/geraete/${zweites.geraet.id}`, {}))).toBe(204);
  expect(await weisAus(finder)).toBe(409);
  expect((await empfaenger(tarek)).map((e) => e.id)).toEqual([tarek.id]);

  // Das neue Handy war schon vorher da. Mit QR-Code oder Wiederherstellungscode ist es dabei.
  expect(await weisAus(neues)).toBe(204);
  expect(await status(tarek.sende('POST', '/api/schluessel', await tarek.wechsle()))).toBe(204);
  expect((await ring(neues)).geraet.umschlag).toEqual(expect.any(String));
  expect((await ring(finder)).geraet.umschlag).toBeNull();
});

it('lässt wieder jemanden zu, wenn von vorher kein Gerät mehr da ist', async () => {
  const { handy, laptop, tarek, schluessel, melde } = await gruppe();
  await handy.sende('DELETE', `/api/geraete/${laptop.id}`, {});
  for (const client of [handy, tarek]) await client.sende('DELETE', '/api/sitzung');
  const wieder = await mitZugang(await melde('merle@example.org'), schluessel);
  expect(await status(wieder.sende('POST', '/api/schluessel', await wieder.wechsle()))).toBe(204);
});

it('nimmt einen neuen Schlüssel nur von einem Gerät an, das ihn selbst bekommt', async () => {
  const { handy, laptop, tarek, melde } = await gruppe();
  const nurAngemeldet = await melde('merle@example.org');
  const wechsel = await handy.wechsle(laptop.id);
  const leer = Object.fromEntries(Object.keys(wechsel.umschlaege).map((id) => [id, null]));
  // Sonst gälte danach ein Schlüssel, den niemand hat.
  for (const umschlaege of [leer, wechsel.umschlaege])
    expect(
      await status(
        nurAngemeldet.sende('DELETE', `/api/geraete/${laptop.id}`, {
          wechsel: { ...wechsel, umschlaege },
        }),
      ),
    ).toBe(409);
  expect(await status(laptop.hole('/api/ich'))).toBe(200);
  await laptop.sende('DELETE', '/api/sitzung');
  for (const [client, umschlaege] of [
    [nurAngemeldet, wechsel.umschlaege],
    [tarek, leer],
  ] as const)
    expect(await status(client.sende('POST', '/api/schluessel', { ...wechsel, umschlaege }))).toBe(
      409,
    );
  expect(await ring(tarek)).toMatchObject({ version: 1, gesperrt: true });
});

it('lässt den Wiederherstellungscode nach einem Wechsel weiter gelten', async () => {
  const { handy, laptop, tarek, schluessel, melde } = await gruppe();
  const { id } = await json<Ich>(tarek.hole('/api/ich'));
  const code = neuerWiederherstellungscode();
  const paket = await verschliesseMitCode(code, id, schluessel);
  const PFAD = '/api/wiederherstellung';
  expect(await status(tarek.sende('PUT', PFAD, { ...paket, ersetzt: null }))).toBe(204);
  const wechsel = await handy.wechsle(laptop.id);
  await handy.sende('DELETE', `/api/geraete/${laptop.id}`, { wechsel });
  await handy.holeNach();
  await handy.schreibe('Nach dem Wechsel');

  const neues = await melde('tarek@example.org');
  const stand = await json<Wiederherstellung>(neues.hole(PFAD));
  expect(await oeffneMitCode(code, id, stand)).toEqual(handy.bekannte[0]);
  expect(stand.veraltet).toBeUndefined();
  // Ein Code mit dem alten Schlüssel wäre von Anfang an veraltet.
  const alt = await verschliesseMitCode(code, id, schluessel);
  expect(await status(neues.sende('PUT', PFAD, { ...alt, ersetzt: paket.kennung }))).toBe(409);
});

it('ersetzt beim Abmelden den Wiederherstellungscode, und der alte öffnet nichts mehr', async () => {
  const { handy, laptop, tarek, schluessel, melde } = await gruppe();
  const PFAD = '/api/wiederherstellung';
  const { id } = await json<Ich>(handy.hole('/api/ich'));
  const alterCode = neuerWiederherstellungscode();
  const altes = await verschliesseMitCode(alterCode, id, schluessel);
  expect(await status(laptop.sende('PUT', PFAD, { ...altes, ersetzt: null }))).toBe(204);

  const neuerCode = neuerWiederherstellungscode();
  const paket = await verschliesseMitCode(neuerCode, id, schluessel);
  const alle = (await empfaenger(handy)).filter((e) => ![laptop.id, altes.kennung].includes(e.id));
  const bekommen = [...alle, { id: paket.kennung, ausweis: paket.ausweis }];
  const wechsel = await baueWechsel(schluessel, [schluessel], bekommen);
  const meldeAb = (inhalt: object) =>
    status(handy.sende('DELETE', `/api/geraete/${laptop.id}`, inhalt));
  // Scheitert etwas, bleibt alles beim Alten.
  const fremd = { ...paket, inhalt: { ...paket.inhalt, version: 2 } };
  expect(await meldeAb({ wiederherstellung: fremd })).toBe(409);
  expect(await meldeAb({ wiederherstellung: paket, wechsel: await handy.wechsle() })).toBe(409);
  expect(await meldeAb({ wiederherstellung: { ...paket, code: neuerCode } })).toBe(400);
  expect(await json(laptop.hole(PFAD))).toMatchObject({ kennung: altes.kennung });

  const beiTarek = await tarek.hoereZu();
  expect(await meldeAb({ wiederherstellung: paket, wechsel })).toBe(204);
  for (const bereich of ['geraete', 'schluessel', 'einladungen', 'wiederherstellung'])
    expect(await beiTarek()).toEqual({ art: 'aenderung', bereich });
  await handy.holeNach();

  // Auch nach einer neuen Anmeldung per E-Mail auf dem abgemeldeten Gerät.
  const finder = await melde('merle@example.org');
  const stand = await json<Wiederherstellung>(finder.hole(PFAD));
  await expect(oeffneMitCode(alterCode, id, stand)).rejects.toThrow();
  expect(await oeffneMitCode(neuerCode, id, stand)).toEqual(handy.bekannte[0]);
  expect((await empfaenger(handy)).map((e) => e.id)).not.toContain(altes.kennung);
});

it('lässt den Wiederherstellungscode gelten, wenn das abmeldende Gerät keinen Zugang hat', async () => {
  const { handy, laptop, tarek, schluessel, melde } = await gruppe();
  const PFAD = '/api/wiederherstellung';
  const { id } = await json<Ich>(handy.hole('/api/ich'));
  const code = neuerWiederherstellungscode();
  const paket = await verschliesseMitCode(code, id, schluessel);
  await laptop.sende('PUT', PFAD, { ...paket, ersetzt: null });
  const neues = await melde('merle@example.org');
  for (const weg of [handy, laptop])
    expect(await status(neues.sende('DELETE', `/api/geraete/${weg.id}`, {}))).toBe(204);
  expect(await status(tarek.sende('POST', '/api/schluessel', await tarek.wechsle()))).toBe(204);
  await tarek.holeNach();
  const stand = await json<Wiederherstellung>(neues.hole(PFAD));
  expect(await oeffneMitCode(code, id, stand)).toEqual(tarek.bekannte[0]);

  // Wer erst nach dem Abmelden dazukam, ersetzt den Code auch auf diesem Weg nicht.
  const finder = await melde('merle@example.org');
  const ziel = (await ring(neues)).geraet.id;
  const eigener = await verschliesseMitCode(neuerWiederherstellungscode(), id, schluessel);
  const inhalt = { wiederherstellung: eigener };
  expect(await status(finder.sende('DELETE', `/api/geraete/${ziel}`, inhalt))).toBe(409);
  expect(await status(neues.hole('/api/ich'))).toBe(200);
});

it('macht beim Abmelden eines Geräts die offenen Einladungslinks des Mitglieds ungültig', async () => {
  const { handy, laptop, tarek, sende } = await gruppe();
  const ladeEin = (client: Client) =>
    json<{ token: string }>(client.sende('POST', '/api/einladungen'));
  const stand = async ({ token }: { token: string }) =>
    (await json<{ stand: string }>(sende('POST', '/api/einladung', { token }))).stand;
  const vomLaptop = await ladeEin(laptop);
  const vonTarek = await ladeEin(tarek);
  // Auch ein Link, der im selben Moment entsteht, bleibt nicht übrig.
  const gleichzeitig = Array.from({ length: 8 }, () =>
    status(laptop.sende('POST', '/api/einladungen')),
  );
  expect(await status(handy.sende('DELETE', `/api/geraete/${laptop.id}`, {}))).toBe(204);
  for (const s of await Promise.all(gleichzeitig)) expect([201, 401]).toContain(s);
  expect(await stand(vomLaptop)).toBe('zurueckgezogen');
  expect(await stand(vonTarek)).toBe('gueltig');
  expect(await json<unknown[]>(handy.hole('/api/einladungen'))).toHaveLength(1);
});

it('bewahrt beim Verlassen, was schon als Antwort galt', async () => {
  const { handy, tarek } = await gruppe();
  const { id: ich } = await json<Ich>(tarek.hole('/api/ich'));
  const TAGE = { von: '2031-06-06', bis: '2031-06-08' };
  const [fest, offen] = [randomUUID(), randomUUID()];
  for (const id of [fest, offen]) {
    const ausflug = { id, art: 'ausflug', titel: 'Am See', zeitraeume: [TAGE] };
    expect(await status(handy.sende('POST', '/api/termine', ausflug))).toBe(201);
  }
  const lies = async (id: string) =>
    (await json<Termin[]>(handy.hole('/api/termine'))).find((t) => t.id === id)!;
  const stimme = async (id: string) => {
    const pfad = `/api/termine/${id}/zeitraeume/${(await lies(id)).zeitraeume[0]!.id}/stimme`;
    return status(tarek.sende('PUT', pfad, { stimme: 'ja' }));
  };
  const legeFest = async (id: string) => {
    const zeitraum = (await lies(id)).zeitraeume[0]!.id;
    return status(handy.sende('POST', `/api/termine/${id}/festlegung`, { zeitraum }));
  };
  for (const id of [fest, offen]) expect(await stimme(id)).toBe(204);
  expect(await legeFest(fest)).toBe(204);
  expect(await status(tarek.sende('DELETE', '/api/ich'))).toBe(204);
  expect(await legeFest(offen)).toBe(204);
  expect((await lies(fest)).antworten).toEqual({ [ich]: 'dabei' });
  // Festgelegt wurde erst danach. Die Stimme steht noch da, ist aber keine Zusage.
  expect((await lies(offen)).antworten).toEqual({});
  expect((await lies(offen)).zeitraeume[0]!.stimmen).toMatchObject({ [ich]: 'ja' });
});

it('macht beim Verlassen aus einer alten Stimme keine Antwort auf ein neues Datum', async () => {
  const { handy, tarek, datenbank } = await gruppe();
  const id = randomUUID();
  const zeitraeume = [{ von: '2031-06-06', bis: '2031-06-08' }];
  const ausflug = { id, art: 'ausflug', titel: 'Am See', zeitraeume };
  await handy.sende('POST', '/api/termine', ausflug);
  const lies = async () => (await json<Termin[]>(handy.hole('/api/termine')))[0]!;
  const zeitraum = (await lies()).zeitraeume[0]!.id;
  const pfad = `/api/termine/${id}/zeitraeume/${zeitraum}/stimme`;
  expect(await status(tarek.sende('PUT', pfad, { stimme: 'ja' }))).toBe(204);
  await handy.sende('POST', `/api/termine/${id}/festlegung`, { zeitraum });

  // Merle ändert gerade das Datum, und die Änderung ist noch nicht gespeichert.
  const db = new Pg({ connectionString: datenbank.url });
  await db.connect();
  onTestFinished(() => db.end());
  await db.query('BEGIN');
  await db.query('SELECT FROM termine WHERE id = $1 FOR UPDATE', [id]);
  const geht = status(tarek.sende('DELETE', '/api/ich'));
  await expect
    .poll(async () => {
      const { rows } = await db.query(
        `SELECT count(*)::int AS anzahl FROM pg_stat_activity
         WHERE datname = current_database() AND wait_event_type = 'Lock'`,
      );
      return rows[0].anzahl;
    })
    .toBe(1);
  await db.query('UPDATE zeitraeume SET festgelegt = false WHERE termin = $1', [id]);
  await db.query(
    `INSERT INTO zeitraeume (termin, von, bis, festgelegt)
     VALUES ($1, '2031-07-04', '2031-07-06', true)`,
    [id],
  );
  await db.query('COMMIT');
  expect(await geht).toBe(204);
  expect((await lies()).antworten).toEqual({});
});

it('lässt alle ändern, öffnen, festlegen und absagen, wenn der Organisator gegangen ist', async () => {
  const { handy, tarek, mitglied } = await gruppe();
  const ida = await mitglied('Ida');
  const [see, pizza, idas] = [randomUUID(), randomUUID(), randomUUID()];
  const zeitraeume = [{ von: '2031-06-06', bis: '2031-06-08' }];
  const ausflug = { art: 'ausflug', titel: 'Am See', zeitraeume };
  await tarek.sende('POST', '/api/termine', { id: see, ...ausflug });
  const treffen = { id: pizza, titel: 'Pizza essen', tag: '2031-05-10', uhrzeit: '18:00' };
  await tarek.sende('POST', '/api/termine', treffen);
  await ida.sende('POST', '/api/termine', { id: idas, ...ausflug });
  const lies = async (id: string) =>
    (await json<Termin[]>(handy.hole('/api/termine'))).find((t) => t.id === id)!;
  const titel = { titel: 'Anders' };
  const aendere = (id: string) => status(handy.sende('PUT', `/api/termine/${id}`, titel));
  const tu = (id: string, was: string, inhalt?: object) =>
    status(handy.sende('POST', `/api/termine/${id}/${was}`, inhalt));
  const legeFest = async (id: string) =>
    tu(id, 'festlegung', { zeitraum: (await lies(id)).zeitraeume[0]!.id });
  const alles = async (id: string) => [
    await aendere(id),
    await legeFest(id),
    await tu(id, 'oeffnung'),
    await tu(id, 'absage'),
  ];

  expect(await alles(see)).toEqual([403, 403, 403, 403]);
  expect(await status(tarek.sende('DELETE', '/api/ich'))).toBe(204);
  expect(await alles(see)).toEqual([204, 204, 204, 204]);
  expect(await lies(see)).toMatchObject({ titel: 'Anders', abgesagt: true });
  const datum = { von: '2031-05-11', bis: '2031-05-11', uhrzeit: '19:00' };
  expect(await status(handy.sende('PUT', `/api/termine/${pizza}`, { datum }))).toBe(204);
  // Bei allen anderen Terminen bleibt es beim Organisator.
  expect(await alles(idas)).toEqual([403, 403, 403, 403]);
});

it('teilt neue Ausgaben nicht mit Ausgeschiedenen, und ihre Schulden bleiben', async () => {
  const { handy, tarek, mitglied } = await gruppe();
  await mitglied('Ida');
  const [merle, von, ida] = (await json<Ich[]>(handy.hole('/api/mitglieder'))).map((m) => m.id);
  const trageEin = async (bezahltVon: string, fuer: string[], id: string = randomUUID()) => {
    const mit = handy.bekannte[0]!;
    const inhalt = await verschluessle(mit, stelleDerAusgabe(id, merle!), { titel: 'Hotel' });
    const ausgabe = { id, inhalt, betrag: 3000, bezahltVon, fuer };
    return status(handy.sende('POST', '/api/ausgaben', ausgabe));
  };
  const alte = randomUUID();
  const alle = [merle!, von!, ida!];
  expect(await trageEin(merle!, alle, alte)).toBe(201);
  expect(await status(tarek.sende('DELETE', '/api/ich'))).toBe(204);
  expect(await status(handy.sende('POST', '/api/schluessel', await handy.wechsle()))).toBe(204);
  await handy.holeNach();
  expect(await trageEin(merle!, alle)).toBe(409);
  expect(await trageEin(von!, [merle!, ida!])).toBe(409);
  expect(await trageEin(merle!, [merle!, ida!])).toBe(201);
  // Dieselbe Ausgabe von vorher noch einmal, weil damals nur die Antwort fehlte.
  expect(await trageEin(merle!, alle, alte)).toBe(201);
  const ausgaben = await json<GesendeteAusgabe[]>(handy.hole('/api/ausgaben'));
  expect(ausgaben.map((a) => a.fuer.length)).toEqual([3, 2]);
  expect(ausgaben[0]!.fuer).toContain(von);
});

it('meldet einen Wiederherstellungscode, der keine neuen Schlüssel bekommt', async () => {
  const { handy, laptop, tarek, schluessel } = await gruppe();
  const { id } = await json<Ich>(tarek.hole('/api/ich'));
  const paket = await verschliesseMitCode(neuerWiederherstellungscode(), id, schluessel);
  const oeffentlich = await oeffentlicherTeil(await neuesPaar());
  const ausweis = await neuerAusweis(neuerSchluessel(1), paket.kennung, oeffentlich);
  const PFAD = '/api/wiederherstellung';
  const inhalt = { ...paket, ausweis, ersetzt: null };
  expect(await status(tarek.sende('PUT', PFAD, inhalt))).toBe(204);
  const wechsel = await handy.wechsle(laptop.id);
  await handy.sende('DELETE', `/api/geraete/${laptop.id}`, { wechsel });
  expect(await json(tarek.hole(PFAD))).toMatchObject({ kennung: paket.kennung, veraltet: true });
});

it('lässt ein Mitglied gehen: Name und Nachrichten bleiben, der Zugang endet überall', async () => {
  const { handy, laptop, tarek, schluessel, sende, post } = await gruppe();
  const { id } = await json<Ich>(handy.hole('/api/ich'));
  await handy.schreibe('Macht es gut');
  const { token } = await json<{ token: string }>(handy.sende('POST', '/api/einladungen'));
  const amLaptop = await laptop.hoereZu();
  expect(await status(handy.sende('DELETE', '/api/ich'))).toBe(204);
  expect(await amLaptop()).toBe('getrennt');
  for (const geraet of [handy, laptop])
    for (const pfad of ['ich', 'nachrichten', 'schluessel'])
      expect(await status(geraet.hole(`/api/${pfad}`)), pfad).toBe(401);

  // Auch über die eigene Adresse oder einen eigenen Link geht es nicht zurück.
  const briefe = (await post('merle@example.org')).length;
  await sende('POST', '/api/anmeldung', { email: 'merle@example.org' });
  expect(await post('merle@example.org')).toHaveLength(briefe);
  expect(await json(sende('POST', '/api/einladung', { token }))).toEqual({
    stand: 'zurueckgezogen',
  });

  expect(await json(tarek.hole('/api/mitglieder'))).toEqual([
    { id, name: 'Merle', kuerzel: 'Me', ausgeschieden: true },
    { id: expect.any(String), name: 'Tarek', kuerzel: 'Ta' },
  ]);
  expect(await tarek.schreibe('Noch mit dem alten Schlüssel')).toBe(409);
  expect(await status(tarek.sende('POST', '/api/schluessel', await tarek.wechsle()))).toBe(204);
  await tarek.holeNach();
  await tarek.schreibe('Schade');
  expect(await tarek.lies()).toEqual(['Macht es gut', 'Schade']);
  const alle = await json<GesendeteNachricht[]>(tarek.hole('/api/nachrichten'));
  expect(await entziffere(alle[1]!, [schluessel])).toBe('unlesbar');

  // Mit einer neuen Einladung ist dieselbe Person ein neues Mitglied.
  const einladung = await json<{ token: string }>(tarek.sende('POST', '/api/einladungen'));
  const wieder = { token: einladung.token, name: 'Merle', email: 'merle@example.org' };
  expect(await status(sende('POST', '/api/beitritt', wieder))).toBe(200);
});

it('lässt niemanden gehen, solange sonst niemand den Chat lesen kann', async () => {
  const { mitglied } = await testserver();
  const merle = await mitglied('Merle');
  expect(await status(merle.sende('DELETE', '/api/ich'))).toBe(409);
  const schluessel = neuerSchluessel(1);
  const { version, kennung } = schluessel;
  await merle.sende('POST', '/api/schluessel', { version, kennung });
  const tarek = await mitglied('Tarek');
  expect(await status(merle.sende('DELETE', '/api/ich'))).toBe(409);
  expect(await status(merle.hole('/api/ich'))).toBe(200);
  await mitZugang(tarek, schluessel);
  // Gehen beide zugleich, bleibt trotzdem jemand übrig.
  const beide = [merle, tarek].map((c) => status(c.sende('DELETE', '/api/ich')));
  expect((await Promise.all(beide)).sort()).toEqual([204, 409]);
});

it.each(['zahler', 'empfaenger'] as const)(
  'lässt das verbliebene Mitglied als %s allein entscheiden, wenn die andere Person gegangen ist',
  async (bleibt) => {
    const { handy, mitglied } = await gruppe();
    const { id: merle } = await json<Ich>(handy.hole('/api/ich'));
    const trageEin = (client: Client, von: string, an: string, id: string = randomUUID()) =>
      client.sende('POST', '/api/zahlungen', { id, von, an, betrag: 400, art: 'bar' });
    const tu = (client: Client, id: string, aktion: string, betrag?: number) =>
      status(client.sende('POST', `/api/zahlungen/${id}/aktion`, { aktion, betrag }));
    const standVon = async (id: string) => {
      const alle = await json<GesendeteZahlung[]>(handy.hole('/api/zahlungen'));
      const z = alle.find((z) => z.id === id);
      return z ? (z.status ?? 'bestaetigt') : 'geloescht';
    };

    /** Eine Person, die 10 € bekommt oder schuldet, eine Zahlung in diesem Stand hat und dann geht. */
    const gegangen = async (name: string, vorher: [aktion: string, betrag?: number][]) => {
      const person = await mitglied(name);
      const { id: andere } = await json<Ich>(person.hole('/api/ich'));
      const [von, an] = bleibt === 'zahler' ? [merle, andere] : [andere, merle];
      const ausgabe = randomUUID();
      const stelle = stelleDerAusgabe(ausgabe, merle);
      const inhalt = await verschluessle(handy.bekannte[0]!, stelle, { titel: 'Hotel' });
      const neu = { id: ausgabe, inhalt, betrag: 1000, bezahltVon: an, fuer: [von] };
      expect(await status(handy.sende('POST', '/api/ausgaben', neu))).toBe(201);
      const [zahler, empfaenger] = bleibt === 'zahler' ? [handy, person] : [person, handy];
      const id = randomUUID();
      expect(await status(trageEin(zahler, von, an, id))).toBe(201);
      for (const [aktion, betrag] of vorher)
        expect(await tu(empfaenger, id, aktion, betrag)).toBe(204);
      const geht = async () => {
        expect(await status(person.sende('DELETE', '/api/ich'))).toBe(204);
      };
      return { id, von, an, geht };
    };
    const leute = [
      await gegangen('Ida', []),
      await gegangen('Jonte', [['nichtsBekommen']]),
      await gegangen('Kaja', [['teilbetrag', 300]]),
      await gegangen('Lasse', [['bestaetigen']]),
    ] as const;
    const [offen, ungeklaert, teilbetrag, bestaetigt] = leute;
    // Solange beide dabei sind, ändert sich nichts.
    const fremd = bleibt === 'zahler' ? 'bestaetigen' : 'zurueckziehen';
    for (const { id } of [offen, ungeklaert, teilbetrag])
      expect(await tu(handy, id, fremd)).toBe(403);
    for (const { geht } of leute) await geht();

    // Auf eine Antwort wartet niemand mehr.
    for (const aktion of ['nochNichtDa', 'nichtsBekommen', 'nochEinmalFragen'])
      for (const { id } of leute) expect(await tu(handy, id, aktion), aktion).toBe(403);
    expect(await tu(handy, offen.id, 'teilbetrag', 300)).toBe(403);
    for (const { id } of [offen, ungeklaert]) {
      expect(await tu(handy, id, 'bestaetigen')).toBe(204);
      expect(await standVon(id)).toBe('bestaetigt');
      // Auch ein Versehen lässt sich zurücknehmen.
      expect(await tu(handy, id, 'rueckgaengig')).toBe(204);
      expect(await standVon(id)).toBe('geloescht');
    }
    expect(await tu(handy, teilbetrag.id, 'zurueckziehen')).toBe(204);
    expect(await standVon(teilbetrag.id)).toBe('geloescht');
    expect(await standVon(bestaetigt.id)).toBe('bestaetigt');

    // Neue Zahlungen gelten sofort, auch wenn das Mitglied selbst bezahlt hat.
    const neue = randomUUID();
    expect(await status(trageEin(handy, offen.von, offen.an, neue))).toBe(201);
    expect(await standVon(neue)).toBe('bestaetigt');
  },
);

it('schickt entfernten Geräten und Ausgeschiedenen keine Push-Nachrichten mehr', async () => {
  const { handy, laptop, tarek, mitglied, hole } = await gruppe();
  const schalteEin = async (client: Client) => {
    const endpunkt = `https://fcm.googleapis.com/fcm/send/${randomUUID()}`;
    const p256dh = createECDH('prime256v1').generateKeys('base64url');
    const auth = randomBytes(16).toString('base64url');
    expect(await status(client.sende('PUT', '/api/push', { endpunkt, p256dh, auth }))).toBe(204);
    return async () =>
      (await json<unknown[]>(hole(`/api/test/push?an=${encodeURIComponent(endpunkt)}`))).length;
  };
  const beiMerle = await schalteEin(handy);
  const beiMerlesLaptop = await schalteEin(laptop);
  const beiTarek = await schalteEin(tarek);
  const plane = async (client: Client) => {
    const id = randomUUID();
    const treffen = { id, titel: 'Lesung', tag: '2099-05-01', uhrzeit: '19:00' };
    expect(await status(client.sende('POST', '/api/termine', treffen))).toBe(201);
    return id;
  };

  const termin = await plane(tarek);
  expect([await beiMerle(), await beiMerlesLaptop(), await beiTarek()]).toEqual([1, 1, 0]);
  const wechsel = await handy.wechsle(laptop.id);
  expect(await status(handy.sende('DELETE', `/api/geraete/${laptop.id}`, { wechsel }))).toBe(204);
  await plane(tarek);
  expect([await beiMerle(), await beiMerlesLaptop()]).toEqual([2, 1]);

  const ida = await schalteEin(await mitglied('Ida'));
  expect(await status(tarek.sende('DELETE', '/api/ich'))).toBe(204);
  await plane(handy);
  expect([await beiTarek(), await ida()]).toEqual([0, 1]);
  // Sagt jemand anders den Termin des Ausgeschiedenen ab, erfahren es die Übrigen, und nur einmal.
  for (let i = 0; i < 2; i++)
    expect(await status(handy.sende('POST', `/api/termine/${termin}/absage`))).toBe(204);
  expect([await beiTarek(), await ida()]).toEqual([0, 2]);
});

it('behält den Schlüssel, wenn sich auf einem angemeldeten Gerät jemand neu anmeldet', async () => {
  const { schluessel, handy, laptop, tarek, adresse, sende, codeAn } = await gruppe();
  const email = 'tarek@example.org';
  const { versuch } = await json<{ versuch: string }>(sende('POST', '/api/anmeldung', { email }));
  const code = await codeAn(email);
  const antwort = await laptop.sende('POST', '/api/sitzung', { versuch, code });
  expect(antwort.status).toBe(200);
  // Das Gerät bleibt in der Gruppe, nur seine alte Sitzung endet.
  expect((await geraete(handy)).map((g) => g.id)).toEqual([handy.id]);
  expect(await geraete(tarek)).toHaveLength(2);
  expect((await empfaenger(handy)).map((e) => e.id).sort()).toEqual([handy.id, tarek.id].sort());
  expect(await handy.schreibe('geht weiter', schluessel)).toBe(201);
  await mitZugang(neuerClient(adresse, cookieAus(antwort)), schluessel);
  expect(await empfaenger(handy)).toHaveLength(3);
});
