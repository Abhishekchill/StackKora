import { sql } from 'kysely';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createDb, createPool, migrate } from '../src/db.ts';
import { createTestDatabase, dbDescribe, type TestDatabase } from './testdb.ts';

const SHA = 'a'.repeat(40);

dbDescribe('the tables', () => {
  let testDb: TestDatabase;
  let db: ReturnType<typeof createDb>;
  beforeAll(async () => {
    testDb = await createTestDatabase();
    db = createDb(createPool(testDb.url));
    await migrate(db);
  });
  afterAll(async () => {
    await db.destroy();
    await testDb.drop();
  });

  const installation = (id: number) => db.insertInto('installations').values({ id, account_id: id * 10, account_login: `acct-${id}`, account_type: 'Organization' }).execute();
  const repository = (id: number, installation_id: number, extra: object = {}) =>
    db.insertInto('repositories').values({ id, installation_id, full_name: `o/r${id}`, default_branch: 'main', ...extra }).execute();
  const pr = (repository_id: number, number: number, extra: object = {}) =>
    db.insertInto('pull_requests').values({ repository_id, number, author_id: 7, head_sha: SHA, status: 'checking', ...extra }).execute();

  it('stores GitHub ids as numbers, not strings', async () => {
    await installation(1_000_000_001);
    const row = await db.selectFrom('installations').selectAll().where('id', '=', 1_000_000_001).executeTakeFirstOrThrow();
    expect(row.id).toBe(1_000_000_001);
    expect(row.account_id).toBe(10_000_000_010);
  });

  it('refuses a GitHub id too large to be a JavaScript number, instead of rounding it', async () => {
    await sql`insert into installations (id, account_id, account_login, account_type) values (9007199254740993, 1, 'big', 'User')`.execute(db);
    await expect(db.selectFrom('installations').selectAll().where('account_login', '=', 'big').execute()).rejects.toThrow(/too large/);
  });

  it('only knows users and organisations as account types', async () => {
    await expect(db.insertInto('installations').values({ id: 8, account_id: 8, account_login: 'x', account_type: 'Bot' as 'User' }).execute()).rejects.toThrow(/account_type/);
  });

  it('starts a repository in observe mode, and refuses any other mode name', async () => {
    await installation(2);
    await repository(20, 2);
    const row = await db.selectFrom('repositories').select('mode').where('id', '=', 20).executeTakeFirstOrThrow();
    expect(row.mode).toBe('observe');
    await expect(repository(21, 2, { mode: 'enforcing' })).rejects.toThrow(/mode/);
  });

  it('needs a real installation for a repository', async () => {
    await expect(repository(30, 999_999)).rejects.toThrow(/foreign key/);
  });

  it('one row per PR number in a repository; the same number in another repository is fine', async () => {
    await installation(3);
    await repository(40, 3);
    await repository(41, 3);
    await pr(40, 1);
    await expect(pr(40, 1)).rejects.toThrow(/duplicate key/);
    await pr(41, 1);
  });

  it('refuses a PR status the engine does not have, a bad queue state and a malformed commit id', async () => {
    await installation(4);
    await repository(50, 4);
    await expect(pr(50, 1, { status: 'done' })).rejects.toThrow(/status/);
    await expect(pr(50, 2, { queue_state: 'first' })).rejects.toThrow(/queue_state/);
    await expect(pr(50, 3, { head_sha: 'not-a-sha' })).rejects.toThrow(/head_sha/);
    await expect(pr(50, 0)).rejects.toThrow(/number/);
    await expect(pr(50, 4, { queue_position: 0 })).rejects.toThrow(/queue_position/);
  });

  it('defaults a new PR to no queue place', async () => {
    await installation(5);
    await repository(60, 5);
    await pr(60, 1);
    const row = await db.selectFrom('pull_requests').select(['queue_state', 'queue_position']).where('repository_id', '=', 60).executeTakeFirstOrThrow();
    expect(row).toEqual({ queue_state: 'none', queue_position: null });
  });

  it('removing an installation removes its repositories and pull requests (uninstall)', async () => {
    await installation(6);
    await repository(70, 6);
    await pr(70, 1);
    await db.deleteFrom('installations').where('id', '=', 6).execute();
    expect(await db.selectFrom('pull_requests').select('number').where('repository_id', '=', 70).execute()).toEqual([]);
  });

  it('remembers a webhook delivery once: the same id cannot be stored twice', async () => {
    const insert = () => sql`insert into webhook_deliveries (delivery_id, event) values ('72d3162e-cc78-11e3-81ab-4c9367dc0958', 'pull_request') on conflict do nothing`.execute(db);
    expect((await insert()).numAffectedRows).toBe(1n);
    expect((await insert()).numAffectedRows).toBe(0n);
  });

  it('holds IDs, numbers, statuses and reasons, and no free text from a pull request', async () => {
    const cols = (await sql<{ column_name: string }>`select column_name from information_schema.columns where table_schema = 'public' and table_name in ('pull_requests', 'repositories') order by 1`.execute(db)).rows.map((r) => r.column_name);
    for (const forbidden of ['title', 'body', 'description', 'branch', 'author_login', 'files']) expect(cols).not.toContain(forbidden);
  });
});
