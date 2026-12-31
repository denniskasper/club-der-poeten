import { z } from 'zod';

/** IV und Prüfsumme brauchen 28 Bytes, dazu mindestens ein Zeichen Inhalt. */
const MINDESTENS = 39;

/**
 * Für jeden Inhalt, den der Server nicht lesen darf. Er prüft nur die Form und lehnt alles ab, was
 * daneben steht.
 */
export const Verschluesselt = (hoechstens: number) =>
  z.strictObject({
    version: z.int().min(1).max(999_999),
    daten: z
      .string()
      .min(MINDESTENS)
      .max(hoechstens)
      .regex(/^[\w-]+$/),
  });
