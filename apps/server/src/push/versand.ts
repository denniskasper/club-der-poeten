import { createHash } from 'node:crypto';
import type { Pushempfaenger, Pushnachricht } from '@cdp/regeln/schnittstelle';
import { generateRequestDetails } from 'web-push';

/** Bringt Push-Nachrichten zu einem Gerät. Tests und native Apps bekommen hier ihre eigene Lösung. */
export interface Pushversand {
  /**
   * `ungueltig` heißt: Dieses Gerät gibt es beim Pushdienst nicht mehr. Wirft, wenn es nur diesmal
   * nicht geklappt hat.
   */
  sende(an: Pushempfaenger, nachricht: Pushnachricht): Promise<'angenommen' | 'ungueltig'>;
}

/** War ein Gerät so lange aus, kommt nichts mehr an. In Sekunden. */
const HOECHSTENS_ALT = 7 * 86_400;

/**
 * Die Pushdienste von Chrome, Safari, Firefox und Edge. An andere Adressen schickt der Server nichts,
 * sonst könnte ein Mitglied ihn beliebige Adressen aufrufen lassen, auch in seinem eigenen Netz.
 */
const DIENSTE =
  /^(fcm\.googleapis\.com|([\w-]+\.)*push\.apple\.com|([\w-]+\.)*push\.services\.mozilla\.com|([\w-]+\.)*notify\.windows\.com)$/;

export function istPushdienst(adresse: string) {
  const url = URL.parse(adresse);
  return !!url && url.protocol === 'https:' && !url.port && DIENSTE.test(url.hostname);
}

/** Nur die Adresse aus „Name <adresse>“. */
const adresseAus = (absender: string) => absender.match(/<([^<>]+)>/)?.[1] ?? absender.trim();

/** Der echte Versand mit Web Push. Lesen kann die Nachricht nur das Gerät, nicht der Pushdienst. */
export const webPush = (ausweis: {
  oeffentlich: string;
  geheim: string;
  /** An wen sich ein Pushdienst bei Problemen wendet, wie in `MAIL_VON`. Apple verlangt es. */
  kontakt: string;
}): Pushversand => ({
  async sende({ endpunkt, p256dh, auth }, nachricht) {
    const { headers, body } = generateRequestDetails(
      { endpoint: endpunkt, keys: { p256dh, auth } },
      JSON.stringify(nachricht),
      {
        vapidDetails: {
          subject: `mailto:${adresseAus(ausweis.kontakt)}`,
          publicKey: ausweis.oeffentlich,
          privateKey: ausweis.geheim,
        },
        TTL: HOECHSTENS_ALT,
        // Sonst hält Android sie zurück, solange das Handy ruht.
        urgency: 'high',
        // Ist das Gerät aus, wartet je Gruppe nur die neueste. Der Dienst soll die Gruppe nicht kennen.
        topic: createHash('sha256')
          .update(auth + nachricht.gruppe)
          .digest('base64url')
          .slice(0, 32),
      },
    );
    const antwort = await fetch(endpunkt, {
      method: 'POST',
      headers: headers as Record<string, string>,
      body: body as Uint8Array<ArrayBuffer>,
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
    await antwort.body?.cancel();
    if (antwort.ok) return 'angenommen';
    if (antwort.status === 404 || antwort.status === 410) return 'ungueltig';
    throw Object.assign(new Error('Abgelehnt'), { code: antwort.status });
  },
});

/** Für Entwicklung und Tests: Die Nachrichten bleiben im Server liegen. */
export function liegenderVersand() {
  const liegen: { endpunkt: string; nachricht: Pushnachricht }[] = [];
  const ungueltige = new Set<string>();
  return {
    async sende({ endpunkt }: Pushempfaenger, nachricht: Pushnachricht) {
      liegen.push({ endpunkt, nachricht });
      return ungueltige.has(endpunkt) ? 'ungueltig' : 'angenommen';
    },
    liegenAn: (endpunkt: string) =>
      liegen.filter((l) => l.endpunkt === endpunkt).map((l) => l.nachricht),
    /** Ab jetzt kennt der Pushdienst dieses Gerät nicht mehr. */
    vergiss: (endpunkt: string) => void ungueltige.add(endpunkt),
  } satisfies Pushversand & Record<string, unknown>;
}
