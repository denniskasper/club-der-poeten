import { isIP, isIPv4 } from 'node:net';
import type { Request } from 'express';
import type { Uhr } from '../uhr.ts';

/** So viele Codes schickt der Server je Stunde an eine Adresse, wenn ein Absender sie anfordert. */
const HOECHSTENS_JE_ADRESSE_UND_ABSENDER = 5;
/** So oft fragt ein Absender je Stunde überhaupt, egal für wen. Reicht für alle in einem WLAN. */
const HOECHSTENS_JE_ABSENDER = 20;
export const STUNDE_MS = 3_600_000;

/**
 * Der Anschluss, von dem eine Anfrage kommt. `req.ip` beachtet nur, was der eingestellte Proxy sagt.
 * Bei IPv6 zählen die ersten 48 Bit: Mehr Adressen bekommt ein einzelner Anschluss üblicherweise nicht.
 * Bekommt er weniger, zählen auch Nachbarn mit. IPv4 und IPv6 desselben Anschlusses sind von hier aus
 * nicht als zusammengehörig zu erkennen und zählen getrennt.
 */
export function absenderVon(req: Request): string {
  const ip = [req.ip, req.socket.remoteAddress]
    .map((a) => a?.replace(/%.*/, '') ?? '')
    .find((a) => isIP(a));
  if (!ip) return 'unbekannt';
  // IPv4 kommt je nach Anschluss des Servers auch als IPv6 an. Beides ist derselbe Absender.
  const { hostname } = new URL(`http://[${isIPv4(ip) ? `::ffff:${ip}` : ip}]`);
  const [vorn = [], hinten = []] = hostname
    .slice(1, -1)
    .split('::')
    .map((teil) => teil.split(':').filter(Boolean));
  const nullen = Array<string>(8 - vorn.length - hinten.length).fill('0');
  const gruppen = [...vorn, ...nullen, ...hinten];
  const istIPv4 = gruppen.slice(0, 6).join(':') === '0:0:0:0:0:ffff';
  return (istIPv4 ? gruppen.slice(6) : gruppen.slice(0, 3)).join(':');
}

/**
 * Zählt, wer wie viele Codes anfordert. Absender stehen nur hier im Arbeitsspeicher und höchstens eine
 * Stunde lang. In der Datenbank kämen sie auch in die Sicherungen.
 */
export function neueAbsendergrenze(uhr: Uhr) {
  const absender = new Map<string, Map<string, { email: string; am: number }>>();

  /** Zählt eine Anfrage nicht mehr mit, etwa weil ihr Code eingelöst ist. */
  const vergiss = (von: string, versuch: string) => {
    const anfragen = absender.get(von);
    anfragen?.delete(versuch);
    if (!anfragen?.size) absender.delete(von);
  };

  return {
    vergiss,
    /** Zählt die Anfrage mit und sagt, ob es für sie noch einen Code gibt. */
    zaehle(von: string, versuch: string, email: string): 'frei' | 'adresse voll' | 'absender voll' {
      const am = uhr.jetzt().getTime();
      const anfragen = absender.get(von) ?? new Map<string, { email: string; am: number }>();
      const letzte = [...anfragen.values()].filter((a) => a.am > am - STUNDE_MS);
      if (letzte.length >= HOECHSTENS_JE_ABSENDER) return 'absender voll';
      absender.set(von, anfragen.set(versuch, { email, am }));
      setTimeout(vergiss, STUNDE_MS, von, versuch).unref();
      const fuerAdresse = letzte.filter((a) => a.email === email).length;
      return fuerAdresse < HOECHSTENS_JE_ADRESSE_UND_ABSENDER ? 'frei' : 'adresse voll';
    },
  };
}

export type Absendergrenze = ReturnType<typeof neueAbsendergrenze>;
