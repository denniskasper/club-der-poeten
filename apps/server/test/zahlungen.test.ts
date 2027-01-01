import { randomUUID } from 'node:crypto';
import {
  alsZahlungsweg,
  stelleDerAusgabe,
  stelleDerZahlung,
  type GesendeteNachricht,
  type GesendeteZahlung,
  type Ich,
  type Zahlungsweg,
} from '@cdp/regeln/schnittstelle';
import { entschluessle, neuerSchluessel, verschluessle } from '@cdp/regeln/verschluesselung';
import { Client as Pg } from 'pg';
import { expect, it, onTestFinished } from 'vitest';
import { testserver, type Client } from './hilfe.ts';

const json = async <T>(antwort: Promise<Response>) => (await (await antwort).json()) as T;
const zahlungen = (client: Client) => json<GesendeteZahlung[]>(client.hole('/api/zahlungen'));
const trageEin = (client: Client, zahlung: object) =>
  client.sende('POST', '/api/zahlungen', zahlung);
const tu = (client: Client, id: string, aktion: string, betrag?: unknown) =>
  client.sende('POST', `/api/zahlungen/${id}/aktion`, { aktion, betrag });

/** Tarek und Ida schulden Merle je 10 €. Zahler ist hier Tarek, Empfängerin Merle. */
async function gruppe() {
  const server = await testserver();
  const merle = await server.mitglied('Merle');
  const tarek = await server.mitglied('Tarek');
  const ida = await server.mitglied('Ida');
  const schluessel = neuerSchluessel(1);
  const { version, kennung } = schluessel;
  await merle.sende('POST', '/api/schluessel', { version, kennung });
  const idVon = async (client: Client) => (await json<Ich>(client.hole('/api/ich'))).id;
  const ids = { merle: await idVon(merle), tarek: await idVon(tarek), ida: await idVon(ida) };
  const ausgabe = async (betrag: number, bezahltVon: string, ...fuer: string[]) => {
    const id = randomUUID();
    const inhalt = await verschluessle(schluessel, stelleDerAusgabe(id, ids.merle), {
      titel: 'Hotel',
    });
    const neu = { id, inhalt, betrag, bezahltVon, fuer };
    expect((await merle.sende('POST', '/api/ausgaben', neu)).status).toBe(201);
    return id;
  };
  await ausgabe(3000, ids.merle, ids.merle, ids.tarek, ids.ida);
  const neu = (teil: object = {}) => ({
    id: randomUUID(),
    von: ids.tarek,
    an: ids.merle,
    betrag: 1000,
    art: 'bar',
    ...teil,
  });
  return { ...server, merle, tarek, ida, schluessel, ids, neu, ausgabe };
}

it('wartet beim Zahler auf die Bestätigung, beim Empfänger gilt sie sofort', async () => {
  const { merle, tarek, ida, ids, neu, sende } = await gruppe();
  await sende('PUT', '/api/test/uhr', { zeit: '2031-05-04T10:00:00Z' });
  const zeit = expect.stringMatching(/^2031-05-04T10:00:/);
  const naechste = await merle.hoereZu();
  const vonTarek = neu({ betrag: 400 });
  const antwort = await trageEin(tarek, vonTarek);
  expect(antwort.status).toBe(201);
  expect(await antwort.json()).toEqual({ id: vonTarek.id });
  expect(await naechste()).toEqual({ art: 'aenderung', bereich: 'geld' });
  const offen = { ...vonTarek, status: 'offen', eingetragenVon: ids.tarek, zeit, ablehnungen: 0 };
  // Alles liegt offen, auch für Unbeteiligte.
  expect(await zahlungen(ida)).toEqual([offen]);

  const beiMerle = neu({ von: ids.ida, art: 'paypal' });
  expect((await trageEin(merle, beiMerle)).status).toBe(201);
  expect(await naechste()).toEqual({ art: 'aenderung', bereich: 'geld' });
  const gilt = { ...beiMerle, eingetragenVon: ids.merle, zeit, ablehnungen: 0 };
  expect(await zahlungen(tarek)).toEqual([offen, gilt]);
});

