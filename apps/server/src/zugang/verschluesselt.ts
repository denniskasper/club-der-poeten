import { z } from 'zod';

/** IV und Prüfsumme brauchen 28 Bytes, dazu mindestens ein Zeichen Inhalt. */
const MINDESTENS = 39;

const geheimtext = (hoechstens: number) =>
  z
    .string()
    .min(MINDESTENS)
    .max(hoechstens)
    .regex(/^[\w-]+$/);

/**
 * Für jeden Inhalt, den der Server nicht lesen darf. Er prüft nur die Form und lehnt alles ab, was
 * daneben steht.
 */
export const Verschluesselt = (hoechstens: number) =>
  z.strictObject({
    version: z.int().min(1).max(999_999),
    daten: geheimtext(hoechstens),
  });

/** Ein neuer Schlüssel, wie ihn `baueWechsel` erzeugt. `strictObject` lehnt den Schlüssel selbst ab. */
export const Wechsel = z.strictObject({
  version: z.int().min(2).max(999_999),
  kennung: z.uuid(),
  vorheriger: geheimtext(1000),
  umschlaege: z.record(z.uuid(), geheimtext(1000).nullable()),
});
