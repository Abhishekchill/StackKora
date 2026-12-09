import { describe, expect, it } from 'vitest';
import { readSample } from '../src/doctor.ts';

const sha = (n: number) => n.toString(16).padStart(40, '0');
const pull = (n: number) => ({ number: n, head: { sha: sha(n) } });
const run = (id: number, name: string, over: Record<string, unknown> = {}) => ({ id, name, status: 'completed', conclusion: 'success', app: { id: 15368 }, ...over });
const rows = (n: number, make: (i: number) => unknown) => Array.from({ length: n }, (_, i) => make(i));

type Answers = Record<string, unknown>;
/** A client that answers by path prefix (the part before "?"), and records every call. */
function fake(answers: Answers) {
  const calls: string[] = [];
  const client = {
    get: async (path: string) => {
      calls.push(path);
      const [bare = ''] = path.split('?');
      const key = Object.keys(answers).find((k) => path === k || bare === k || path.startsWith(`${k}&`) || path.startsWith(`${k}?`));
      if (key === undefined) throw new Error(`unexpected request ${path}`);
      const a = answers[key];
      return typeof a === 'function' ? (a as (p: string) => unknown)(path) : a;
    },
    graphql: async () => {
      throw new Error('doctor must not use GraphQL');
    },
  };
  return { client, calls };
}

const REPO = '/repos/o/r';
const base = (extra: Answers = {}): Answers => ({
  [REPO]: { private: false, default_branch: 'main' },
  [`${REPO}/pulls`]: [pull(1)],
  [`${REPO}/pulls/1/files`]: [{ filename: 'src/a.ts' }],
  [`${REPO}/commits/${sha(1)}/check-runs`]: { total_count: 1, check_runs: [run(10, 'Lint')] },
  [`${REPO}/commits/${sha(1)}/statuses`]: [{ context: 'ci/x', creator: { login: 'maintainer', type: 'User' } }],
  [`${REPO}/labels`]: [{ name: 'bug' }],
  [`${REPO}/git/trees/main`]: { truncated: false, tree: [{ path: 'src', type: 'tree' }, { path: 'src/a.ts', type: 'blob' }] },
  ...extra,
});

