// Nennt die Version des Commits, der gerade ausgecheckt ist:
//
//   node packages/betrieb/version.ts
//
// Ausgangspunkt ist `version` in der package.json im Hauptordner. Der Commit, der sie zuletzt geändert
// hat, hat genau diese Version. Jeder weitere auf main erhöht sie nach seinem Titel (Conventional
// Commits). Nur `1.0.0` kommt nie von selbst, sondern von Hand in die package.json.
import { execFileSync } from 'node:child_process';

function git(...argumente: string[]) {
  return execFileSync('git', argumente, {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
}

function eingetragen(commit: string): string | undefined {
  try {
    return JSON.parse(git('show', `${commit}:package.json`)).version;
  } catch {
    // Vor dem ersten Commit und vor der ersten package.json.
    return undefined;
  }
}

function erhoehe([major, minor, patch]: number[], nachricht: string) {
  const titel = nachricht.trimStart().split('\n', 1)[0]!;
  const bricht = /^\w+(\([^)]*\))?!:/.test(titel) || /^BREAKING[ -]CHANGE:/m.test(nachricht);
  if (bricht && major! > 0) return [major! + 1, 0, 0];
  if (bricht || /^feat(\([^)]*\))?:/i.test(titel)) return [major!, minor! + 1, 0];
  return [major!, minor!, patch! + 1];
}

if (git('rev-parse', '--is-shallow-repository').trim() === 'true')
  throw new Error(
    'Hier fehlt ein Teil der Geschichte. `actions/checkout` braucht `fetch-depth: 0`.',
  );

// Ein Merge zählt einmal, nicht mit jedem Commit, der darin steckt.
const beginn = git('log', '--first-parent', '--format=%H', '--', 'package.json')
  .split('\n')
  .find((commit) => commit && eingetragen(commit) !== eingetragen(`${commit}^`));
const start = beginn && eingetragen(beginn);
if (!start || !/^\d+\.\d+\.\d+$/.test(start))
  throw new Error('In der package.json fehlt eine `version` wie 0.1.0.');

const version = git('log', '--first-parent', '--reverse', '--format=%B%x00', `${beginn}..HEAD`)
  .split('\0')
  .filter((nachricht) => nachricht.trim())
  .reduce(erhoehe, start.split('.').map(Number));
console.log(version.join('.'));
