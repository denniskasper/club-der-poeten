import type {} from 'vitest';
import type { TestProject } from 'vitest/node';
import { postgres } from './datenbank.ts';

declare module 'vitest' {
  export interface ProvidedContext {
    postgres: string;
  }
}

/** Startet PostgreSQL einmal, bevor mehrere Testdateien es gleichzeitig brauchen. */
export default async function vorbereiten(projekt: TestProject) {
  projekt.provide('postgres', await postgres());
}
