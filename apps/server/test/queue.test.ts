import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createDb, createPool, migrate } from '../src/db.ts';
import { EVALUATE_QUEUE, FAILED_QUEUE, enqueueEvaluation, listFailedEvaluations, requeueFailedEvaluations, setAsideStuckEvaluations, startQueue, workEvaluations, type Job } from '../src/queue.ts';
import { createTestDatabase, dbDescribe, type TestDatabase } from './testdb.ts';

/** Waits until a condition holds. A hang fails the test after `ms` instead of waiting for ever. */
async function until(what: string, check: () => boolean | Promise<boolean>, ms = 8000) {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`timed out waiting for: ${what}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

const job = (repositoryId: number, prNumber: number): Job => ({ kind: 'pr', installationId: 1, repositoryId, prNumber });
const repoOf = (j: Job): number => ('repositoryId' in j ? j.repositoryId : -1);
const prOf = (j: Job): number => (j.kind === 'pr' ? j.prNumber : -1);

dbDescribe('the job queue', () => {
  let testDb: TestDatabase;
  let boss: Awaited<ReturnType<typeof startQueue>>;
  beforeAll(async () => {
    testDb = await createTestDatabase();
    const db = createDb(createPool(testDb.url));
    await migrate(db);
    await db.destroy();
    boss = await startQueue(testDb.url);
  });
  afterAll(async () => {
    await boss.stop({ graceful: false });
    await testDb.drop();
  });

  afterEach(async () => {
    await boss.offWork(EVALUATE_QUEUE); // each test starts its own worker
  });

  it('delivers a job to a worker, once, with its data', async () => {
    const seen: Job[] = [];
    await workEvaluations(boss, async (j) => {
      seen.push(j);
    });
    await enqueueEvaluation(boss, job(1, 42));
    await until('the job to arrive', () => seen.length >= 1);
    await new Promise((r) => setTimeout(r, 1200));
    expect(seen).toEqual([job(1, 42)]);
  });

  it('never runs two jobs of one repository at the same time, and keeps their order', async () => {
    const started: string[] = [];
    const finish = new Map<string, () => void>();
    let running = 0;
    let most = 0;
    await workEvaluations(boss, (j) => {
      const id = `${repoOf(j)}/${prOf(j)}`;
      started.push(id);
      running++;
      most = Math.max(most, running);
      return new Promise<void>((resolve) => {
        finish.set(id, () => {
          running--;
          resolve();
        });
      });
    });
    await enqueueEvaluation(boss, job(10, 1));
    await enqueueEvaluation(boss, job(10, 2));
    await enqueueEvaluation(boss, job(10, 3));
    await until('the first job of repository 10', () => started.includes('10/1'));
    await new Promise((r) => setTimeout(r, 1500));
    expect(started.filter((s) => s.startsWith('10/'))).toEqual(['10/1']); // the others wait
    finish.get('10/1')?.();
    await until('the second', () => started.includes('10/2'));
    expect(started.includes('10/3')).toBe(false);
    finish.get('10/2')?.();
    await until('the third', () => started.includes('10/3'));
    finish.get('10/3')?.();
    expect(most).toBe(1);
  });

  it('runs jobs of different repositories at the same time', async () => {
    const started: string[] = [];
    const finish: Array<() => void> = [];
    await workEvaluations(boss, (j) => {
      started.push(`${repoOf(j)}`);
      return new Promise<void>((resolve) => finish.push(resolve));
    });
    await enqueueEvaluation(boss, job(20, 1));
    await enqueueEvaluation(boss, job(21, 1));
    await until('both repositories to be running at once', () => started.includes('20') && started.includes('21'));
    finish.forEach((f) => f());
  });

  it('uses the real retry schedule: 5 retries with backoff up to 15 minutes, failures kept 30 days', async () => {
    const q = await boss.getQueue(EVALUATE_QUEUE);
    expect(q).toMatchObject({ policy: 'key_strict_fifo', retryLimit: 5, retryDelay: 30, retryBackoff: true, retryDelayMax: 900 });
    expect((await boss.getQueue(FAILED_QUEUE))?.retentionSeconds).toBe(30 * 24 * 60 * 60);
  });

  it('a job needs a repository: there is no way to queue one without it', async () => {
    // @ts-expect-error repositoryId is required
    await expect(enqueueEvaluation(boss, { kind: 'pr', prNumber: 1 })).rejects.toThrow(/repositoryId/);
  });

  it('carries every kind of job, and an installation job needs its installation id', async () => {
    const jobs: Job[] = [
      { kind: 'commit', installationId: 1, repositoryId: 30, sha: 'c'.repeat(40) },
      { kind: 'issue', installationId: 1, repositoryId: 31, issueNumber: 4 },
      { kind: 'contract', installationId: 1, repositoryId: 32 },
      { kind: 'installation', installationId: 33, action: 'created', repositoryIds: [1, 2] },
    ];
    const seen: Job[] = [];
    await workEvaluations(boss, async (j) => {
      seen.push(j);
    });
    for (const j of jobs) await enqueueEvaluation(boss, j);
    await until('all four jobs', () => seen.length >= 4);
    expect(seen).toEqual(expect.arrayContaining(jobs));
    // @ts-expect-error installationId is required
    await expect(enqueueEvaluation(boss, { kind: 'installation', action: 'created', repositoryIds: [] })).rejects.toThrow(/installationId/);
  });

  describe('a job that always fails', () => {
    // A fast retry schedule, so the test takes seconds. The real one is in queue.ts.
    let fast: Awaited<ReturnType<typeof startQueue>>;
    let fastDb: TestDatabase;
    beforeAll(async () => {
      fastDb = await createTestDatabase();
      const db = createDb(createPool(fastDb.url));
      await migrate(db);
      await db.destroy();
      fast = await startQueue(fastDb.url, { retryLimit: 2, retryDelay: 1, retryBackoff: true, retryDelayMax: 1 });
    });
    afterAll(async () => {
      await fast.stop({ graceful: false });
      await fastDb.drop();
    });

    const BAD = 13;

    it('is retried a limited number of times, then moved aside with its reason, and the repository queue goes on', async () => {
      const attempts: number[] = [];
      const done: string[] = [];
      await workEvaluations(fast, async (j) => {
        if (prOf(j) === BAD) {
          attempts.push(repoOf(j));
          throw new Error('GitHub said no (the reason)');
        }
        done.push(`${repoOf(j)}/${prOf(j)}`);
      });
      await enqueueEvaluation(fast, job(5, BAD)); // fails every time
      await enqueueEvaluation(fast, job(5, 2)); // same repository, queued behind it
      await enqueueEvaluation(fast, job(6, 3)); // another repository
      await until('the job behind the failing one to run', () => done.includes('5/2'), 25000);
      expect(done).toContain('6/3');
      await new Promise((r) => setTimeout(r, 3000)); // it must not be tried again
      expect(attempts).toHaveLength(1 + 2); // the first try and 2 retries, then no more
      const failed = await listFailedEvaluations(fast);
      expect(failed).toHaveLength(1);
      expect(failed[0]).toMatchObject({ job: job(5, BAD) });
      expect(failed[0]?.reason).toContain('GitHub said no (the reason)');
    }, 40000);

    it('a moved-aside job can be queued again by the repair job, and then runs', async () => {
      const ran: string[] = [];
      await fast.offWork(EVALUATE_QUEUE);
      await workEvaluations(fast, async (j) => {
        ran.push(`${repoOf(j)}/${prOf(j)}`);
      });
      expect(await requeueFailedEvaluations(fast)).toBe(1);
      await until('the job to run', () => ran.includes(`5/${BAD}`), 15000);
      expect(await listFailedEvaluations(fast)).toEqual([]);
    }, 30000);

    it('a job that fails once and then works is not moved aside', async () => {
      let tries = 0;
      await fast.offWork(EVALUATE_QUEUE);
      await workEvaluations(fast, async () => {
        tries++;
        if (tries === 1) throw new Error('a hiccup');
      });
      await enqueueEvaluation(fast, job(8, 1));
      await until('the second try', () => tries >= 2, 15000);
      await new Promise((r) => setTimeout(r, 1500));
      expect(tries).toBe(2);
      expect(await listFailedEvaluations(fast)).toEqual([]);
    }, 30000);

    it('keeps only the message of the error, cut to 500 characters, never the stack', async () => {
      await fast.offWork(EVALUATE_QUEUE);
      await workEvaluations(fast, async () => {
        throw new Error(`long ${'x'.repeat(2000)}`);
      });
      await enqueueEvaluation(fast, job(9, 1));
      await until('the failure to be recorded', async () => (await listFailedEvaluations(fast)).some((f) => repoOf(f.job) === 9), 20000);
      const record = (await listFailedEvaluations(fast)).find((f) => repoOf(f.job) === 9);
      expect(record?.reason.startsWith('long xxx')).toBe(true);
      expect(record?.reason.length).toBe(500);
      expect(record?.reason).not.toContain('file://');
      expect(record?.attempts).toBe(3);
    }, 40000);

    it('a job pg-boss itself marked failed (the process died on its last try) is released by the repair job', async () => {
      // A worker that bypasses ours: the job ends in pg-boss's own "failed" state, which holds its repository.
      await fast.offWork(EVALUATE_QUEUE);
      await fast.work(EVALUATE_QUEUE, { pollingIntervalSeconds: 0.5, batchSize: 1 }, async () => {
        throw new Error(`the process died ${'y'.repeat(600)}`);
      });
      await enqueueEvaluation(fast, job(7, 1));
      await until('the job to end as failed', async () => (await fast.findJobs(EVALUATE_QUEUE)).some((j) => j.state === 'failed' && repoOf(j.data as Job) === 7), 20000);
      await fast.offWork(EVALUATE_QUEUE);
      const ran: string[] = [];
      await workEvaluations(fast, async (j) => {
        ran.push(`${repoOf(j)}/${prOf(j)}`);
      });
      await enqueueEvaluation(fast, job(7, 2));
      await new Promise((r) => setTimeout(r, 2000));
      expect(ran).not.toContain('7/2'); // held back by the failed job
      expect(await setAsideStuckEvaluations(fast)).toBe(1);
      await until('the next job to run', () => ran.includes('7/2'), 15000);
      const record = (await listFailedEvaluations(fast)).find((f) => repoOf(f.job) === 7);
      expect(record && prOf(record.job)).toBe(1);
      expect(record?.reason.startsWith('the process died yyy')).toBe(true);
      expect(record?.reason).toHaveLength(500);
      expect(await setAsideStuckEvaluations(fast)).toBe(0);
    }, 40000);
  });
});
