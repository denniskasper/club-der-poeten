import { createTransport } from 'nodemailer';
import type { Einstellungen } from './einstellungen.ts';

export interface Brief {
  an: string;
  betreff: string;
  text: string;
}

/**
 * Verschickt E-Mails, und zwar nur im Betrieb. In der Entwicklung stehen sie in der Ausgabe des
 * Servers, in Tests bleiben sie liegen.
 */
export function neuePost({ NODE_ENV, TESTPOST, MAIL_URL, MAIL_VON }: Einstellungen) {
  const liegen: Brief[] = [];
  const smtp = NODE_ENV === 'production' ? createTransport(MAIL_URL) : undefined;
  return {
    /** Kehrt sofort zurück. Am Warten ließe sich sonst erkennen, ob jemand eine E-Mail bekommt. */
    sende(brief: Brief) {
      if (smtp) {
        const { an: to, betreff: subject, text } = brief;
        smtp.sendMail({ from: MAIL_VON, to, subject, text }).catch((fehler) => {
          // Nur die Art des Fehlers: Die Meldung kann Adresse und Zugangsdaten enthalten.
          console.error(`E-Mail nicht verschickt: ${fehler.code} ${fehler.responseCode ?? ''}`);
        });
      } else if (TESTPOST === 'an') liegen.push(brief);
      else console.log(`\nE-Mail an ${brief.an}: ${brief.betreff}\n\n${brief.text}\n`);
    },
    liegenAn: (an: string) => liegen.filter((b) => b.an === an),
  };
}

export type Post = ReturnType<typeof neuePost>;
