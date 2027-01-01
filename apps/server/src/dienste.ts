import type { Aenderungen } from './aenderungen.ts';
import type { Dateien } from './dateien.ts';
import type { Datenbank } from './db/datenbank.ts';
import type { Post } from './post.ts';
import type { Push } from './push/push.ts';
import type { Uhr } from './uhr.ts';

/** Was jeder Bereich des Servers benutzen kann. */
export interface Dienste {
  db: Datenbank;
  uhr: Uhr;
  aenderungen: Aenderungen;
  post: Post;
  push: Push;
  dateien: Dateien;
}
