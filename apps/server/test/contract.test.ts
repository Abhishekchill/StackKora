import { sql, type Kysely } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { BROKEN, TARGET, VALID, VALID_2, fakeRepo, type Entry } from '../../../packages/github/test/fakeRepo.ts';
import { refreshContract } from '../src/contract.ts';
import { createDb, createPool, migrate, type Database } from '../src/db.ts';
import { forgetInstallation, forgetRepositories } from '../src/forget.ts';
import { createTestDatabase, dbDescribe, terminateUnnoticed, type TestDatabase } from './testdb.ts';

const file = (content: string): Entry => ({ type: 'file', content });

dbDescribe('refreshContract', () => {
  let testDb: TestDatabase;
  let db: Kysely<Database>;
  let logs: string[];
  beforeAll(async () => {
    testDb = await createTestDatabase();
    db = createDb(createPool(testDb.url));
    await migrate(db);
  });
  afterAll(async () => {
    await db.destroy();
    await testDb.drop();
  });
  beforeEach(async () => {
    logs = [];
    await forgetInstallation(db, TARGET.installationId);
  });

  const refresh = (t: ReturnType<typeof fakeRepo>) => refreshContract({ db, auth: t.auth, log: (line) => logs.push(line) }, TARGET.installationId, TARGET.repositoryId);
  const row = () => db.selectFrom('repositories').selectAll().where('id', '=', TARGET.repositoryId).executeTakeFirst();
  const stored = async () => {
    const r = await row();
    return { yaml: r?.contract_yaml ?? null, version: r?.contract_version ?? null, error: r?.contract_error ?? null, etag: r?.contract_etag ?? null };
  };
  const NOTHING = { yaml: null, version: null, error: null, etag: null };

  it('stores a valid contract, with the repository and installation, and is ready', async () => {
    const state = await refresh(fakeRepo({ file: file(VALID) }));
    expect(state).toMatchObject({ state: 'ready', problems: [] });
    expect(state.state === 'ready' && state.contract.version).toBe(1);
    expect(await row()).toMatchObject({ installation_id: 55, full_name: 'octo/sandbox', default_branch: 'main', mode: 'observe', contract_yaml: VALID });
    expect(state.state === 'ready' && state.version).toBe((await stored()).version);
    expect(await db.selectFrom('installations').selectAll().where('id', '=', 55).executeTakeFirst()).toMatchObject({ account_id: 3, account_login: 'octo', account_type: 'Organization' });
  });

  it('keeps using the stored contract after a 304', async () => {
    const t = fakeRepo({ file: file(VALID_2) });
    const first = await refresh(t);
    const second = await refresh(t);
    expect(second).toEqual(first);
    expect(t.calls.filter((c) => c.url.includes('/contents/')).at(-1)!.headers.get('if-none-match')).toBe((await stored()).etag);
  });

  it('keeps the last valid contract when the new one is broken, and says what is wrong', async () => {
    const t = fakeRepo({ file: file(VALID_2) });
    await refresh(t);
    const good = await stored();
    t.repo.file = file(BROKEN);
    const state = await refresh(t);
    expect(state).toMatchObject({ state: 'ready', version: good.version });
    expect(state.state === 'ready' && state.contract.review_slots).toBe(3);
    expect(state.state === 'ready' && state.problems.join()).toMatch(/review_slots/);
    expect(await stored()).toMatchObject({ yaml: VALID_2, version: good.version });
    expect((await stored()).error).toMatch(/review_slots/);
    // A 304 for the broken file keeps both the error and the last valid contract.
    expect(await refresh(t)).toEqual(state);
    t.repo.file = file(VALID);
    expect(await refresh(t)).toMatchObject({ state: 'ready', problems: [] });
    expect((await stored()).error).toBeNull();
  });

  it('is not set up when the first contract is broken: no defaults', async () => {
    const t = fakeRepo({ file: file(BROKEN) });
    const state = await refresh(t);
    expect(state).toMatchObject({ state: 'not-set-up' });
    expect(state.state === 'not-set-up' && state.problems.join()).toMatch(/review_slots/);
    expect(await stored()).toMatchObject({ yaml: null, version: null });
    expect(await refresh(t)).toEqual(state);
  });

  it('keeps the last valid contract for a symlink, a folder or a submodule', async () => {
    for (const entry of [{ type: 'symlink', target: VALID_2 }, { type: 'dir' }, { type: 'submodule' }] satisfies Entry[]) {
      await forgetInstallation(db, TARGET.installationId);
      const t = fakeRepo({ file: file(VALID) });
      await refresh(t);
      const valid = await stored();
      t.repo.file = entry;
      const state = await refresh(t);
      // The ETag is the broken file's, so an unchanged broken file is not read again.
      expect((await stored()).etag, entry.type).not.toBe(valid.etag);
      expect(state, entry.type).toMatchObject({ state: 'ready' });
      expect((await stored()).yaml, entry.type).toBe(VALID);
      expect((await stored()).error, entry.type).toMatch(/symlink|folder|submodule/);
    }
  });

  it('a deleted contract turns the repository off', async () => {
    const t = fakeRepo({ file: file(VALID) });
    await refresh(t);
    t.repo.file = undefined;
    expect(await refresh(t)).toEqual({ state: 'not-set-up', problems: [] });
    expect(await stored()).toEqual(NOTHING);
  });

  it('a repository that became private is not read, and its stored contract is cleared', async () => {
    const t = fakeRepo({ file: file(VALID) });
    await refresh(t);
    for (const isPrivate of [true, undefined]) {
      t.repo.isPrivate = isPrivate;
      const before = t.calls.length;
      expect(await refresh(t)).toEqual({ state: 'private' });
      expect(t.calls.slice(before).map((c) => c.url)).toEqual(['/installation/repositories']);
      expect(await stored()).toEqual(NOTHING);
    }
  });

  it('a private repository that was never seen gets no row at all', async () => {
    expect(await refresh(fakeRepo({ isPrivate: true, file: file(VALID) }))).toEqual({ state: 'private' });
    expect(await row()).toBeUndefined();
  });

  it('checks that the repository is public on every refresh', async () => {
    const t = fakeRepo({ file: file(VALID) });
    await refresh(t);
    await refresh(t);
    expect(t.calls.filter((c) => c.url === '/installation/repositories')).toHaveLength(2);
  });

  it('follows a rename', async () => {
    const t = fakeRepo({ file: file(VALID) });
    await refresh(t);
    t.repo.fullName = 'octo/renamed';
    await refresh(t);
    expect((await row())?.full_name).toBe('octo/renamed');
  });

  it('changes nothing and fails when GitHub cannot be read', async () => {
    const t = fakeRepo({ file: file(VALID) });
    await refresh(t);
    const before = await stored();
    for (const path of ['/installation/repositories', '/contents/']) {
      t.repo.broken = { path, status: 500 };
      await expect(refresh(t)).rejects.toThrow(/HTTP 500/);
      expect(await stored()).toEqual(before);
    }
  });

  it('recovers when the database closed every connection', async () => {
    const t = fakeRepo({ file: file(VALID) });
    await refresh(t);
    terminateUnnoticed(testDb.url);
    expect(await refresh(t)).toMatchObject({ state: 'ready' });
    expect(logs.join()).toMatch(/trying once more/);
  });

  it('never puts the file or a token in a log line or an error', async () => {
    const t = fakeRepo({ file: file(BROKEN) });
    await refresh(t);
    t.repo.broken = { path: '/contents/', status: 500 };
    const error = await refresh(t).catch((e: Error) => e);
    const all = [...logs, (error as Error).message, (error as Error).stack ?? ''].join('\n');
    expect(logs.join()).toMatch(/repository 9.*broken/);
    expect(all.includes('FILE-CANARY')).toBe(false);
    expect(all.includes('TOKENCANARY')).toBe(false);
  });

  it('the database refuses a contract over 32 KiB', async () => {
    await refresh(fakeRepo({ file: file(VALID) }));
    await expect(sql`update repositories set contract_yaml = repeat('a', 32769)`.execute(db)).rejects.toThrow(/contract_yaml/);
    await sql`update repositories set contract_yaml = repeat('a', 32768)`.execute(db);
  });

  it('a stored contract that this version can no longer read is not used', async () => {
    const t = fakeRepo({ file: file(VALID) });
    await refresh(t);
    await sql`update repositories set contract_yaml = 'version: 99'`.execute(db);
    expect(await refresh(t)).toMatchObject({ state: 'not-set-up' });
  });

  describe('uninstalling deletes the stored contract', () => {
    const seed = async () => {
      await refresh(fakeRepo({ file: file(VALID) }));
      await db.insertInto('pull_requests').values({ repository_id: 9, number: 1, author_id: 1, head_sha: 'a'.repeat(40), status: 'eligible', queue_position: null, first_passed_at: null }).execute();
      await db.insertInto('evaluations').values({ repository_id: 9, pr_number: 1, head_sha: 'a'.repeat(40), status: 'eligible', contract_version: 'c', engine_version: 'e' }).execute();
    };
    const count = async (table: 'repositories' | 'evaluations' | 'installations') => (await db.selectFrom(table).selectAll().execute()).length;

    it('with everything under the installation, including evaluations', async () => {
      await seed();
      await forgetInstallation(db, TARGET.installationId);
      expect([await count('installations'), await count('repositories'), await count('evaluations')]).toEqual([0, 0, 0]);
    });

    it('or only the repositories that were removed from it', async () => {
      await seed();
      await forgetRepositories(db, []);
      await forgetRepositories(db, [10]);
      expect(await count('repositories')).toBe(1);
      await forgetRepositories(db, [TARGET.repositoryId]);
      expect([await count('installations'), await count('repositories'), await count('evaluations')]).toEqual([1, 0, 0]);
    });

    it('and the permission to delete evaluations ends with that transaction', async () => {
      await seed();
      await forgetRepositories(db, [10]);
      await expect(sql`delete from evaluations`.execute(db)).rejects.toThrow();
    });
  });
});
