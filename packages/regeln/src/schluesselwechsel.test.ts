import { expect, it } from 'vitest';
import {
  baueWechsel,
  neuerAusweis,
  neuesPaar,
  oeffneAeltere,
  oeffneUmschlag,
  oeffentlicherTeil,
  passtAusweis,
} from './schluesselwechsel.ts';
import { entschluessle, neuerSchluessel, verschluessle } from './verschluesselung.ts';
import {
  neuerWiederherstellungscode,
  oeffneMitCode,
  verschliesseMitCode,
} from './wiederherstellung.ts';

const zu = (versuch: Promise<unknown>) => versuch.then(() => 'offen').catch(() => 'zu');

/** Ein Gerät mit Zugang, wie der Server es kennt. */
async function geraet(id: string, schluessel = neuerSchluessel(1)) {
  const paar = await neuesPaar();
  const ausweis = await neuerAusweis(schluessel, id, await oeffentlicherTeil(paar));
  return { id, paar, ausweis };
}

it('gibt den neuen Schlüssel nur an die, für die er bestimmt ist', async () => {
  const alt = neuerSchluessel(1);
  const handy = await geraet('handy', alt);
  const laptop = await geraet('laptop', alt);
  const verloren = await geraet('verloren', alt);
  const wechsel = await baueWechsel(alt, [alt], [handy, laptop]);

  expect(wechsel.version).toBe(2);
  expect(Object.keys(wechsel.umschlaege)).toEqual(['handy', 'laptop']);
  const neu = await oeffneUmschlag(handy.paar, 'handy', wechsel, wechsel.umschlaege.handy!);
  expect(neu).toMatchObject({ version: 2, kennung: wechsel.kennung });
  expect(neu.geheimnis).not.toBe(alt.geheimnis);
  expect(await oeffneUmschlag(laptop.paar, 'laptop', wechsel, wechsel.umschlaege.laptop!)).toEqual(
    neu,
  );
  // Selbst wenn dem verlorenen Gerät alles in die Hände fiele, was beim Server liegt.
  for (const id of ['handy', 'laptop', 'verloren'])
    for (const umschlag of Object.values(wechsel.umschlaege))
      expect(await zu(oeffneUmschlag(verloren.paar, id, wechsel, umschlag!))).toBe('zu');
  const geheim = await verschluessle(neu, 'x', 'Neues');
  expect(await zu(entschluessle(alt, 'x', geheim))).toBe('zu');
  expect(
    await zu(entschluessle(alt, 'schluessel/1', { version: 2, daten: wechsel.vorheriger })),
  ).toBe('zu');
});

it('führt vom neuesten Schlüssel zu allen älteren zurück, aber nie nach vorn', async () => {
  const eins = neuerSchluessel(1);
  const handy = await geraet('handy', eins);
  const bekannt = [eins];
  const vorherige = [];
  for (const version of [2, 3]) {
    const wechsel = await baueWechsel(bekannt[0]!, bekannt, [handy]);
    expect(wechsel.version).toBe(version);
    bekannt.unshift(await oeffneUmschlag(handy.paar, 'handy', wechsel, wechsel.umschlaege.handy!));
    vorherige.unshift({ version, daten: wechsel.vorheriger });
  }
  const [drei, zwei] = bekannt;
  expect(await oeffneAeltere(drei!, vorherige)).toEqual([zwei, eins]);
  expect(await oeffneAeltere(eins, [])).toEqual([]);
  // Fehlt ein Glied, bleibt es nicht unbemerkt.
  expect(await zu(oeffneAeltere(drei!, vorherige.slice(1)))).toBe('zu');
});

it('gibt keinem Gerät einen Schlüssel, dessen Ausweis ohne Zugang entstanden ist', async () => {
  const alt = neuerSchluessel(1);
  const handy = await geraet('handy', alt);
  const nurAngemeldet = await geraet('fremd');
  // Auch der Server kann keinen Ausweis von einem Gerät auf ein anderes übertragen.
  const vertauscht = { ...handy, id: 'anderes' };
  const { umschlaege } = await baueWechsel(alt, [alt], [handy, nurAngemeldet, vertauscht]);
  expect(umschlaege).toEqual({ handy: expect.any(String), fremd: null, anderes: null });
});

it('erkennt, ob ein Ausweis noch zum Schlüsselpaar des Geräts gehört', async () => {
  const alt = neuerSchluessel(1);
  const { paar, ausweis } = await geraet('handy', alt);
  expect(await passtAusweis([alt], 'handy', paar, ausweis)).toBe(true);
  expect(await passtAusweis([alt], 'handy', await neuesPaar(), ausweis)).toBe(false);
  expect(await passtAusweis([alt], 'handy', paar, null)).toBe(false);
});

it('öffnet mit demselben Wiederherstellungscode auch den neuesten Schlüssel', async () => {
  const eins = neuerSchluessel(1);
  const code = neuerWiederherstellungscode();
  const { ausweis, ...paket } = await verschliesseMitCode(code, 'merle', eins);
  const handy = await geraet('handy', eins);
  const wechsel = await baueWechsel(eins, [eins], [handy, { id: paket.kennung, ausweis }]);
  const zwei = await oeffneUmschlag(handy.paar, 'handy', wechsel, wechsel.umschlaege.handy!);
  const { version, kennung, umschlaege } = wechsel;
  const umschlag = { version, kennung, daten: umschlaege[paket.kennung]! };
  expect(await oeffneMitCode(code, 'merle', { ...paket, umschlag })).toEqual(zwei);
  const anderer = neuerWiederherstellungscode();
  expect(await zu(oeffneMitCode(anderer, 'merle', { ...paket, umschlag }))).toBe('zu');
});
