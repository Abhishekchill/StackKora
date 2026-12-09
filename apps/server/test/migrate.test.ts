import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, createPool, migrate } from '../src/db.ts';
import { createTestDatabase, dbDescribe, type TestDatabase } from './testdb.ts';

dbDescribe('migrations', () => {
  let testDb: TestDatabase;
  beforeAll(async () => {
    testDb = await createTestDatabase();
  });
  afterAll(async () => {
    await testDb.drop();
  });

  const open = () => {
    const pool = createPool(testDb.url);
    return { pool, db: createDb(pool) };
  };
  const tables = async (db: ReturnType<typeof createDb>) =>
    (await sql<{ table_name: string }>`select table_name from information_schema.tables where table_schema = 'public' order by 1`.execute(db)).rows.map((r) => r.table_name);

  it('applies every migration to an empty database', async () => {
    const { pool, db } = open();
    const applied = await migrate(db);
    expect(applied[0]).toBe('0001_init');
    expect(await tables(db)).toEqual(expect.arrayContaining(['installations', 'repositories', 'pull_requests', 'evaluations', 'webhook_deliveries']));
    await db.destroy();
    expect(pool.ended).toBe(true);
  });

  it('can be run again: nothing more is applied and nothing breaks', async () => {
    const { db } = open();
    expect(await migrate(db)).toEqual([]);
    await db.destroy();
  });

  it('two servers starting at once do not collide', async () => {
    const fresh = await createTestDatabase();
    try {
      const a = createDb(createPool(fresh.url));
      const b = createDb(createPool(fresh.url));
      const [ra, rb] = await Promise.all([migrate(a), migrate(b)]);
      // Between them each migration was applied exactly once.
      expect([...ra, ...rb].filter((n) => n === '0001_init')).toHaveLength(1);
      await a.destroy();
      await b.destroy();
    } finally {
      await fresh.drop();
    }
  });

  it('keeps the job queue out of the app schema: pg-boss manages its own tables', async () => {
    const { db } = open();
    expect(await tables(db)).not.toContain('job');
    await db.destroy();
  });

  describe('the files in the folder', () => {
    let dir: string;
    beforeAll(() => {
      dir = mkdtempSync(join(tmpdir(), 'stackkora-migrations-'));
    });
    afterAll(() => {
      rmSync(dir, { recursive: true, force: true });
    });
    const folder = (files: Record<string, string>) => {
      const d = join(dir, String(Math.random()).slice(2));
      mkdirSync(d);
      for (const [name, text] of Object.entries(files)) writeFileSync(join(d, name), text);
      return d;
    };
    const fresh = async () => {
      const f = await createTestDatabase();
      const db = createDb(createPool(f.url));
      return { db, done: async () => { await db.destroy(); await f.drop(); } };
    };

    it('run in name order, so a later one can build on an earlier one', async () => {
      const { db, done } = await fresh();
      try {
        const d = folder({ '0002_more.sql': 'alter table t add column b int;', '0001_first.sql': 'create table t (a int);' });
        expect(await migrate(db, d)).toEqual(['0001_first', '0002_more']);
      } finally {
        await done();
      }
    });

    it('ignore a file that is not named NNNN_name.sql', async () => {
      const { db, done } = await fresh();
      try {
        const d = folder({ '0001_a.sql': 'select 1;', 'notes.sql': 'this is not sql', 'README.md': '# hi', '1_short.sql': 'this is not sql' });
        expect(await migrate(db, d)).toEqual(['0001_a']);
      } finally {
        await done();
      }
    });

    it('stop with the error, and leave nothing half applied', async () => {
      const { db, done } = await fresh();
      try {
        const d = folder({ '0001_bad.sql': 'create table half (a int); this is not sql;' });
        await expect(migrate(db, d)).rejects.toThrow();
        expect(await tables(db)).not.toContain('half');
      } finally {
        await done();
      }
    });
  });
});
