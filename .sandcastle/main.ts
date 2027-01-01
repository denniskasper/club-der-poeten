// Baut die Tickets einer Spezifikation parallel, jedes in einem eigenen Container.
//
// Ein Ticket startet, sobald alle Tickets, die es blockieren, geschlossen sind. Die Reihenfolge
// kommt aus den Abhängigkeiten in GitHub. Jedes Ticket wird umgesetzt, geprüft und als PR geöffnet.
// Schlägt danach die Prüfung auf GitHub fehl, bessert ein Agent nach. Ein Mensch merged; danach
// starten die Tickets, die darauf gewartet haben.
//
//   pnpm tickets --plan   zeigt nur, was starten würde
//   pnpm tickets          startet; Strg+C beendet, der nächste Start macht dort weiter
//   pnpm tickets 7 22     nur diese Tickets
//   pnpm tickets --klein  für einen kleinen Rechner, auf dem noch anderes läuft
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
const KLEIN = process.argv.includes('--klein');
// Mehr Container bremsen einander aus, und Tests laufen ab.
const HOECHSTENS_GLEICHZEITIG = KLEIN ? 1 : 4;
const KERNE = KLEIN ? 3 : 4;
const SPEICHER = KLEIN ? '4g' : '6g';
/** So oft bessert ein Agent nach, wenn die Prüfungen am Ende scheitern. */
const NACHBESSERN = 2;
const MODELL = 'opus';
/** Das Prüfen findet sonst zu wenig. Bei den anderen Rollen genügt die Voreinstellung. */
const GRUENDLICH = new Set(['pruefen']);
const PRUEFUNGEN =
  'pnpm typecheck && pnpm format:check && pnpm test' + (KLEIN ? '' : ' && pnpm test:e2e');
/** Alle Browsertests brauchen die meiste Kraft. Ein kleiner Rechner überlässt sie GitHub. */
const BROWSERTESTS = KLEIN
  ? 'This machine is too small for all browser tests. Run only the spec files your changes can affect, one file at a time: `pnpm test:e2e <file>`. They must pass. GitHub runs all of them after the push.'
  : 'Run all browser tests before you finish.';
/** Die Tests hat der Agent gerade laufen lassen, und GitHub lässt gleich alle laufen. */
const VOR_DEM_PUSH = 'pnpm typecheck && pnpm format:check';
/** Ein PR mit diesem Label ist beim Lösen von Konflikten zuerst dran. */
const ZUERST = 'naechster-merge';
const BASIS = 'origin/main';
const PAUSE_MS = 60_000;
const GITHUB_PAUSE_MS = 20_000;
/** Bei einem Konflikt mit `main` prüft GitHub gar nicht. */
const GITHUB_BEGINNT_MS = 5 * 60_000;
const GITHUB_ENDET_MS = 45 * 60_000;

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
  labels: { name: string }[];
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
      'number,headRefName,mergeable,labels',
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
    agent: claudeCode(MODELL, GRUENDLICH.has(rolle) ? { effort: 'high' } : {}),
    promptFile: `./.sandcastle/${rolle}.md`,
    promptArgs: { NUMMER: ticket.nummer, TITEL: ticket.titel, PRUEFUNGEN, KERNE, BROWSERTESTS },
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

interface Lauf {
  databaseId: number;
  status: string;
  conclusion: string;
  url: string;
}

/**
 * Wartet auf die Prüfung eines Commits. Gibt die Läufe zurück, die nicht bestanden haben,
 * oder `undefined`, wenn GitHub nicht oder nicht zu Ende prüft.
 */
