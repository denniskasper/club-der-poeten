// Was an den Workflows nie unbemerkt kippen darf. Ausführen kann sie nur GitHub.
import { readdir, readFile } from 'node:fs/promises';
import { load } from 'js-yaml';
import { expect, it } from 'vitest';

interface Job {
  needs?: string | string[];
  if?: string;
  uses?: string;
  environment?: string;
  permissions?: Record<string, string>;
  concurrency?: Record<string, unknown>;
  with?: Record<string, string>;
  steps?: {
    run?: string;
    if?: string;
    uses?: string;
    with?: Record<string, string>;
    env?: Record<string, string>;
  }[];
}
interface Workflow {
  on: Record<string, unknown>;
  permissions: Record<string, string>;
  concurrency?: { group: string };
  jobs: Record<string, Job>;
}

const ORDNER = new URL('../../../.github/workflows/', import.meta.url);
const lies = async (name: string) =>
  load(await readFile(new URL(name, ORDNER), 'utf8')) as Workflow;
const NUR_MAIN = "github.event_name == 'push' && github.ref == 'refs/heads/main'";

it('deployt nur einen Push auf main, für den alle Prüfungen grün sind', async () => {
  const { jobs } = await lies('pruefung.yml');
  const { deploy, ...pruefungen } = jobs;
  expect(deploy).toMatchObject({ uses: './.github/workflows/deploy.yml', if: NUR_MAIN });
  // Weder always() noch failure(): Dann genügt es, dass alles davor auf der Kette liegt.
  const davor = new Set<string>();
  const sammle = (job: Job) => {
    for (const name of [job.needs ?? []].flat()) {
      davor.add(name);
      sammle(jobs[name]!);
    }
  };
  sammle(deploy!);
  expect([...davor].sort()).toEqual(Object.keys(pruefungen).sort());
  for (const job of Object.values(pruefungen)) expect(job.if).toBeUndefined();
});

it('lädt bei einem Pull Request keine Images hoch', async () => {
  const { jobs } = await lies('pruefung.yml');
  const hochladen = Object.values(jobs)
    .flatMap((job) => job.steps ?? [])
    .filter(({ run }) => /docker (push|login)|--push/.test(run ?? ''));
  expect(hochladen).toHaveLength(1);
  expect(hochladen[0]!.if).toBe(NUR_MAIN);
});

it('baut, lädt hoch und deployt genau den geprüften Commit', async () => {
  const { jobs } = await lies('pruefung.yml');
  const befehle = jobs.images!.steps!.map(({ run }) => run ?? '').join('\n');
  const images = befehle.match(/ghcr\.io\/\S+/g);
  // Einmal beim Bauen, einmal beim Hochladen.
  expect(images).toHaveLength(2);
  for (const image of images!) expect(image).toMatch(/\/\$teil:\$GITHUB_SHA"$/);
  expect(befehle).toContain('--build-arg "FASSUNG=$GITHUB_SHA"');
  expect(jobs.deploy!.with).toEqual({ commit: '${{ github.sha }}' });
});

it('geht nur von Hand auf eine frühere Fassung zurück', async () => {
  const { on, jobs } = await lies('deploy.yml');
  expect(Object.keys(on).sort()).toEqual(['workflow_call', 'workflow_dispatch']);
  const skript = jobs.deploy!.steps!.find(({ run }) => run?.includes('deploy.ts'))!;
  expect(skript.run).toContain('deploy.ts "$COMMIT" $ZURUECK');
  expect(skript.env).toMatchObject({
    COMMIT: '${{ inputs.commit }}',
    ZURUECK: "${{ github.event_name == 'workflow_dispatch' && '--zurueck' || '' }}",
  });
});

it('meldet sich bei Tailscale ohne gespeichertes Secret an', async () => {
  const { jobs } = await lies('deploy.yml');
  const tailscale = jobs.deploy!.steps!.find(({ uses }) => uses?.startsWith('tailscale/'))!;
  // Genau diese Angaben: weder `oauth-secret` oder `authkey` noch `ping`, das den Server nennt.
  expect(tailscale.with).toEqual({
    'oauth-client-id': '${{ secrets.TS_OAUTH_CLIENT_ID }}',
    audience: '${{ secrets.TS_AUDIENCE }}',
    tags: 'tag:deploy',
    'log-mode': 'quiet',
  });
});

it('gibt nur dem Deploy ein Token für Tailscale', async () => {
  const mit: string[] = [];
  for (const datei of await readdir(ORDNER)) {
    const { permissions, jobs } = await lies(datei);
    expect(permissions).not.toHaveProperty('id-token');
    for (const [name, job] of Object.entries(jobs))
      if (job.permissions?.['id-token']) mit.push(`${datei} ${name}`);
  }
  // Der Aufruf muss das Recht weitergeben, damit der aufgerufene Job es haben kann.
  expect(mit.sort()).toEqual(['deploy.yml deploy', 'pruefung.yml deploy']);
});

it('deployt einzeln, bricht nichts ab und überspringt, bis der Server eingerichtet ist', async () => {
  const { jobs } = await lies('deploy.yml');
  expect(Object.keys(jobs)).toEqual(['deploy']);
  expect(jobs.deploy).toMatchObject({
    environment: 'production',
    if: "vars.DEPLOY == 'an' && github.ref == 'refs/heads/main'",
    concurrency: { group: 'deploy', 'cancel-in-progress': false, queue: 'max' },
  });
  // Auch ein weiterer Merge darf den Lauf nicht abbrechen, in dem der Deploy steckt.
  expect((await lies('pruefung.yml')).concurrency!.group).toContain(
    "github.event_name == 'push' && github.run_id",
  );
});
