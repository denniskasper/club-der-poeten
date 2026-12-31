// Baut die Tickets einer Spezifikation parallel, jedes in einem eigenen Container.
//
// Ein Ticket startet, sobald alle Tickets, die es blockieren, geschlossen sind. Die Reihenfolge
// kommt aus den Abhängigkeiten in GitHub. Jedes Ticket wird umgesetzt, geprüft und als PR geöffnet.
// Ein Mensch merged; danach starten die Tickets, die darauf gewartet haben.
//
//   pnpm tickets --plan   zeigt nur, was starten würde
//   pnpm tickets          startet; Strg+C beendet, der nächste Start macht dort weiter
//   pnpm tickets 7 22     nur diese Tickets
//
// Der Container bekommt nur den Claude-Zugang. GitHub und Push bleiben auf dem Rechner.

import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { setTimeout as warten } from 'node:timers/promises';
import { promisify } from 'node:util';
import { claudeCode, createSandbox, type Sandbox } from '@ai-hero/sandcastle';
import { docker } from '@ai-hero/sandcastle/sandboxes/docker';

const SPEZIFIKATION = 5;
const LABEL = 'ready-for-agent';
const HOECHSTENS_GLEICHZEITIG = 8;
const MODELL = 'opus';
const PRUEFUNGEN =
  'pnpm typecheck && pnpm exec prettier --check apps .sandcastle/main.ts && pnpm test && pnpm run --if-present test:e2e';
const BASIS = 'origin/main';
const PAUSE_MS = 60_000;

interface Ticket {
  nummer: number;
  titel: string;
  text: string;
  offen: boolean;
  labels: string[];
  wartetAuf: number[];
}

interface Pr {
  number: number;
  headRefName: string;
  mergeable: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN';
}

const ausfuehren = promisify(execFile);
const befehl = async (programm: string, ...argumente: string[]) =>
  (await ausfuehren(programm, argumente, { maxBuffer: 200 * 1024 * 1024 })).stdout.trim();

const zweig = (nummer: number) => `sandcastle/issue-${nummer}`;
const melde = (text: string) => console.log(`${new Date().toLocaleTimeString('de-DE')}  ${text}`);

async function ladeTickets(): Promise<{ spezifikation: string; tickets: Ticket[] }> {
  const abfrage = `query($owner: String!, $name: String!, $nummer: Int!) {
    repository(owner: $owner, name: $name) { issue(number: $nummer) { body
      subIssues(first: 100) { nodes { number title body state
        labels(first: 20) { nodes { name } }
        blockedBy(first: 50) { nodes { number state } } } } } } }`;
  const antwort = JSON.parse(
    await befehl(
      'gh',
      'api',
      'graphql',
      '-f',
      `query=${abfrage}`,
      '-F',
      'owner={owner}',
      '-F',
      'name={repo}',
      '-F',
      `nummer=${SPEZIFIKATION}`,
    ),
  );
  const issue = antwort.data.repository.issue;
  return {
    spezifikation: issue.body,
    tickets: issue.subIssues.nodes.map((k: any) => ({
      nummer: k.number,
      titel: k.title,
      text: k.body,
      offen: k.state === 'OPEN',
      labels: k.labels.nodes.map((l: any) => l.name),
      wartetAuf: k.blockedBy.nodes.filter((b: any) => b.state === 'OPEN').map((b: any) => b.number),
    })),
  };
}

const ladePrs = async (): Promise<Pr[]> =>
  JSON.parse(
    await befehl(
      'gh',
      'pr',
      'list',
      '--state',
      'open',
      '--limit',
      '100',
      '--json',
      'number,headRefName,mergeable',
    ),
  );

// Mehrere Agenten dürfen nie in dieselbe Logdatei schreiben: ein Ordner je Ticket, eine Datei je Lauf.
function logPfad(nummer: number, rolle: string): string {
  const ordner = `.sandcastle/logs/ticket-${nummer}`;
  mkdirSync(ordner, { recursive: true });
  const zeit = new Date().toISOString().replace(/[:.]/g, '-');
  return `${ordner}/${zeit}-${process.pid}-${rolle}.log`;
}