const AKTIONEN = [
  'bestaetigen',
  'nochNichtDa',
  'nichtsBekommen',
  'teilbetrag',
  'zustimmen',
  'nochEinmalFragen',
  'zurueckziehen',
  'rueckgaengig',
  // Steht nicht in der Tabelle: erst nach dem zweiten Widerspruch.
  'inDenChat',
] as const;
type Stand = 'offen' | 'ungeklaert' | 'teilbetrag' | 'bestaetigt';
type Wer = 'zahler' | 'empfaenger' | 'dritte';

/** Die Tabelle „Zahlungen“ aus der Spec. Alles andere ist verboten. */
const TABELLE: [Stand, Wer, (typeof AKTIONEN)[number], Stand | 'geloescht'][] = [
  ['offen', 'empfaenger', 'bestaetigen', 'bestaetigt'],
  ['offen', 'empfaenger', 'nochNichtDa', 'offen'],
  ['offen', 'empfaenger', 'nichtsBekommen', 'ungeklaert'],
  ['offen', 'empfaenger', 'teilbetrag', 'teilbetrag'],
  ['teilbetrag', 'zahler', 'zustimmen', 'bestaetigt'],
  ['ungeklaert', 'zahler', 'nochEinmalFragen', 'offen'],
  ['teilbetrag', 'zahler', 'nochEinmalFragen', 'offen'],
  ['ungeklaert', 'empfaenger', 'bestaetigen', 'bestaetigt'],
  ['teilbetrag', 'empfaenger', 'bestaetigen', 'bestaetigt'],
  ['offen', 'zahler', 'zurueckziehen', 'geloescht'],
  ['ungeklaert', 'zahler', 'zurueckziehen', 'geloescht'],
  ['teilbetrag', 'zahler', 'zurueckziehen', 'geloescht'],
  ['bestaetigt', 'empfaenger', 'rueckgaengig', 'geloescht'],
];

const betragZu = (aktion: string) =>
  aktion === 'teilbetrag' || aktion === 'zustimmen' ? 300 : undefined;

it.each(['offen', 'ungeklaert', 'teilbetrag', 'bestaetigt'] as const)(
  'erlaubt im Stand „%s“ genau, was in der Tabelle steht',
  async (stand) => {
    const { merle, tarek, ida, neu } = await gruppe();
    const leute = { zahler: tarek, empfaenger: merle, dritte: ida };
    const bringe = async () => {
      const zahlung = neu();
      expect((await trageEin(tarek, zahlung)).status).toBe(201);
      const schritt = { ungeklaert: 'nichtsBekommen', teilbetrag: 'teilbetrag' } as const;
      if (stand === 'bestaetigt') await tu(merle, zahlung.id, 'bestaetigen');
      else if (stand !== 'offen')
        await tu(merle, zahlung.id, schritt[stand], betragZu(schritt[stand]));
      return zahlung.id;
    };
    const sieh = async (id: string) => (await zahlungen(ida)).find((z) => z.id === id);
    const standVon = async (id: string) => {
      const z = await sieh(id);
      return z ? (z.status ?? 'bestaetigt') : 'geloescht';
    };

    let id = await bringe();
    const vorher = await sieh(id);
    for (const wer of ['zahler', 'empfaenger', 'dritte'] as const)
      for (const aktion of AKTIONEN) {
        if (TABELLE.some(([s, w, a]) => s === stand && w === wer && a === aktion)) continue;
        const { status } = await tu(leute[wer], id, aktion, betragZu(aktion));
        expect(wer === 'dritte' ? [403] : [403, 409], `${wer} ${aktion}`).toContain(status);
      }
    expect(await sieh(id)).toEqual(vorher);

    const erlaubte = TABELLE.filter(([s]) => s === stand);
    for (const [, wer, aktion, danach] of erlaubte) {
      const antwort = await tu(leute[wer], id, aktion, betragZu(aktion));
      expect(antwort.status, `${wer} ${aktion}`).toBe(204);
      expect(await standVon(id), `${wer} ${aktion}`).toBe(danach);
      // Räumt auf, damit wieder eine Zahlung in dieselbe Richtung geht.
      if (danach === 'bestaetigt') await tu(merle, id, 'rueckgaengig');
      else if (danach !== 'geloescht') await tu(tarek, id, 'zurueckziehen');
      // Was weg ist, kommt durch nichts zurück.
      for (const a of ['bestaetigen', 'nochEinmalFragen'] as const)
        expect((await tu(a === 'bestaetigen' ? merle : tarek, id, a)).status).toBe(404);
      id = await bringe();
    }
  },
);

