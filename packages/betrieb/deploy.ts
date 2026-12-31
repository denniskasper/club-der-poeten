// Bringt eine geprüfte Fassung über Dokploy auf den Server und wartet, bis sie läuft:
//
//   node packages/betrieb/deploy.ts <COMMIT> [--zurueck]
//
// Ohne `--zurueck` bleibt ein neuerer Stand stehen. Aufgerufen wird es von
// .github/workflows/deploy.yml, die Einrichtung steht in docs/deploy.md.
//
// Das Protokoll ist öffentlich. Deshalb nennt keine Meldung Adressen, und was Dokploy antwortet, wird
// nie ausgegeben: Darin stehen auch die Einstellungen des Servers.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTimeout as warte } from 'node:timers/promises';

/** Ein Ende mit einer Meldung, die jeder lesen darf. */
class Abbruch extends Error {}
/** Keine oder keine brauchbare Antwort. Beim nächsten Versuch kann das anders sein. */
class Stille extends Abbruch {}

const einstellung = (name: string) => {
  const wert = process.env[name];
  if (!wert) throw new Abbruch(`Es fehlt: ${name}. Siehe docs/deploy.md.`);
  return wert;
};
const fristInMs = (name: string, sonst: number) => Number(process.env[name] ?? sonst) * 1000;

const DEPLOY_FRIST = fristInMs('DEPLOY_FRIST_S', 15 * 60);
const PRUEF_FRIST = fristInMs('PRUEF_FRIST_S', 3 * 60);
const ANTWORT_FRIST = fristInMs('ANTWORT_FRIST_S', 30);
const TAKT = fristInMs('TAKT_S', 5);

async function hole(wer: string, url: URL, optionen: RequestInit = {}) {
  try {
    return await fetch(url, { ...optionen, signal: AbortSignal.timeout(ANTWORT_FRIST) });
  } catch {
    throw new Stille(`${wer} antwortet nicht.`);
  }
}

