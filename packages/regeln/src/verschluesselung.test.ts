import { expect, it } from 'vitest';
import {
  alsZugangscode,
  ausZugangscode,
  entschluessle,
  entschluessleDatei,
  neuerSchluessel,
  verschluessle,
  verschluessleDatei,
} from './verschluesselung.ts';

it('macht Inhalte nur mit demselben Schlüssel wieder lesbar und nennt dessen Version', async () => {
  const schluessel = neuerSchluessel(3);
  const inhalt = { text: 'Bis später am See 🏖' };
  const v = await verschluessle(schluessel, 'chat/1', inhalt);
  expect(v.version).toBe(3);
  expect(Buffer.from(v.daten, 'base64url').toString()).not.toContain('See');
  expect(await entschluessle(schluessel, 'chat/1', v)).toEqual(inhalt);
  await expect(entschluessle(neuerSchluessel(3), 'chat/1', v)).rejects.toThrow();
});

it('verschlüsselt denselben Inhalt jedes Mal anders', async () => {
  const schluessel = neuerSchluessel(1);
  const a = await verschluessle(schluessel, 'chat/1', { text: 'Ja' });
  const b = await verschluessle(schluessel, 'chat/1', { text: 'Ja' });
  expect(a.daten).not.toBe(b.daten);
});

it('bemerkt, wenn ein Inhalt an eine andere Stelle verschoben oder verändert wurde', async () => {
  const schluessel = neuerSchluessel(1);
  const v = await verschluessle(schluessel, 'chat/1/merle', { text: 'Ich zahle' });
  await expect(entschluessle(schluessel, 'chat/1/tarek', v)).rejects.toThrow();
  const daten = (v.daten[0] === 'A' ? 'B' : 'A') + v.daten.slice(1);
  await expect(entschluessle(schluessel, 'chat/1/merle', { ...v, daten })).rejects.toThrow();
});

it('verschlüsselt Dateien Byte für Byte und bindet sie an ihre Kennung', async () => {
  const schluessel = neuerSchluessel(1);
  const bytes = Uint8Array.from({ length: 70_000 }, (_, i) => (i * 7) % 256);
  const geheim = await verschluessleDatei(schluessel, 'eins', bytes);
  expect(Buffer.from(geheim).includes(Buffer.from(bytes.slice(0, 16)))).toBe(false);
  expect(await entschluessleDatei(schluessel, 'eins', geheim)).toEqual(bytes);
  // Der Server kann weder Dateien vertauschen noch eine verändern.
  await expect(entschluessleDatei(schluessel, 'zwei', geheim)).rejects.toThrow();
  await expect(entschluessleDatei(neuerSchluessel(1), 'eins', geheim)).rejects.toThrow();
  geheim[500]! ^= 1;
  await expect(entschluessleDatei(schluessel, 'eins', geheim)).rejects.toThrow();
});

it('überträgt den Schlüssel im QR-Code und erkennt fremde Codes', () => {
  const schluessel = neuerSchluessel(2);
  const code = alsZugangscode(schluessel);
  expect(ausZugangscode(code)).toEqual({ schluessel });
  // Eine Kamera-App soll daraus keine Adresse machen, die sie öffnet.
  expect(code).not.toMatch(/^https?:/);
  for (const falsch of ['', 'https://example.org', code.slice(0, -1), `${code}A`, `x${code}`])
    expect(ausZugangscode(falsch), falsch).toBeUndefined();
});

it('trägt im QR-Code für ein eigenes Gerät auch das Geheimnis zum Anmelden', () => {
  const schluessel = neuerSchluessel(12);
  const anmeldung = 'A'.repeat(43);
  const code = alsZugangscode(schluessel, anmeldung);
  expect(ausZugangscode(code)).toEqual({ schluessel, anmeldung });
  expect(code).not.toMatch(/^https?:/);
  for (const falsch of [code.slice(0, -1), `${code}A`, `${code}.${anmeldung}`])
    expect(ausZugangscode(falsch), falsch).toBeUndefined();
});