it('fragt nach „Noch nicht da“ in zwei Tagen wieder und lässt sich vorher bestätigen', async () => {
  const { merle, tarek, neu, sende } = await gruppe();
  await sende('PUT', '/api/test/uhr', { zeit: '2031-05-04T10:00:00Z' });
  const zahlung = neu();
  await trageEin(tarek, zahlung);
  await tu(merle, zahlung.id, 'nochNichtDa');
  expect(await zahlungen(tarek)).toMatchObject([
    { status: 'offen', ablehnungen: 0, wiederAb: expect.stringMatching(/^2031-05-06T10:00:/) },
  ]);
  // Ein zweites Mal zählt ab dann.
  await sende('PUT', '/api/test/uhr', { zeit: '2031-05-05T10:00:00Z' });
  await tu(merle, zahlung.id, 'nochNichtDa');
  expect(await zahlungen(tarek)).toMatchObject([
    { wiederAb: expect.stringMatching(/^2031-05-07T10:00:/) },
  ]);
  expect((await tu(merle, zahlung.id, 'bestaetigen')).status).toBe(204);
  const [danach] = await zahlungen(tarek);
  expect(danach).not.toHaveProperty('status');
  expect(danach).not.toHaveProperty('wiederAb');
});

it('nimmt nur einen Teilbetrag zwischen null und dem eingetragenen Betrag', async () => {
  const { merle, tarek, neu } = await gruppe();
  const zahlung = neu();
  await trageEin(tarek, zahlung);
  for (const falsch of [undefined, 0, -1, 10.5, '300', 1000, 1001])
    expect((await tu(merle, zahlung.id, 'teilbetrag', falsch)).status, `${falsch}`).toBe(400);
  expect((await tu(merle, zahlung.id, 'bestaetigen', 300)).status).toBe(400);
  expect(await zahlungen(merle)).toMatchObject([{ status: 'offen', ablehnungen: 0 }]);

  expect((await tu(merle, zahlung.id, 'teilbetrag', 999)).status).toBe(204);
  expect(await zahlungen(merle)).toMatchObject([
    { status: 'teilbetrag', angekommen: 999, ablehnungen: 1 },
  ]);
  await tu(tarek, zahlung.id, 'nochEinmalFragen');
  const [wieder] = await zahlungen(merle);
  expect(wieder).toMatchObject({ status: 'offen', betrag: 1000, ablehnungen: 1 });
  expect(wieder).not.toHaveProperty('angekommen');
  await tu(merle, zahlung.id, 'teilbetrag', 300);
  // Tarek sieht noch die alte Zahl. Ihr stimmt er zu, nicht einer, die er nicht kennt.
  expect((await tu(tarek, zahlung.id, 'zustimmen', 999)).status).toBe(409);
  expect((await tu(tarek, zahlung.id, 'zustimmen', 300)).status).toBe(204);
  const [geeinigt] = await zahlungen(merle);
  expect(geeinigt).toMatchObject({ betrag: 300, eingetragen: 1000, ablehnungen: 2 });
  expect(geeinigt).not.toHaveProperty('status');

  // Der Rest bleibt als Schuld, und mehr als ihn kann niemand begleichen.
  expect((await trageEin(merle, neu({ betrag: 701 }))).status).toBe(409);
  expect((await trageEin(merle, neu({ betrag: 700 }))).status).toBe(201);
});

