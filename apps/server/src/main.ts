import { liesEinstellungen, type Einstellungen } from './einstellungen.ts';
import { beschreibe } from './protokoll.ts';
import { starteServer } from './server.ts';

// Node schriebe sonst den ganzen Fehler samt Werten aus der Datenbank ins Protokoll.
process.on('uncaughtException', (fehler) => {
  console.error(`Der Server bricht ab: ${beschreibe(fehler)}`);
  process.exit(1);
});

let einstellungen: Einstellungen;
try {
  einstellungen = liesEinstellungen(process.env);
} catch (fehler) {
  // Diese Meldung nennt nur die Namen der Einstellungen.
  console.error((fehler as Error).message);
  process.exit(1);
}

const server = await starteServer(einstellungen);
console.log(`Server läuft auf Port ${server.port}`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void server.stoppe().then(() => process.exit(0)));
}
