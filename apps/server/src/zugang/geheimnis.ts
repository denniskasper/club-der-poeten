import { createHash, randomBytes } from 'node:crypto';

/** Für Einladungslinks und Sitzungen. Nicht zu erraten, deshalb genügt ein einfacher Hash. */
export const neuesGeheimnis = () => randomBytes(32).toString('base64url');

export const hash = (text: string) => createHash('sha256').update(text).digest('hex');
