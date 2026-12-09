import { sql } from 'kysely';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createDb, createPool, migrate } from '../src/db.ts';
import { createTestDatabase, dbDescribe, type TestDatabase } from './testdb.ts';

dbDescribe('evaluations are append-only', () => {
  let testDb: TestDatabase;
  let db: ReturnType<typeof createDb>;
  beforeAll(async () => {
    testDb = await createTestDatabase();
    db = createDb(createPool(testDb.url));
    await migrate(db);
    await db.insertInto('installations').values({ id: 1, account_id: 1, account_login: 'o', account_type: 'User' }).execute();
    await db.insertInto('repositories').values({ id: 1, installation_id: 1, full_name: 'o/r', default_branch: 'main' }).execute();
    await db.insertInto('pull_requests').values({ repository_id: 1, number: 1, author_id: 7, head_sha: 'b'.repeat(40), status: 'eligible' }).execute();
  });
  afterAll(async () => {
    await db.destroy();
    await testDb.drop();
  });

  const add = () =>
    db.insertInto('evaluations').values({ repository_id: 1, pr_number: 1, head_sha: 'b'.repeat(40), status: 'eligible', reasons: JSON.stringify(['one']), contract_version: 'c1', engine_version: '0.1.0' }).returning('id').executeTakeFirstOrThrow();
  const count = async () => Number((await sql<{ n: string }>`select count(*) as n from evaluations`.execute(db)).rows[0]?.n);
  const purge = <T>(fn: (trx: Parameters<Parameters<ReturnType<typeof db.transaction>['execute']>[0]>[0]) => Promise<T>) =>
    db.transaction().execute(async (trx) => {
      await sql`select set_config('stackkora.purge', 'on', true)`.execute(trx);
      return fn(trx);
    });

  it('accepts a new evaluation', async () => {
    await add();
    expect(await count()).toBe(1);
  });

  it('requires the reasons to be a list', async () => {
    await expect(db.insertInto('evaluations').values({ repository_id: 1, pr_number: 1, head_sha: 'b'.repeat(40), status: 'eligible', reasons: JSON.stringify({ a: 1 }), engine_version: '0.1.0' }).execute()).rejects.toThrow(/reasons/);
  });

  it('refuses to change one, even to fix a typo', async () => {
    await expect(sql`update evaluations set status = 'needs-work'`.execute(db)).rejects.toThrow(/append-only/);
  });

  it('refuses to delete one, and refuses to empty the table', async () => {
    await expect(sql`delete from evaluations`.execute(db)).rejects.toThrow(/retention/);
    await expect(sql`truncate evaluations`.execute(db)).rejects.toThrow(/retention/);
    expect(await count()).toBe(1);
  });

  it('lets the retention and uninstall jobs delete, inside one transaction that says so', async () => {
    await add();
    await purge((trx) => sql`delete from evaluations where id = (select min(id) from evaluations)`.execute(trx));
    expect(await count()).toBe(1);
  });

  it('forgets the permission when the transaction ends', async () => {
    await purge(async () => undefined);
    await expect(sql`delete from evaluations`.execute(db)).rejects.toThrow(/retention/);
  });

  it('an update is refused even inside the purge transaction', async () => {
    await expect(purge((trx) => sql`update evaluations set status = 'needs-work'`.execute(trx))).rejects.toThrow(/append-only/);
  });

  it('removing a pull request or an installation deletes its evaluations only with that permission', async () => {
    await expect(db.deleteFrom('installations').where('id', '=', 1).execute()).rejects.toThrow(/retention/);
    await purge((trx) => trx.deleteFrom('installations').where('id', '=', 1).execute());
    expect(await count()).toBe(0);
  });
});
