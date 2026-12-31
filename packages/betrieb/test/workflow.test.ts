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
  steps?: { run?: string; if?: string; uses?: string }[];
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
