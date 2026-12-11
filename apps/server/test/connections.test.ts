import pg from 'pg';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createDb, createPool, migrate } from '../src/db.ts';
import { enqueueEvaluation, startQueue, workEvaluations, type Job } from '../src/queue.ts';
import { createTestDatabase, dbDescribe, type TestDatabase } from './testdb.ts';

async function until(what: string, check: () => boolean | Promise<boolean>, ms = 15_000) {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`timed out waiting for: ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

dbDescribe('a connection that the database closes', () => {
  let testDb: TestDatabase;
  let admin: pg.Client;
  beforeAll(async () => {
    testDb = await createTestDatabase();
    const db = createDb(createPool(testDb.url));
    await migrate(db);
    await db.destroy();
    admin = new pg.Client({ connectionString: testDb.url });
    await admin.connect();
  });
  afterAll(async () => {
    await admin.end();
    await testDb.drop();
  });

  /** Like a restart or a failover: the server ends every other connection to this database. */
  const terminateOthers = async () =>
    (await admin.query('select pg_terminate_backend(pid) from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid()')).rowCount;

  it('does not crash the process when a pool connection is idle: it logs, and the next query works', async () => {
    const logs: string[] = [];
    const pool = createPool(testDb.url, (line) => logs.push(line));
    await Promise.all([pool.query('select 1'), pool.query('select 2'), pool.query('select 3')]); // three idle connections now
    expect(await terminateOthers()).toBeGreaterThanOrEqual(3);
    await until('the pool to notice', () => logs.length >= 1);
    expect(logs[0]).toMatch(/idle database connection failed.*terminating connection/);
    expect((await pool.query('select 42 as answer')).rows).toEqual([{ answer: 42 }]);
    await pool.end();
  });

  it('logs only the message, never a connection string, a password or the connection settings', () => {
    const logs: string[] = [];
    const pool = createPool('postgres://someone:PASSWORD-CANARY@localhost:1/none', (line) => logs.push(line));
    pool.emit('error', Object.assign(new Error('boom'), { connectionString: 'postgres://u:PASSWORD-CANARY@h/d', password: 'PASSWORD-CANARY', stack: 'at PASSWORD-CANARY' }));
    pool.emit('error', 'a string, not an Error PASSWORD-CANARY');
    pool.emit('error', new Error('x'.repeat(1000)));
    expect(logs).toHaveLength(3);
    expect(logs[0]).toMatch(/boom$/);
    expect(logs[1]).toMatch(/unknown error$/);
    expect(logs[2]!.length).toBeLessThan(300);
    expect(logs.join('\n').includes('PASSWORD-CANARY')).toBe(false);
    void pool.end();
  });

  it('does not crash the process when the job queue loses its connections: it logs, reconnects, and still runs jobs', async () => {
    const logs: string[] = [];
    const boss = await startQueue(testDb.url, {}, (line) => logs.push(line));
    try {
      const seen: Job[] = [];
      await workEvaluations(boss, async (job) => {
        seen.push(job);
      });
      await enqueueEvaluation(boss, { kind: 'contract', installationId: 1, repositoryId: 1 });
      await until('the first job', () => seen.length >= 1);
      await terminateOthers();
      await until('the queue to log the loss', () => logs.length >= 1);
      expect(logs[0]).toMatch(/job queue lost a database connection/);
      await until('the queue to work again', async () => {
        try {
          await enqueueEvaluation(boss, { kind: 'contract', installationId: 1, repositoryId: 2 });
          return true;
        } catch {
          return false;
        }
      });
      await until('a job queued after the loss to run', () => seen.some((j) => j.kind === 'contract' && j.repositoryId === 2));
    } finally {
      await boss.stop({ graceful: false });
    }
  }, 40_000);
});
