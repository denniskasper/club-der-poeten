import { isIP } from 'node:net';
import { z } from 'zod';

/** Eine IP-Adresse, ein Netz wie `<NETZ>/24` oder ein Name, den Express für private Netze kennt. */
function istProxy(angabe: string) {
  if (['loopback', 'linklocal', 'uniquelocal'].includes(angabe)) return true;
  const [ip = '', bits, ...rest] = angabe.split('/');
  const art = isIP(ip);
  if (!art || rest.length) return false;
  // Null Bit hieße: jedem glauben.
  return (
    bits === undefined ||
    (/^\d+$/.test(bits) && Number(bits) > 0 && Number(bits) <= (art === 4 ? 32 : 128))
  );
}

/** Alles, was sich am Server einstellen lässt. `.env.example` erklärt es. */
export const EINSTELLUNGEN = z.object({
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  HOST: z.string().min(1).default('127.0.0.1'),
  PORT: z.coerce.number().int().min(0).max(65535).default(3000),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  TESTUHR: z.enum(['an', 'aus']).default('aus'),
  TESTPOST: z.enum(['an', 'aus']).default('aus'),
  PROXY: z
    .string()
    .transform((liste) => (liste ? liste.split(',').map((angabe) => angabe.trim()) : []))
    .refine((liste) => liste.every(istProxy))
    .default([]),
  MAIL_URL: z.url({ protocol: /^smtps?$/ }).optional(),
  MAIL_VON: z.string().min(1).optional(),
  DATEIEN: z.string().min(1).optional(),
  FASSUNG: z.string().min(1).default('unbekannt'),
});

export type Einstellungen = z.infer<typeof EINSTELLUNGEN>;

export function liesEinstellungen(umgebung: Record<string, string | undefined>): Einstellungen {
  const { success, data, error } = EINSTELLUNGEN.superRefine((e, { addIssue }) => {
    if (e.NODE_ENV !== 'production') return;
    const falsch = (name: keyof typeof e) => addIssue({ code: 'custom', path: [name] });
    if (e.TESTUHR === 'an') falsch('TESTUHR');
    if (e.TESTPOST === 'an') falsch('TESTPOST');
    if (!e.MAIL_URL) falsch('MAIL_URL');
    if (!e.MAIL_VON) falsch('MAIL_VON');
    if (!e.DATEIEN) falsch('DATEIEN');
  }).safeParse(umgebung);
  if (success) return data;
  // Nur die Namen: Die Werte können Zugangsdaten enthalten.
  const namen = [...new Set(error.issues.map((i) => i.path.join('.')))].join(', ');
  throw new Error(`Einstellungen fehlen oder sind ungültig: ${namen}. Siehe .env.example.`);
}