async function pruefungAufGithub(commit: string): Promise<Lauf[] | undefined> {
  const beginn = Date.now();
  while (true) {
    await warten(GITHUB_PAUSE_MS);
    const laeufe = await befehl(
      'gh',
      'run',
      'list',
      '--commit',
      commit,
      '--json',
      'databaseId,status,conclusion,url',
    ).then(
      (json) => JSON.parse(json) as Lauf[],
      // Kurz kein Netz: Die nächste Runde fragt noch einmal.
      () => undefined,
    );
    if (laeufe?.length && laeufe.every((l) => l.status === 'completed'))
      return laeufe.filter((l) => !['success', 'skipped', 'neutral'].includes(l.conclusion));
    const dauer = Date.now() - beginn;
    if (dauer > GITHUB_ENDET_MS || (laeufe && !laeufe.length && dauer > GITHUB_BEGINNT_MS)) return;
  }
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
    sandbox: docker({ cpus: KERNE, memory: SPEICHER, pidsLimit: 2048 }),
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

    const bisher =
      pr && (await befehl('gh', 'pr', 'view', `${pr.number}`, '--json', 'body', '-q', '.body'));
    if (pr) {
      await imContainer(sandbox, 'cat > /tmp/pr.md', bisher);
      await agent(sandbox, ticket, 'zusammenfuehren', 2);
    } else {
      await agent(sandbox, ticket, 'umsetzen', 5);
      await agent(sandbox, ticket, 'pruefen', 2);
    }

    let adresse = pr && `PR #${pr.number}`;
    for (let nachgebessert = 0; ; nachgebessert++) {
      const fehler = await pruefeUndLadeHoch();
      if (!fehler) break;
      if (nachgebessert === NACHBESSERN)
        throw new Error(`Die Prüfungen scheitern weiter${adresse ? `, siehe ${adresse}` : ''}.`);
      melde(`#${ticket.nummer}  bessert nach: ${fehler.wo}`);
      await imContainer(sandbox, 'cat > /tmp/fehler.log', fehler.protokoll);
      await agent(sandbox, ticket, 'nachbessern', 2);
    }
    melde(
      pr
        ? `#${ticket.nummer}  Konflikt gelöst, ${adresse} ist wieder aktuell`
        : `#${ticket.nummer}  fertig, bitte ansehen: ${adresse}`,
    );

    /** Gibt zurück, was fehlgeschlagen ist, oder nichts, wenn auch GitHub zufrieden ist. */
    async function pruefeUndLadeHoch(): Promise<{ wo: string; protokoll: string } | undefined> {
      if (await imContainer(sandbox, 'git status --porcelain')) {
        throw new Error('Es gibt Änderungen, die nicht committet sind.');
      }
      if ((await befehl('git', 'rev-list', '--count', `${BASIS}..${branch}`)) === '0') {
        throw new Error('Der Zweig enthält keine Commits.');
      }
      const { exitCode, stdout, stderr } = await sandbox.exec(VOR_DEM_PUSH);
      if (exitCode !== 0) return { wo: 'Prüfungen im Container', protokoll: stdout + stderr };

      const text = (await imContainer(sandbox, 'cat /tmp/pr.md')).trim();
      pruefeGeheimnisse(
        text + (await befehl('git', 'log', '-p', '-m', '--text', `${BASIS}..${branch}`)),
      );
      await befehl('git', 'push', 'origin', `${branch}:${branch}`);
      if (pr && text && text !== bisher)
        await befehl('gh', 'pr', 'edit', `${pr.number}`, '--body', text);
      adresse ??= await befehl(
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

      const gescheitert = await pruefungAufGithub(await befehl('git', 'rev-parse', branch));
      // Kein Ergebnis oder ein abgebrochener Lauf sagt nichts über den Code. Hat inzwischen ein Merge
      // einen Konflikt gebracht, löst ihn die nächste Runde.
      if (!gescheitert || gescheitert.some((l) => !['failure', 'timed_out'].includes(l.conclusion)))
        return void melde(`#${ticket.nummer}  ohne Ergebnis von GitHub, bitte dort nachsehen`);
      if (!gescheitert.length) return;
      const protokolle = gescheitert.map((l) =>
        befehl('gh', 'run', 'view', String(l.databaseId), '--log-failed'),
      );
      return {
        wo: `Prüfung auf GitHub, ${gescheitert[0]!.url}`,
        protokoll: (await Promise.all(protokolle)).join('\n'),
      };
    }
  } finally {
    const { preservedWorktreePath } = await sandbox.close();
    if (preservedWorktreePath)
      melde(`#${ticket.nummer}  Arbeitskopie behalten: ${preservedWorktreePath}`);
  }
}