it('lässt in dieselbe Richtung keine zweite zu, solange eine unbestätigt ist', async () => {
  const { merle, tarek, ida, ids, neu, ausgabe } = await gruppe();
  const erste = neu({ betrag: 100 });
  await trageEin(tarek, erste);
  const gesperrt = async () => {
    for (const client of [tarek, merle])
      expect((await trageEin(client, neu({ betrag: 100 }))).status).toBe(409);
  };
  await gesperrt();
  await tu(merle, erste.id, 'nichtsBekommen');
  await gesperrt();
  await tu(tarek, erste.id, 'nochEinmalFragen');
  await tu(merle, erste.id, 'teilbetrag', 50);
  await gesperrt();
  // Andere Mitglieder und die andere Richtung stört das nicht.
  expect((await trageEin(ida, neu({ von: ids.ida }))).status).toBe(201);
  await ausgabe(5000, ids.tarek, ids.merle);
  const zurueck = neu({ von: ids.merle, an: ids.tarek });
  expect((await trageEin(merle, zurueck)).status).toBe(201);

  await tu(tarek, erste.id, 'zurueckziehen');
  await tu(tarek, zurueck.id, 'bestaetigen');
  expect(await zahlungen(ida)).toHaveLength(2);
});

it('begleicht nur, was wirklich geschuldet ist', async () => {
  const { merle, tarek, ids, neu, ausgabe } = await gruppe();
  expect((await trageEin(tarek, neu({ betrag: 1001 }))).status).toBe(409);
  // Merle schuldet Tarek nichts.
  const verkehrt = neu({ von: ids.merle, an: ids.tarek });
  expect((await trageEin(merle, verkehrt)).status).toBe(409);
  // Verrechnet wird zwischen beiden: Es bleiben 4 €.
  await ausgabe(600, ids.tarek, ids.merle);
  expect((await trageEin(tarek, neu())).status).toBe(409);
  expect((await trageEin(tarek, neu({ betrag: 400 }))).status).toBe(201);
  expect(await zahlungen(merle)).toHaveLength(1);
});

it('lehnt ab, was keine gültige Zahlung ist, und niemand trägt für andere ein', async () => {
  const { merle, tarek, ida, ids, neu, schluessel } = await gruppe();
  const id = randomUUID();
  const weg = alsZahlungsweg('Überweisung');
  const inhalt = await verschluessle(schluessel, stelleDerZahlung(id, ids.tarek), weg);
  for (const falsch of [
    { id: 'keine-id' },
    { betrag: 0 },
    { betrag: -5 },
    { betrag: 1.5 },
    { betrag: '1000' },
    { art: 'ueberweisung' },
    { art: undefined },
    { an: ids.tarek },
    { status: 'offen' },
    { eingetragenVon: ids.merle },
    { artText: 'Überweisung' },
    { art: 'anders', artText: 'Überweisung' },
    { art: 'anders', inhalt: 'Überweisung' },
    // Nur bei „Anders“ gibt es etwas dazuzuschreiben.
    { art: 'bar', inhalt },
  ])
    expect((await trageEin(tarek, neu(falsch))).status, JSON.stringify(falsch)).toBe(400);
  for (const unbekannt of [
    { an: randomUUID() },
    { art: 'anders', inhalt: { ...inhalt, version: 2 } },
  ])
    expect((await trageEin(tarek, neu(unbekannt))).status).toBe(409);
  expect((await trageEin(ida, neu())).status).toBe(403);
  expect(await zahlungen(merle)).toEqual([]);

  const zahlung = neu();
  await trageEin(tarek, zahlung);
  for (const aktion of ['loeschen', '', undefined])
    expect((await tu(merle, zahlung.id, aktion as string)).status).toBe(400);
  expect((await tu(merle, randomUUID(), 'bestaetigen')).status).toBe(404);
  expect((await tu(merle, 'keine-id', 'bestaetigen')).status).toBe(400);
});