function git(...argumente: string[]) {
  return execFileSync('git', argumente, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
}

/** Ob `alt` in `neu` schon enthalten ist. Derselbe Commit zählt auch. */
function enthaelt(neu: string, alt: string) {
  try {
    git('merge-base', '--is-ancestor', alt, neu);
    return true;
  } catch (fehler) {
    if ((fehler as { status?: number }).status === 1) return false;
    throw new Abbruch(`Der Commit ${alt} fehlt in diesem Repo.`);
  }
}

function findeCommit(eingabe: string) {
  let commit: string;
  try {
    if (!/^[0-9a-f]{7,40}$/.test(eingabe)) throw new Error();
    commit = git('rev-parse', '--verify', `${eingabe}^{commit}`).trim();
  } catch {
    throw new Abbruch('Diesen Commit gibt es nicht. Erwartet sind mindestens sieben Zeichen.');
  }
  if (!enthaelt('HEAD', commit)) throw new Abbruch('Dieser Commit liegt nicht auf main.');
  return commit;
}

/** Das Image mit seinem Digest. So startet Dokploy genau dieses, auch wenn der Tag später wandert. */
async function findeImage(teil: string, commit: string) {
  const registry = process.env.REGISTRY_URL ?? 'https://ghcr.io';
  const name = `${einstellung('GITHUB_REPOSITORY').toLowerCase()}/${teil}`;
  const fehlt = new Abbruch(`Es gibt kein Image „${teil}“ zu ${commit}, oder es ist nicht lesbar.`);

  const ausweis = new URL('/token', registry);
  ausweis.search = String(
    new URLSearchParams({ service: 'ghcr.io', scope: `repository:${name}:pull` }),
  );
  const { GITHUB_TOKEN: schluessel, GITHUB_ACTOR: wer = 'github' } = process.env;
  const anmeldung = schluessel && {
    authorization: `Basic ${Buffer.from(`${wer}:${schluessel}`).toString('base64')}`,
  };
  const erlaubnis = await hole('Die Registry', ausweis, { headers: { ...anmeldung } });
  if (!erlaubnis.ok) throw fehlt;
  const { token } = (await erlaubnis.json()) as { token: string };

  const antwort = await hole('Die Registry', new URL(`/v2/${name}/manifests/${commit}`, registry), {
    method: 'HEAD',
    headers: {
      authorization: `Bearer ${token}`,
      accept: [
        'application/vnd.oci.image.index.v1+json',
        'application/vnd.oci.image.manifest.v1+json',
        'application/vnd.docker.distribution.manifest.list.v2+json',
        'application/vnd.docker.distribution.manifest.v2+json',
      ].join(', '),
    },
  });
  const digest = antwort.headers.get('docker-content-digest') ?? '';
  if (!antwort.ok || !/^sha256:[0-9a-f]{64}$/.test(digest)) throw fehlt;
  return `ghcr.io/${name}@${digest}`;
}

/** Die Compose-Datei dieses Commits, mit seinen Images. */
async function baueCompose(commit: string) {
  let vorlage: string;
  try {
    vorlage = git('show', `${commit}:packages/betrieb/compose.dokploy.yaml`);
  } catch {
    throw new Abbruch('Dieser Commit ist älter als der automatische Deploy.');
  }
  const werte: Record<string, string> = {
    '<FASSUNG>': commit,
    '<IMAGE_APP>': await findeImage('app', commit),
    '<IMAGE_SERVER>': await findeImage('server', commit),
    '<IMAGE_SICHERUNG>': await findeImage('sicherung', commit),
  };
  return vorlage.replaceAll(/<(?:FASSUNG|IMAGE_[A-Z]+)>/g, (platz) => {
    const wert = werte[platz];
    if (!wert) throw new Abbruch(`Unbekannter Platzhalter in der Compose-Datei: ${platz}`);
    return wert;
  });
}

function dokploy() {
  const composeId = einstellung('DOKPLOY_COMPOSE_ID');
  const basis = einstellung('DOKPLOY_URL');
  const schluessel = einstellung('DOKPLOY_API_KEY');
  const rufe = async (methode: 'GET' | 'POST', befehl: string, eingabe = {}) => {
    const url = new URL(`/api/${befehl}`, basis);
    if (methode === 'GET') url.searchParams.set('composeId', composeId);
    const antwort = await hole('Dokploy', url, {
      method: methode,
      headers: { 'x-api-key': schluessel, 'content-type': 'application/json' },
      body: methode === 'POST' ? JSON.stringify({ composeId, ...eingabe }) : undefined,
    });
    const meldung = `Dokploy lehnt ${befehl} ab: ${antwort.status}`;
    if (antwort.status >= 500) throw new Stille(meldung);
    if (!antwort.ok) throw new Abbruch(meldung);
    return antwort.json().catch(() => {
      throw new Stille('Dokploy antwortet nicht verständlich.');
    });
  };
  return {
    lies: () =>
      rufe('GET', 'compose.one') as Promise<{
        sourceType: string;
        composeType: string;
        composeFile: string;
      }>,
    // Nur dieses eine Feld. Was sonst eingestellt ist, fasst der Deploy nicht an.
    setze: (composeFile: string) => rufe('POST', 'compose.update', { composeFile }),
    starte: (title: string) => rufe('POST', 'compose.deploy', { title }),
    /** Bis der Auftrag an der Reihe ist, kennt Dokploy ihn hier noch nicht. */
    async stand(title: string) {
      const alle = (await rufe('GET', 'deployment.allByCompose')) as {
        title: string;
        status: string;
      }[];
      return alle.find((d) => d.title === title)?.status ?? 'running';
    },
  };
}

/** Fragt, bis `pruefe` zufrieden ist. Einzelne ausgebliebene Antworten zählen nicht. */
async function bisFertig(pruefe: () => Promise<boolean>, frist: number, zuSpaet: string) {
  const ende = Date.now() + frist;
  let letzte: string;
  do {
    letzte = zuSpaet;
    try {
      if (await pruefe()) return;
    } catch (fehler) {
      if (!(fehler instanceof Stille)) throw fehler;
      letzte = `${zuSpaet} ${fehler.message}`;
    }
    await warte(TAKT);
  } while (Date.now() < ende);
  throw new Abbruch(letzte);
}

async function bringe(eingabe: string, zurueck: boolean) {
  const app = new URL('/api/zustand', einstellung('APP_URL'));
  const server = dokploy();
  const commit = findeCommit(eingabe);
  const composeFile = await baueCompose(commit);

  // Gleich nach dem Beitritt zum Netz kann der erste Versuch noch ins Leere gehen.
  let jetzt = await server.lies().catch((fehler) => {
    if (!(fehler instanceof Stille)) throw fehler;
  });
  if (!jetzt) {
    await warte(TAKT);
    jetzt = await server.lies();
  }
  if (jetzt.sourceType !== 'raw' || jetzt.composeType !== 'docker-compose')
    throw new Abbruch('Der Dienst in Dokploy muss Docker Compose mit der Quelle „Raw“ sein.');

  const bisher = jetzt.composeFile.match(/^x-fassung: '([0-9a-f]{40})'$/m)?.[1];
  if (!zurueck && bisher && !enthaelt(commit, bisher)) {
    console.log(`Übersprungen: In Dokploy steht schon der neuere Stand ${bisher}.`);
    return;
  }

  await server.setze(composeFile);
  const titel = `Fassung ${commit.slice(0, 7)} (${randomUUID().slice(0, 8)})`;
  await server.starte(titel);
  console.log(`Dokploy startet ${commit}. Dort heißt der Deploy „${titel}“.`);

  await bisFertig(
    async () => {
      const stand = await server.stand(titel);
      if (stand === 'running') return false;
      if (stand === 'done') return true;
      throw new Abbruch('Dokploy meldet einen Fehler. Warum, steht dort im Protokoll des Deploys.');
    },
    DEPLOY_FRIST,
    'Dokploy braucht zu lange. Vielleicht läuft der Deploy dort noch.',
  );

  await bisFertig(
    async () => {
      const antwort = await hole('Die App', app);
      if (!antwort.ok) return false;
      const zustand = (await antwort.json().catch(() => null)) as { fassung?: string } | null;
      return zustand?.fassung === commit;
    },
    PRUEF_FRIST,
    'Dokploy ist fertig, aber die Prüfadresse nennt nicht die neue Fassung.',
  );
  console.log('Die neue Fassung läuft.');
}

const [commit = '', ...optionen] = process.argv.slice(2);
try {
  await bringe(commit, optionen.includes('--zurueck'));
} catch (fehler) {
  // Andere Fehler könnten Adressen nennen.
  const meldung =
    fehler instanceof Abbruch ? fehler.message : `Unerwartet: ${(fehler as Error).name}`;
  console.error(`Deploy gescheitert. ${meldung}`);
  process.exitCode = 1;
}