describe('readSample', () => {
  it('reads the 20 most recently updated PRs of any state, with their files, check runs and statuses', async () => {
    const { client, calls } = fake(base());
    const s = await readSample(client, 'o', 'r');
    expect(calls).toContain(`${REPO}/pulls?state=all&sort=updated&direction=desc&per_page=20`);
    expect(s.prs).toEqual([
      {
        number: 1,
        files: ['src/a.ts'],
        runs: [{ id: 10, name: 'Lint', appId: 15368, completed: true, conclusion: 'success' }],
        statuses: [{ context: 'ci/x', creator: { login: 'maintainer', isBot: false } }],
      },
    ]);
    expect(s.skipped).toEqual([]);
    expect(s.labels).toEqual(['bug']);
    expect(s.repoFiles).toEqual(['src/a.ts']);
  });

  it('only ever sends GET requests for plain GitHub API paths (no GraphQL, nothing to write)', async () => {
    const { client, calls } = fake(base());
    await readSample(client, 'o', 'r');
    expect(calls.every((c) => c.startsWith('/repos/o/r'))).toBe(true);
  });

  it('refuses a repository that is not clearly public', async () => {
    const { client } = fake(base({ [REPO]: { private: true, default_branch: 'main' } }));
    await expect(readSample(client, 'o', 'r')).rejects.toThrow(/public/);
  });

  it('refuses owner or repository names with odd characters before asking anything', async () => {
    const { client, calls } = fake(base());
    await expect(readSample(client, 'o', 'r/../x')).rejects.toThrow(/characters/);
    expect(calls).toEqual([]);
  });

  it('marks an unfinished run and a Bot creator', async () => {
    const { client } = fake(
      base({
        [`${REPO}/commits/${sha(1)}/check-runs`]: { total_count: 1, check_runs: [run(10, 'Lint', { status: 'in_progress', conclusion: null })] },
        [`${REPO}/commits/${sha(1)}/statuses`]: [{ context: 'ha-bot', creator: { login: 'home-assistant[bot]', type: 'Bot' } }, { context: 'gone', creator: null }],
      }),
    );
    const [pr] = (await readSample(client, 'o', 'r')).prs;
    expect(pr?.runs[0]).toMatchObject({ completed: false, conclusion: null });
    expect(pr?.statuses).toEqual([
      { context: 'ha-bot', creator: { login: 'home-assistant[bot]', isBot: true } },
      { context: 'gone', creator: null },
    ]);
  });

  it('a check run from a deleted app gets app id 0, which matches no contract', async () => {
    const { client } = fake(base({ [`${REPO}/commits/${sha(1)}/check-runs`]: { total_count: 1, check_runs: [run(10, 'Lint', { app: null })] } }));
    expect((await readSample(client, 'o', 'r')).prs[0]?.runs[0]?.appId).toBe(0);
  });

  it('a PR with 100 or more files has unknown files, because one page is all that is read', async () => {
    const { client } = fake(base({ [`${REPO}/pulls/1/files`]: rows(100, (i) => ({ filename: `f${i}` })) }));
    expect((await readSample(client, 'o', 'r')).prs[0]?.files).toBeNull();
  });

  it('99 files are known', async () => {
    const { client } = fake(base({ [`${REPO}/pulls/1/files`]: rows(99, (i) => ({ filename: `f${i}` })) }));
    expect((await readSample(client, 'o', 'r')).prs[0]?.files).toHaveLength(99);
  });

  it('reads further pages of check runs and statuses', async () => {
    const { client, calls } = fake(
      base({
        [`${REPO}/commits/${sha(1)}/check-runs`]: (p: string) => (p.endsWith('page=1') ? { total_count: 150, check_runs: rows(100, (i) => run(i + 1, `c${i}`)) } : { total_count: 150, check_runs: rows(50, (i) => run(200 + i, `d${i}`)) }),
        [`${REPO}/commits/${sha(1)}/statuses`]: (p: string) => (p.endsWith('page=1') ? rows(100, (i) => ({ context: `s${i}`, creator: null })) : [{ context: 'last', creator: null }]),
      }),
    );
    const [pr] = (await readSample(client, 'o', 'r')).prs;
    expect(pr?.runs).toHaveLength(150);
    expect(pr?.statuses).toHaveLength(101);
    expect(calls.filter((c) => c.includes('/check-runs'))).toHaveLength(2);
  });

  it('a PR with more than 500 check runs is set aside, not guessed', async () => {
    const { client } = fake(base({ [`${REPO}/commits/${sha(1)}/check-runs`]: { total_count: 501, check_runs: rows(100, (i) => run(i, 'x')) } }));
    const s = await readSample(client, 'o', 'r');
    expect(s.prs).toEqual([]);
    expect(s.skipped).toEqual([{ number: 1, why: expect.stringContaining('501 check runs') }]);
  });

  it('a PR with 500 check runs is read', async () => {
    const { client } = fake(base({ [`${REPO}/commits/${sha(1)}/check-runs`]: (p: string) => ({ total_count: 500, check_runs: rows(100, (i) => run(Number(p.split('&page=')[1]) * 1000 + i, 'x')) }) }));
    expect((await readSample(client, 'o', 'r')).prs[0]?.runs).toHaveLength(500);
  });

  it('450 statuses (the fifth page not full) are read', async () => {
    const { client } = fake(base({ [`${REPO}/commits/${sha(1)}/statuses`]: (p: string) => rows(Number(p.split('&page=')[1]) < 5 ? 100 : 50, () => ({ context: 's', creator: null })) }));
    expect((await readSample(client, 'o', 'r')).prs[0]?.statuses).toHaveLength(450);
  });

  it('500 statuses on five full pages are still set aside, without asking for a sixth page', async () => {
    const { client, calls } = fake(base({ [`${REPO}/commits/${sha(1)}/statuses`]: (p: string) => (Number(p.split('&page=')[1]) <= 5 ? rows(100, () => ({ context: 's', creator: null })) : []) }));
    expect((await readSample(client, 'o', 'r')).skipped).toHaveLength(1);
    expect(calls.filter((c) => c.includes('/statuses'))).toHaveLength(5);
  });

  it('check runs are asked for with filter=all, so superseded runs are seen too', async () => {
    const { client, calls } = fake(base());
    await readSample(client, 'o', 'r');
    expect(calls.some((c) => c.includes('/check-runs?filter=all&'))).toBe(true);
  });

  it('a tree answer that does not say it is complete gives no file list', async () => {
    const { client } = fake(base({ [`${REPO}/git/trees/main`]: { tree: [{ path: 'a', type: 'blob' }] } }));
    expect((await readSample(client, 'o', 'r')).repoFiles).toBeNull();
  });

  it('a PR with at least 500 statuses is set aside', async () => {
    const { client } = fake(base({ [`${REPO}/commits/${sha(1)}/statuses`]: rows(100, () => ({ context: 's', creator: null })) }));
    const s = await readSample(client, 'o', 'r');
    expect(s.skipped).toEqual([{ number: 1, why: expect.stringContaining('statuses') }]);
  });

  it('a PR whose commit id looks wrong is set aside and costs no request', async () => {
    const { client, calls } = fake(base({ [`${REPO}/pulls`]: [{ number: 1, head: { sha: 'not-a-sha' } }] }));
    const s = await readSample(client, 'o', 'r');
    expect(s.skipped).toEqual([{ number: 1, why: expect.stringContaining('commit id') }]);
    expect(calls.some((c) => c.includes('check-runs'))).toBe(false);
  });

  it('an answer that is not a list of PRs is an error, not an empty sample', async () => {
    const { client } = fake(base({ [`${REPO}/pulls`]: { message: 'odd' } }));
    await expect(readSample(client, 'o', 'r')).rejects.toThrow(/list of pull requests/);
  });

  it('entries without a usable number are ignored', async () => {
    const { client } = fake(base({ [`${REPO}/pulls`]: [{ number: 'x', head: { sha: sha(1) } }, null, pull(1)] }));
    expect((await readSample(client, 'o', 'r')).prs.map((p) => p.number)).toEqual([1]);
  });

  it('labels are read in pages; five full pages means the list is incomplete (null)', async () => {
    const two = fake(base({ [`${REPO}/labels`]: (p: string) => (p.endsWith('page=1') ? rows(100, (i) => ({ name: `l${i}` })) : [{ name: 'last' }]) }));
    expect((await readSample(two.client, 'o', 'r')).labels).toHaveLength(101);
    const endless = fake(base({ [`${REPO}/labels`]: rows(100, (i) => ({ name: `l${i}` })) }));
    expect((await readSample(endless.client, 'o', 'r')).labels).toBeNull();
    expect(endless.calls.filter((c) => c.includes('/labels'))).toHaveLength(5);
  });

  it('exactly 400 labels over four pages are complete', async () => {
    const four = fake(base({ [`${REPO}/labels`]: (p: string) => (Number(p.split('&page=')[1]) <= 4 ? rows(100, (i) => ({ name: `l${i}` })) : []) }));
    expect((await readSample(four.client, 'o', 'r')).labels).toHaveLength(400);
  });

  it('a repository tree that GitHub cut short gives no file list (null)', async () => {
    const { client } = fake(base({ [`${REPO}/git/trees/main`]: { truncated: true, tree: [{ path: 'a', type: 'blob' }] } }));
    expect((await readSample(client, 'o', 'r')).repoFiles).toBeNull();
  });

  it('the file list holds files only, not folders or submodules', async () => {
    const { client } = fake(base({ [`${REPO}/git/trees/main`]: { truncated: false, tree: [{ path: 'd', type: 'tree' }, { path: 'd/a', type: 'blob' }, { path: 'sub', type: 'commit' }] } }));
    expect((await readSample(client, 'o', 'r')).repoFiles).toEqual(['d/a']);
  });

  it('the default branch name is encoded in the tree request', async () => {
    const { client, calls } = fake(base({ [REPO]: { private: false, default_branch: 'release/1.x' }, [`${REPO}/git/trees/release%2F1.x`]: { truncated: false, tree: [] } }));
    await readSample(client, 'o', 'r');
    expect(calls).toContain(`${REPO}/git/trees/release%2F1.x?recursive=1`);
  });

  it('a different number of PRs can be asked for', async () => {
    const { client, calls } = fake(base());
    await readSample(client, 'o', 'r', 5);
    expect(calls).toContain(`${REPO}/pulls?state=all&sort=updated&direction=desc&per_page=5`);
  });
});