it('trägt eine doppelt gesendete Zahlung nur einmal ein, auch nach dem Zurückziehen', async () => {
  const { merle, tarek, ids, neu, ausgabe } = await gruppe();
  const zahlung = neu();
  const beide = await Promise.all([trageEin(tarek, zahlung), trageEin(tarek, zahlung)]);
  expect(beide.map((a) => a.status)).toEqual([201, 201]);
  expect((await trageEin(merle, zahlung)).status).toBe(409);
  expect(await zahlungen(merle)).toHaveLength(1);
  // Auch zwischen anderen gilt dieselbe Kennung nicht noch einmal.
  await ausgabe(1000, ids.ida, ids.merle);
  const fremd = { ...zahlung, von: ids.merle, an: ids.ida };
  expect((await trageEin(merle, fremd)).status).toBe(409);

  await tu(tarek, zahlung.id, 'zurueckziehen');
  expect((await tu(tarek, zahlung.id, 'zurueckziehen')).status).toBe(204);
  expect((await trageEin(tarek, zahlung)).status).toBe(201);
  expect(await zahlungen(merle)).toEqual([]);
});

it('lässt von gleichzeitigen Aktionen nur eine gelten', async () => {
  const { merle, tarek, neu } = await gruppe();
  for (let runde = 0; runde < 8; runde++) {
    // Beide tragen dieselbe Übergabe ein. Zählen darf sie nur einmal.
    const eingetragen = await Promise.all([
      trageEin(tarek, neu()),
      trageEin(merle, neu()),
      trageEin(merle, neu()),
    ]);
    expect(eingetragen.map((a) => a.status).sort()).toEqual([201, 409, 409]);
    const [erste] = await zahlungen(merle);
    if (erste!.status) await tu(tarek, erste!.id, 'zurueckziehen');
    else await tu(merle, erste!.id, 'rueckgaengig');

    const zahlung = neu();
    const { id } = zahlung;
    expect((await trageEin(tarek, zahlung)).status).toBe(201);
    await tu(merle, id, 'teilbetrag', 300);
    const ergebnis = await Promise.all([
      tu(tarek, id, 'zustimmen', 300),
      tu(merle, id, 'bestaetigen'),
      tu(tarek, id, 'zurueckziehen'),
    ]);
    const stati = ergebnis.map((a) => a.status);
    expect(stati.filter((s) => s === 204)).toHaveLength(1);
    const [danach] = await zahlungen(tarek);
    const gewinner = stati.indexOf(204);
    if (gewinner === 2) expect(danach).toBeUndefined();
    else {
      expect(danach).toMatchObject({ betrag: gewinner === 0 ? 300 : 1000 });
      expect(danach).not.toHaveProperty('status');
      await tu(merle, id, 'rueckgaengig');
    }
  }
});

it('kennt den Freitext bei „Anders“ nur verschlüsselt und entfernt ihn beim Löschen', async () => {
  const { merle, tarek, ids, schluessel, neu, datenbank } = await gruppe();
  const zahlung = neu({ art: 'anders' });
  const stelle = stelleDerZahlung(zahlung.id, ids.tarek);
  const inhalt = await verschluessle(schluessel, stelle, alsZahlungsweg('Überweisung'));
  // Auch die Länge verrät nichts.
  const kurz = await verschluessle(schluessel, stelle, alsZahlungsweg('Eis'));
  expect(kurz.daten).toHaveLength(inhalt.daten.length);
  expect((await trageEin(tarek, { ...zahlung, inhalt })).status).toBe(201);
  const [gesendet] = await zahlungen(merle);
  expect(await entschluessle<Zahlungsweg>(schluessel, stelle, gesendet!.inhalt!)).toMatchObject({
    text: 'Überweisung',
  });

  const pg = new Pg({ connectionString: datenbank.url });
  await pg.connect();
  onTestFinished(() => pg.end());
  const zeilen = async () =>
    JSON.stringify((await pg.query('SELECT t::text AS zeile FROM zahlungen t')).rows);
  expect(await zeilen()).toContain(inhalt.daten);
  await tu(tarek, zahlung.id, 'zurueckziehen');
  expect(await zeilen()).not.toContain(inhalt.daten);
});

