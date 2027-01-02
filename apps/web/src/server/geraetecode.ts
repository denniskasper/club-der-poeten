import type { Geraeteanmeldung, Geraetecode, Geraetecodestand } from '@cdp/regeln/schnittstelle';
import { alsZugangscode, ausZugangscode } from '@cdp/regeln/verschluesselung';
import { useQuery } from '@tanstack/react-query';
import { schluesselspeicher } from '@/geraet/schluesselspeicher';
import { Ablehnung, frage, sende } from './anfrage';
import { mitSchluessel } from './schluessel';
import { beginne } from './zugang';

/** Ein Code, der ein eigenes Gerät anmeldet. Vom Schlüssel darin erfährt der Server nur die Version. */
export const erstelleGeraetecode = () =>
  mitSchluessel(async (schluessel) => {
    const { version } = schluessel;
    const { id, geheimnis } = await sende<Geraetecode>('POST', '/geraetecode', { version });
    return { id, inhalt: alsZugangscode(schluessel, geheimnis) };
  });

/** Ab jetzt meldet der Code niemanden mehr an. Ohne Netz läuft er nach 60 Sekunden von selbst ab. */
export const schliesseGeraetecode = (id: string) =>
  void sende('DELETE', `/geraetecode/${id}`, undefined, { keepalive: true }).catch(() => {});

/** Ob der Code noch gilt und welches Gerät sich damit angemeldet hat. */
export const useCodestand = (id?: string) =>
  useQuery({
    queryKey: ['geraete', 'code', id],
    queryFn: () => frage<Geraetecodestand>(`/geraetecode/${id}`),
    enabled: !!id,
  });

/** Warum die Anmeldung per QR-Code nicht geklappt hat. `nurSchluessel`: Er war für ein anderes Mitglied. */
export type Scheitern = 'fremd' | 'nurSchluessel' | 'ungueltig' | 'zuOft' | 'speicher' | 'server';

/** Meldet dieses Gerät an und schaltet es gleich frei. */
export async function meldeMitQrCodeAn(inhalt: string): Promise<Scheitern | undefined> {
  const code = ausZugangscode(inhalt);
  if (!code) return 'fremd';
  if (!code.anmeldung) return 'nurSchluessel';
  try {
    // Was hier scheitert, soll den Code nicht verbrauchen.
    await schluesselspeicher.paar();
    const { ich, stand } = await sende<Geraeteanmeldung>('POST', '/sitzung/geraetecode', {
      geheimnis: code.anmeldung,
    });
    // Vor dem Öffnen der App, damit sie gleich alles lesen kann. Ging nur das Speichern schief, ist
    // das Gerät trotzdem angemeldet, und die App erklärt, wie es den Schlüssel bekommt.
    if (stand.kennung === code.schluessel.kennung)
      await schluesselspeicher.bewahre(code.schluessel).catch(() => {});
    beginne(ich);
  } catch (fehler) {
    // Der Speicher des Geräts wirft eine `DOMException`, eine gescheiterte Anfrage nicht.
    if (fehler instanceof DOMException) return 'speicher';
    if (!(fehler instanceof Ablehnung)) return 'server';
    return fehler.status === 410 ? 'ungueltig' : fehler.status === 429 ? 'zuOft' : 'server';
  }
}
