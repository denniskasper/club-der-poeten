import { liesEinstellungen } from './einstellungen.ts';
import { starteServer } from './server.ts';

const server = await starteServer(liesEinstellungen(process.env));
console.log(`Server läuft auf Port ${server.port}`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void server.stoppe().then(() => process.exit(0)));
}
