import { sql } from 'kysely';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, createPool, isLostConnection, migrate, retryLostConnection } from '../src/db.ts';
import { enqueueEvaluation, startQueue, workEvaluations, type Job } from '../src/queue.ts';
import { createTestDatabase, dbDescribe, terminateUnnoticed, type TestDatabase } from './testdb.ts';

async function until(what: string, check: () => boolean | Promise<boolean>, ms = 15_000) {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`timed out waiting for: ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

dbDescribe('a connection that the database closes', () => {
  let testDb: TestDatabase;
  beforeAll(async () => {
    testDb = await createTestDatabase();
    const db = createDb(createPool(testDb.url));
    await migrate(db);
    await db.destroy();
  });
  afterAll(async () => {
    await testDb.drop();
  });

  /** Like a restart or a failover: the server ends every other connection to this database. */
  // A new connection each time: the tests that force the race end every connection, so a kept one would die.
  const terminateOthers = async () => {
    const admin = new pg.Client({ connectionString: testDb.url });
    await admin.connect();
    try {
      return (await admin.query('select pg_terminate_backend(pid) from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid()')).rowCount;
    } finally {
      await admin.end();
    }
  };

  it('does not crash the process when a pool connection is idle: it logs, and the next query works', async () => {
    const logs: string[] = [];
    const pool = createPool(testDb.url, (line) => logs.push(line));
    await Promise.all([pool.query('select 1'), pool.query('select 2'), pool.query('select 3')]); // three idle connections now
    expect(await terminateOthers()).toBeGreaterThanOrEqual(3);
    // Not before the pool has seen all of them: until then it can still hand out a dead connection.
    await until('the pool to notice', () => pool.totalCount === 0);
    expect(logs).toHaveLength(3);
    expect(logs[0]).toMatch(/idle database connection failed.*terminating connection/);
    expect((await pool.query('select 42 as answer')).rows).toEqual([{ answer: 42 }]);
    await pool.end();
  });

  describe('before the pool has noticed (a database restart)', () => {
    const warm = async () => {
      const logs: string[] = [];
      const pool = createPool(testDb.url, (line) => logs.push(line));
      await Promise.all([pool.query('select 1'), pool.query('select 2'), pool.query('select 3')]);
      return { pool, logs };
    };

    it('a plain query fails with a lost connection: this is the race the retry is for', async () => {
      const { pool } = await warm();
      terminateUnnoticed(testDb.url);
      const error = await pool.query('select 1').then(() => null, (e: unknown) => e);
      expect(isLostConnection(error)).toBe(true);
      await pool.end();
    });

    it('the retry recovers, though every idle connection was dead', async () => {
      const { pool, logs } = await warm();
      terminateUnnoticed(testDb.url);
      let tries = 0;
      const result = await retryLostConnection(async () => {
        tries++;
        return pool.query('select 42 as answer');
      }, (line) => logs.push(line));
      expect(result.rows).toEqual([{ answer: 42 }]);
      expect(tries).toBe(2);
      expect(logs.join('\n')).toMatch(/trying once more/);
      await pool.end();
    });

    it('the retry recovers a transaction', async () => {
      const { pool, logs } = await warm();
      const db = createDb(pool);
      terminateUnnoticed(testDb.url);
      const answer = await retryLostConnection(
        () => db.transaction().execute(async (trx) => (await sql<{ n: number }>`select 7 as n`.execute(trx)).rows[0]?.n),
        (line) => logs.push(line),
      );
      expect(answer).toBe(7);
      await db.destroy();
    });
  });

  it('does not crash when a connection that is checked out, between two queries, is closed', async () => {
    const pool = createPool(testDb.url, () => {});
    const client = await pool.connect();
    await client.query('select 1');
    expect(await terminateOthers()).toBeGreaterThanOrEqual(1);
    await expect(client.query('select 1')).rejects.toThrow();
    await new Promise((r) => setTimeout(r, 200)); // time for the socket to close, which emits 'error' on the client
    client.release(true);
    expect((await pool.query('select 5 as n')).rows).toEqual([{ n: 5 }]);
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

describe('retryLostConnection', () => {
  const lost = (extra: object, message = 'x') => Object.assign(new Error(message), extra);
  const attempt = async (errors: unknown[]) => {
    let tries = 0;
    const outcome = await retryLostConnection(async () => {
      const error = errors[tries++];
      if (error !== undefined) throw error;
      return 'ok';
    }, () => {}).then((value) => value, (e: unknown) => e);
    return { tries, outcome };
  };

  it('retries once after each kind of lost connection', async () => {
    const kinds = [
      ...['57P01', '57P02', '57P03', '08006', 'ECONNRESET', 'EPIPE'].map((code) => lost({ code })),
      lost({}, 'Connection terminated unexpectedly'),
      lost({}, 'Client has encountered a connection error and is not queryable'),
    ];
    for (const error of kinds) expect(await attempt([error]), `${(error as { code?: string }).code} ${error.message}`).toEqual({ tries: 2, outcome: 'ok' });
  });

  it('never retries anything else', async () => {
    const others = [lost({ code: '23505' }), lost({ code: '57014' }), lost({ code: 'ECONNREFUSED' }), new Error('boom'), new Error('the Connection terminated early'), 'a string', null];
    for (const error of others) expect(await attempt([error]), String(error)).toEqual({ tries: 1, outcome: error });
  });

  it('retries only once: a second lost connection is reported', async () => {
    const second = lost({ code: '57P01' }, 'second');
    expect(await attempt([lost({ code: '57P01' }), second])).toEqual({ tries: 2, outcome: second });
  });
});
