import { expect, it } from 'vitest';
import { testserver } from './hilfe.ts';

it('meldet einen belegten Port als Fehler beim Start', async () => {
  const { port } = await testserver();
  await expect(testserver({ PORT: String(port) })).rejects.toThrow(/EADDRINUSE/);
});