/** Löscht Zweige gemergter PRs, wenn seither nichts dazugekommen ist. */
async function raeumeAuf(laufend: ReadonlyMap<number, unknown>) {
  const zweige = await befehl(
    'git',
    'for-each-ref',
    'refs/heads/sandcastle/issue-*',
    '--format=%(refname:short) %(objectname)',
  );
  if (!zweige) return;
  const gemergt = JSON.parse(
    await befehl(
      'gh',
      'pr',
      'list',
      '--state',
      'merged',
      '--limit',
      '100',
      '--json',
      'headRefName,headRefOid',
    ),
  ) as { headRefName: string; headRefOid: string }[];
  for (const [name, stand] of zweige.split('\n').map((zeile) => zeile.split(' '))) {
    if ([...laufend.keys()].some((n) => zweig(n) === name)) continue;
    if (!gemergt.some((pr) => pr.headRefName === name && pr.headRefOid === stand)) continue;
    // Git weigert sich, wenn der Zweig noch in einer Arbeitskopie offen ist. Dann bleibt er.
    await befehl('git', 'branch', '-D', name!).then(
      () => melde(`${name}  gemergt, Zweig gelöscht`),
      () => {},
    );
  }
}

const argumente = process.argv.slice(2);
const nurPlan = argumente.includes('--plan');
const auswahl = argumente.filter((a) => !['--plan', '--klein'].includes(a)).map(Number);
if (auswahl.some((n) => !Number.isInteger(n)))
  throw new Error('Aufruf: pnpm tickets [--plan] [--klein] [Nummern]');
if (!nurPlan && !existsSync('.sandcastle/.env')) {
  throw new Error('.sandcastle/.env fehlt. Vorlage: .sandcastle/.env.example');
}

const laufend = new Map<number, Promise<void>>();
const gescheitert = new Set<number>();
/** Das Ticket, dessen Konflikt gerade gelöst wird. */
let loestKonflikt: number | undefined;
let letzterStand = '';

while (true) {
  let stand: Awaited<ReturnType<typeof ladeTickets>>;
  let prs: Pr[];
  try {
    if (!nurPlan) await befehl('git', 'fetch', '--quiet', 'origin', 'main');
    // Erst die PRs, dann die Tickets: Ein Merge dazwischen lässt kein Ticket doppelt starten.
    prs = await ladePrs();
    stand = await ladeTickets();
    if (!nurPlan) await raeumeAuf(laufend);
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

  // Immer nur ein Konflikt, und keiner, solange ein fertiger PR wartet: Dessen Merge macht die Arbeit
  // an den übrigen sonst wieder zunichte. Mit dem Label ist ein PR trotzdem sofort dran.
  const zuerst = (t: Ticket) => prZu(t)!.labels.some((l) => l.name === ZUERST);
  const fertigerWartet = frei.some((t) => prZu(t)?.mergeable === 'MERGEABLE');
  const konflikte = startbar
    .filter((t) => prZu(t) && (zuerst(t) || !fertigerWartet))
    .sort((a, b) => Number(zuerst(b)) - Number(zuerst(a)) || prZu(a)!.number - prZu(b)!.number);
  const anstehend = [
    ...(loestKonflikt === undefined ? konflikte.slice(0, 1) : []),
    ...startbar.filter((t) => !prZu(t)),
  ];

  for (const t of anstehend.slice(0, Math.max(0, HOECHSTENS_GLEICHZEITIG - laufend.size))) {
    const pr = prZu(t);
    if (pr) loestKonflikt = t.nummer;
    melde(
      pr
        ? `#${t.nummer}  löst Konflikt in PR #${pr.number}: ${t.titel}`
        : `#${t.nummer}  startet: ${t.titel}`,
    );
    laufend.set(
      t.nummer,
      bearbeite(t, stand.spezifikation, pr)
        .catch((fehler: Error) => {
          gescheitert.add(t.nummer);
          melde(`#${t.nummer}  abgebrochen: ${fehler.message}`);
        })
        .finally(() => {
          laufend.delete(t.nummer);
          if (loestKonflikt === t.nummer) loestKonflikt = undefined;
        }),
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