it('zeigt und nimmt ohne Sitzung nichts', async () => {
  const { merle, tarek, neu, ...gast } = await gruppe();
  const zahlung = neu();
  await trageEin(tarek, zahlung);
  expect((await gast.hole('/api/zahlungen')).status).toBe(401);
  expect((await trageEin(gast, neu())).status).toBe(401);
  expect((await tu(gast, zahlung.id, 'bestaetigen')).status).toBe(401);
  expect(await zahlungen(merle)).toMatchObject([{ status: 'offen' }]);
});

it('stellt eine Zahlung erst nach dem zweiten Widerspruch und nur einmal in den Chat', async () => {
  const { merle, tarek, ida, ids, neu, sende } = await gruppe();
  await sende('PUT', '/api/test/uhr', { zeit: '2031-05-04T10:00:00Z' });
  const zahlung = neu();
  const { id } = zahlung;
  const stelle = async (client: Client) => (await tu(client, id, 'inDenChat')).status;
  const karten = async (client: Client) =>
    (await json<GesendeteNachricht[]>(client.hole('/api/nachrichten'))).filter((n) => n.zahlungId);
  await trageEin(tarek, zahlung);
  await tu(merle, id, 'nichtsBekommen');
  expect(await stelle(tarek)).toBe(409);
  await tu(tarek, id, 'nochEinmalFragen');
  await tu(merle, id, 'teilbetrag', 300);
  expect(await stelle(ida)).toBe(403);
  expect(await karten(ida)).toEqual([]);

  const naechste = await ida.hoereZu();
  expect(await Promise.all([stelle(tarek), stelle(merle), stelle(tarek)])).toEqual([204, 204, 204]);
  const gemeldet = [await naechste(), await naechste()];
  expect(gemeldet).toContainEqual({ art: 'aenderung', bereich: 'geld' });
  expect(gemeldet).toContainEqual({ art: 'aenderung', bereich: 'chat' });
  const alle = await karten(ida);
  expect(alle).toEqual([
    {
      id: expect.any(String),
      von: expect.toBeOneOf([ids.tarek, ids.merle]),
      zeit: expect.stringMatching(/^2031-05-04T10:00:/),
      zahlungId: id,
      reaktionen: [],
    },
  ]);
  expect(await zahlungen(ida)).toMatchObject([{ id, imChat: true, status: 'teilbetrag' }]);

  // Die Karte gehört zur Zahlung: Niemand löscht sie für alle oder reagiert darauf.
  const pfad = `/api/nachrichten/${alle[0]!.id}`;
  const bittsteller = alle[0]!.von === ids.tarek ? tarek : merle;
  expect((await bittsteller.sende('DELETE', pfad)).status).toBe(409);
  const inhalt = { version: 1, daten: 'x'.repeat(40) };
  expect((await ida.sende('PUT', `${pfad}/reaktion`, { inhalt })).status).toBe(409);

  // Auch geklärt bleibt sie stehen. Ist die Zahlung weg, sagt es der Chat.
  await tu(merle, id, 'bestaetigen');
  expect(await zahlungen(ida)).toMatchObject([{ id, imChat: true }]);
  expect(await karten(ida)).toEqual(alle);
  const danach = await ida.hoereZu();
  await tu(merle, id, 'rueckgaengig');
  expect(await danach()).toEqual({ art: 'aenderung', bereich: 'chat' });
  expect(await danach()).toEqual({ art: 'aenderung', bereich: 'geld' });
  expect(await karten(ida)).toEqual([{ ...alle[0], zahlungGeloescht: true }]);
  expect(await stelle(tarek)).toBe(404);
});
