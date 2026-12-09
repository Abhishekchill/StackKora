import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { createDb, createPool, migrate } from '../src/db.ts';
import { EVALUATE_QUEUE, enqueueEvaluation, startQueue, workEvaluations, type EvaluationJob } from '../src/queue.ts';
import { createTestDatabase, dbDescribe, type TestDatabase } from './testdb.ts';

/** Waits until a condition holds. A hang fails the test after `ms` instead of waiting for ever. */
async function until(what: string, check: () => boolean, ms = 8000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for: ${what}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

const job = (repositoryId: number, prNumber: number): EvaluationJob => ({ repositoryId, prNumber });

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
    const seen: EvaluationJob[] = [];
    await workEvaluations(boss, async (j) => {
      seen.push(j);
    });
    await enqueueEvaluation(boss, job(1, 42));
    await until('the job to arrive', () => seen.length >= 1);
    await new Promise((r) => setTimeout(r, 1200));
    expect(seen).toEqual([{ repositoryId: 1, prNumber: 42 }]);
  });

  it('never runs two jobs of one repository at the same time, and keeps their order', async () => {
    const started: string[] = [];
    const finish = new Map<string, () => void>();
    let running = 0;
    let most = 0;
    await workEvaluations(boss, (j) => {
      const id = `${j.repositoryId}/${j.prNumber}`;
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
      started.push(`${j.repositoryId}`);
      return new Promise<void>((resolve) => finish.push(resolve));
    });
    await enqueueEvaluation(boss, job(20, 1));
    await enqueueEvaluation(boss, job(21, 1));
    await until('both repositories to be running at once', () => started.includes('20') && started.includes('21'));
    finish.forEach((f) => f());
  });

  it('a job needs a repository: there is no way to queue one without it', async () => {
    // @ts-expect-error repositoryId is required
    await expect(enqueueEvaluation(boss, { prNumber: 1 })).rejects.toThrow(/repositoryId/);
  });
});
