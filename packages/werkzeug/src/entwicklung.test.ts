import { rm } from 'node:fs/promises';
import { expect, inject, it, onTestFinished } from 'vitest';
import { kennung, loescheDatenbank } from './datenbank.ts';
import { starteEntwicklung } from './entwicklung.ts';

async function kopie(ordner: string) {
  const zugang = inject('postgres');
  const laufend = await starteEntwicklung({ zugang, ordner });
  onTestFinished(async () => {
    await laufend.stoppe();
    await loescheDatenbank(zugang, `cdp_dev_${kennung(ordner)}`);
    await rm(ordner, { recursive: true, force: true });
  });
  return laufend;
}

it('startet zwei Arbeitskopien nebeneinander, jede mit eigenen Ports und eigener Datenbank', async () => {
  const id = crypto.randomUUID();
  const a = await kopie(`/tmp/a-${id}`);
  const b = await kopie(`/tmp/b-${id}`);

  expect(a.adresse).not.toBe(b.adresse);
  expect(new URL(a.datenbank).pathname).not.toBe(new URL(b.datenbank).pathname);
  for (const { adresse } of [a, b]) {
    expect(await (await fetch(adresse)).text()).toContain('<div id="root">');
    // Die App erreicht den Server unter ihrer eigenen Adresse.
    await expect
      .poll(async () => (await fetch(`${adresse}api/zustand`)).status, { timeout: 15_000 })
      .toBe(200);
  }
});