async function agent(sandbox: Sandbox, ticket: Ticket, rolle: string, versuche: number) {
  const ergebnis = await sandbox.run({
    name: `${rolle}-${ticket.nummer}`,
    agent: claudeCode(MODELL),
    promptFile: `./.sandcastle/${rolle}.md`,
    promptArgs: { NUMMER: ticket.nummer, TITEL: ticket.titel, PRUEFUNGEN },
    maxIterations: versuche,
    idleTimeoutSeconds: 1800,
    logging: { type: 'file', path: logPfad(ticket.nummer, rolle), timestamps: true },
  });
  if (!ergebnis.completionSignal) {
    throw new Error(`"${rolle}" wurde nicht fertig, siehe ${ergebnis.logFilePath}`);
  }
}

async function imContainer(sandbox: Sandbox, was: string, stdin?: string): Promise<string> {
  const { exitCode, stdout, stderr } = await sandbox.exec(was, { stdin });
  if (exitCode !== 0) {
    throw new Error(`"${was}" ist fehlgeschlagen:\n${(stdout + stderr).slice(-3000)}`);
  }
  return stdout;
}

// Das Repo ist öffentlich: Nichts darf hinaus, was den Zugang aus .env enthält.
function pruefeGeheimnisse(text: string) {
  const werte = readFileSync('.sandcastle/.env', 'utf8')
    .split('\n')
    .filter((zeile) => !zeile.trimStart().startsWith('#'))
    .map((zeile) =>
      zeile
        .slice(zeile.indexOf('=') + 1)
        .trim()
        .replace(/^["']|["']$/g, ''),
    )
    .filter((wert) => wert.length >= 12);
  if (/sk-ant-[\w-]{12,}/.test(text) || werte.some((wert) => text.includes(wert))) {
    throw new Error('Ein Zugang steht in den Änderungen. Nichts wurde hochgeladen.');
  }
}

async function bearbeite(ticket: Ticket, spezifikation: string, pr?: Pr) {
  const branch = zweig(ticket.nummer);
  const sandbox = await createSandbox({
    branch,
    baseBranch: BASIS,
    sandbox: docker({ cpus: 4, memory: '6g', pidsLimit: 2048 }),
    hooks: {
      sandbox: {
        onSandboxReady: [
          { command: 'pnpm install --no-frozen-lockfile', timeoutMs: 300_000 },
          { command: 'pg_ctl -D ~/pgdata -o "-k /tmp" -l /tmp/postgres.log -w start' },
        ],
      },
    },
  });
  try {
    await imContainer(sandbox, 'cat > /tmp/ticket.md', `# ${ticket.titel}\n\n${ticket.text}`);
    await imContainer(sandbox, 'cat > /tmp/spec.md', spezifikation);

    if (pr) {
      await agent(sandbox, ticket, 'zusammenfuehren', 2);
    } else {
      await agent(sandbox, ticket, 'umsetzen', 5);
      await agent(sandbox, ticket, 'pruefen', 2);
    }

    if (await imContainer(sandbox, 'git status --porcelain')) {
      throw new Error('Es gibt Änderungen, die nicht committet sind.');
    }
    if ((await befehl('git', 'rev-list', '--count', `${BASIS}..${branch}`)) === '0') {
      throw new Error('Der Zweig enthält keine Commits.');
    }
    await imContainer(sandbox, PRUEFUNGEN);

    const text = pr ? '' : (await imContainer(sandbox, 'cat /tmp/pr.md')).trim();
    pruefeGeheimnisse(
      text + (await befehl('git', 'log', '-p', '-m', '--text', `${BASIS}..${branch}`)),
    );

    await befehl('git', 'push', 'origin', `${branch}:${branch}`);
    if (pr) return melde(`#${ticket.nummer}  Konflikt gelöst, PR #${pr.number} ist wieder aktuell`);

    const adresse = await befehl(
      'gh',
      'pr',
      'create',
      '--base',
      'main',
      '--head',
      branch,
      '--title',
      `feat: ${ticket.titel}`,
      '--body',
      `${text}\n\nCloses #${ticket.nummer}\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)`,
    );
    melde(`#${ticket.nummer}  fertig, bitte ansehen: ${adresse}`);
  } finally {
    const { preservedWorktreePath } = await sandbox.close();
    if (preservedWorktreePath)
      melde(`#${ticket.nummer}  Arbeitskopie behalten: ${preservedWorktreePath}`);
  }
}

const argumente = process.argv.slice(2);
const nurPlan = argumente.includes('--plan');
const auswahl = argumente.filter((a) => a !== '--plan').map(Number);
if (auswahl.some((n) => !Number.isInteger(n)))
  throw new Error('Aufruf: pnpm tickets [--plan] [Nummern]');
if (!nurPlan && !existsSync('.sandcastle/.env')) {
  throw new Error('.sandcastle/.env fehlt. Vorlage: .sandcastle/.env.example');
}

const laufend = new Map<number, Promise<void>>();
const gescheitert = new Set<number>();
let letzterStand = '';

while (true) {
  let stand: Awaited<ReturnType<typeof ladeTickets>>;
  let prs: Pr[];
  try {
    if (!nurPlan) await befehl('git', 'fetch', '--quiet', 'origin', 'main');
    // Erst die PRs, dann die Tickets: Ein Merge dazwischen lässt kein Ticket doppelt starten.
    prs = await ladePrs();
    stand = await ladeTickets();
  } catch (fehler) {
    if (nurPlan) throw fehler;
    melde(`GitHub ist nicht erreichbar, neuer Versuch gleich: ${(fehler as Error).message}`);
    await warten(PAUSE_MS);
    continue;
  }

  const prZu = (t: Ticket) => prs.find((pr) => pr.headRefName === zweig(t.nummer));
  const offen = stand.tickets.filter(
    (t) => t.offen && t.labels.includes(LABEL) && (!auswahl.length || auswahl.includes(t.nummer)),
  );
  const frei = offen.filter((t) => !laufend.has(t.nummer) && !gescheitert.has(t.nummer));
  const startbar = frei.filter((t) => {
    const pr = prZu(t);
    return pr ? pr.mergeable === 'CONFLICTING' : t.wartetAuf.length === 0;
  });

  if (nurPlan) {
    for (const t of offen) {
      const pr = prZu(t);
      const lage = startbar.includes(t)
        ? pr
          ? `Konflikt in PR #${pr.number} lösen`
          : 'startet sofort'
        : pr
          ? `PR #${pr.number} wartet auf dich`
          : `wartet auf ${t.wartetAuf.map((n) => `#${n}`).join(', ')}`;
      console.log(`#${t.nummer}  ${t.titel}: ${lage}`);
    }
    break;
  }

  for (const t of startbar.slice(0, Math.max(0, HOECHSTENS_GLEICHZEITIG - laufend.size))) {
    melde(`#${t.nummer}  startet: ${t.titel}`);
    laufend.set(
      t.nummer,
      bearbeite(t, stand.spezifikation, prZu(t))
        .catch((fehler: Error) => {
          gescheitert.add(t.nummer);
          melde(`#${t.nummer}  abgebrochen: ${fehler.message}`);
        })
        .finally(() => laufend.delete(t.nummer)),
    );
  }

  const wartendePrs = offen.filter((t) => !laufend.has(t.nummer) && prZu(t));
  const uebersicht =
    `läuft: ${[...laufend.keys()].map((n) => `#${n}`).join(' ') || 'nichts'}` +
    `, wartet auf deinen Merge: ${wartendePrs.map((t) => `PR #${prZu(t)!.number}`).join(' ') || 'nichts'}` +
    (gescheitert.size ? `, abgebrochen: ${[...gescheitert].map((n) => `#${n}`).join(' ')}` : '');
  if (uebersicht !== letzterStand) melde((letzterStand = uebersicht));

  if (!laufend.size && !wartendePrs.length && !startbar.length) {
    melde('Nichts mehr zu tun.');
    break;
  }
  await Promise.race([warten(PAUSE_MS), ...laufend.values()]);
}
