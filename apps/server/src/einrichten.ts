// `node src/einrichten.ts --name <NAME> --email <E-MAIL>`: legt das erste Mitglied an.
import { parseArgs } from 'node:util';
import { EINSTELLUNGEN } from './einstellungen.ts';
import { richteEin } from './zugang/einrichten.ts';
import { Email, Name } from './zugang/mitglied.ts';

const beende = (text: string): never => {
  console.error(text);
  process.exit(1);
};

const { values } = parseArgs({
  options: { name: { type: 'string' }, email: { type: 'string' } },
});
const name = Name.safeParse(values.name).data ?? beende('--name fehlt oder ist ungültig.');
const email = Email.safeParse(values.email).data ?? beende('--email fehlt oder ist ungültig.');
const url =
  EINSTELLUNGEN.shape.DATABASE_URL.safeParse(process.env.DATABASE_URL).data ??
  beende('DATABASE_URL fehlt oder ist ungültig. Siehe .env.example.');

try {
  await richteEin(url, { name, email });
  console.log('Das erste Mitglied ist angelegt und kann sich jetzt in der App anmelden.');
} catch (fehler) {
  // Die Meldung von Drizzle enthält Name und Adresse, die Ursache darunter nicht.
  const { cause, message } = fehler as Error;
  beende(cause instanceof Error ? cause.message : message);
}
