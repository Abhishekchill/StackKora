import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Client, RawPr } from '@stackkora/github';
import { GitHubError } from '@stackkora/github';
import { afterAll, describe, expect, it } from 'vitest';
import { main } from '../src/index.ts';
import { BACKTEST_USAGE, realDeps, sixMonthsAgo, type Deps } from '../src/backtest.ts';

const TOKEN = 'ghp_CANARYCANARYCANARYCANARYCANARY123456';
const NOW = new Date('2026-12-09T12:00:00Z');
const END = '2026-11-01T12:00:00Z';

// Created when the file loads, because describe blocks that write files run before beforeAll.
const dir = mkdtempSync(join(tmpdir(), 'stackkora-bt-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const file = (name: string, text: string) => {
  const path = join(dir, name);
  writeFileSync(path, text);
  return path;
};
const CONTRACT = 'version: 1\nrules:\n  accepted_issue:\n    label: bug\n  required_checks: off\n  protected_paths: off\n';

const raw = (number: number, over: Partial<RawPr> = {}): RawPr => ({
  number, title: `PR ${number}`, body: '', mergedAt: END, closedAt: END, isDraft: false, lastEditedAt: null, baseRefName: 'main', headRefOid: 'a'.repeat(40),
  additions: 3, deletions: 1, changedFiles: 1, authorAssociation: 'NONE', author: { login: `user-${number}`, __typename: 'User' },
  files: { nodes: [{ path: 'src/a.ts', additions: 1, deletions: 0 }], pageInfo: { hasNextPage: false, endCursor: null } },
  closingIssuesReferences: { totalCount: 0, nodes: [] },
  ...over,
});
const withIssue = (number: number, over: Partial<RawPr> = {}) =>
  raw(number, { closingIssuesReferences: { totalCount: 1, nodes: [{ number: 900 + number, createdAt: '2026-01-01T00:00:00Z', repository: { nameWithOwner: 'o/r' }, timelineItems: { totalCount: 1, nodes: [{ __typename: 'LabeledEvent', createdAt: '2026-01-02T00:00:00Z', label: { name: 'bug' } }] } }] }, ...over });

type Setup = { merged?: RawPr[]; closed?: RawPr[]; isPrivate?: boolean; failOnList?: boolean; failOnPr?: number };
function setup(opts: Setup = {}) {
  const calls: string[] = [];
  const queries: Record<string, unknown>[] = [];
  let tokenSeen: string | null = null;
  let made = 0;
  const merged = opts.merged ?? [];
  const closed = opts.closed ?? [];
  let used = 100;
  const client = {
    get: async (path: string) => {
      calls.push(path);
      if (path === '/repos/o/r') return { private: opts.isPrivate ?? false, default_branch: 'main' };
      if (path.includes('/check-runs')) return { total_count: 0, check_runs: [] };
      if (path.includes('/actions/runs')) return { total_count: 0, workflow_runs: [] };
      return {};
    },
    graphql: async (query: string, vars: Record<string, unknown> = {}) => {
      calls.push('graphql');
      queries.push(vars);
      const q = String(vars['q']);
      used += 2;
      if (q.includes('author:')) return { data: { search: { issueCount: 5 } } };
      if (opts.failOnList) throw new GitHubError('GitHub answered 502 for /graphql.', 502);
      const nodes = q.includes('is:unmerged') ? closed : merged;
      return { data: { search: { issueCount: nodes.length + 10, pageInfo: { hasNextPage: false, endCursor: null }, nodes } } };
    },
    usage: () => ({ requests: calls.length, notModified: 1, cacheHits: 0, waitedMs: 0 }),
    rateLimit: async () => {
      const w = (u: number) => ({ limit: 5000, used: u, remaining: 5000 - u, reset: 1000 });
      return { core: w(used), graphql: w(used), search: w(0) };
    },
  };
  const written = new Map<string, string>();
  const deps: Deps = {
    env: { GITHUB_TOKEN: TOKEN },
    now: () => NOW,
    home: join(dir, 'home'),
    gh: () => null,
    makeClient: (token) => {
      made++;
      tokenSeen = token;
      return client as unknown as Client;
    },
    exists: (path) => existsSync(path) || written.has(path),
    gitIgnores: () => true,
    writeReport: (path, text) => void written.set(path, text),
  };
  return { deps, calls, queries, written, made: () => made, token: () => tokenSeen };
}

async function bt(args: string[], s = setup(), env?: Record<string, string | undefined>) {
  const out: string[] = [];
  const err: string[] = [];
  const deps = env ? { ...s.deps, env } : s.deps;
  const code = await main(['backtest', ...args], { out: (l) => out.push(l), err: (l) => err.push(l) }, deps);
  return { code, out, err, s };
}

describe('bad usage never touches the network', () => {
  const contract = file('good.yml', CONTRACT);
  it.each([
    [[], /owner\/repo/],
    [['nope'], /owner\/repo/],
    [['o/r'], /--contract/],
    [['o/r', '--contract'], /needs a value/],
    [['o/r', '--contract', contract, '--wat'], /Unknown option/],
    [['o/r', '--contract', contract, '--limit', '0'], /--limit/],
    [['o/r', '--contract', contract, '--limit', 'ten'], /--limit/],
    [['o/r', '--contract', contract, '--limit', '501'], /--limit/],
    [['o/r', '--contract', contract, '--limit=-5'], /--limit/],
    [['o/r', '--contract', contract, '--since', 'yesterday'], /--since/],
    [['o/r', '--contract', contract, '--since', '2027-01-01'], /future/],
    [['o/r', '--contract', contract, '--since', '2026-02-31'], /--since/],
    [['a b/r', '--contract', contract], /owner\/repo/],
    [['o/r', 'extra', '--contract', contract], /one repository/],
    [['o/r', '--contract', join(dir, 'missing.yml')], /Cannot read/],
  ] as const)('%j', async (args, message) => {
    const r = await bt([...args]);
    expect(r.code).toBe(2);
    expect(r.err.join('\n')).toMatch(message);
    expect(r.s.made()).toBe(0);
  });

  it('an invalid contract exits 1 and lists the problems', async () => {
    const r = await bt(['o/r', '--contract', file('bad.yml', 'version: 1\nmode: watch\n')]);
    expect(r.code).toBe(1);
    expect(r.err.join('\n')).toContain('is not valid');
    expect(r.s.made()).toBe(0);
  });
});

describe('--dry-run', () => {
  it('lists the rules and the cost, and sends nothing (it does not even need a token)', async () => {
    const contract = file('dry.yml', 'version: 1\nrules:\n  accepted_issue: off\n  required_checks:\n    - { name: run, app_id: 15368 }\nexempt:\n  merged_prs: 2\n');
    const r = await bt(['fastify/fastify', '--contract', contract, '--dry-run', '--limit', '50'], setup(), {});
    expect(r.code).toBe(0);
    const text = r.out.join('\n');
    expect(text).toContain('Dry run');
    expect(text).toContain('Nothing was sent to GitHub');
    expect(text).toContain('required_checks');
    expect(text).toMatch(/accepted_issue[^\n]*off/);
    expect(text).toContain('competing_pr');
    expect(text).not.toContain('\\');
    expect(text).toMatch(/switched off/i);
    expect(text).toContain('since 2026-06-09');
    expect(text).toMatch(/up to \d+ requests/);
    expect(r.s.made()).toBe(0);
    expect(r.s.written.size).toBe(0);
  });

  it('says what a commit-status check costs, and that statuses are kept only about 90 days', async () => {
    const statusOnly = file('dry3.yml', 'version: 1\nrules:\n  required_checks:\n    - { name: "ci/x", status: true }\n');
    const text = (await bt(['o/r', '--contract', statusOnly, '--dry-run'])).out.join('\n');
    expect(text).toContain('Commit statuses (base repository only): 1 request');
    expect(text).toContain('Check runs and workflow runs: none');
    expect(text).toMatch(/kept about 90 days/);
    expect(text).toMatch(/ended before \d{4}-\d{2}-\d{2}/);
    const runOnly = file('dry4.yml', 'version: 1\nrules:\n  required_checks:\n    - { name: run, app_id: 15368 }\n');
    const text2 = (await bt(['o/r', '--contract', runOnly, '--dry-run'])).out.join('\n');
    expect(text2).toContain('Check runs and workflow runs: 2 requests');
    expect(text2).toContain('Commit statuses: none');
    expect(text2).not.toMatch(/90 days/);
    const both = file('dry5.yml', 'version: 1\nrules:\n  required_checks:\n    - { name: run, app_id: 15368 }\n    - { name: "ci/x", status: true }\n');
    const text3 = (await bt(['o/r', '--contract', both, '--dry-run'])).out.join('\n');
    expect(text3).toContain('Check runs and workflow runs: 2 requests');
    expect(text3).toContain('Commit statuses (base repository only): 1 request');
    const n = (t: string) => Number(/up to (\d+) requests/.exec(t)?.[1]);
    expect(n(text3)).toBeGreaterThan(n(text2));
    expect(n(text2)).toBeGreaterThan(n(text));
  });

  it('does not warn about the 90 days when the window is shorter than that', async () => {
    const statusOnly = file('dry6.yml', 'version: 1\nrules:\n  required_checks:\n    - { name: "ci/x", status: true }\n');
    const text = (await bt(['o/r', '--contract', statusOnly, '--dry-run', '--since', '2026-11-20'])).out.join('\n');
    expect(text).toContain('Commit statuses (base repository only): 1 request');
    expect(text).not.toMatch(/90 days/);
  });

  it('says which rules cost extra requests, and drops the merged-PR search under --no-exemptions', async () => {
    const contract = file('dry2.yml', 'version: 1\nrules:\n  required_checks:\n    - { name: run, app_id: 15368 }\nexempt:\n  merged_prs: 2\n');
    const a = (await bt(['o/r', '--contract', contract, '--dry-run'])).out.join('\n');
    const b = (await bt(['o/r', '--contract', contract, '--dry-run', '--no-exemptions'])).out.join('\n');
    expect(a).toMatch(/merged-PR count/i);
    expect(b).not.toMatch(/merged-PR count/i);
    const n = (t: string) => Number(/up to (\d+) requests/.exec(t)?.[1]);
    expect(n(b)).toBeLessThan(n(a));
  });
});

describe('a real run (with a fake GitHub)', () => {
  const contract = () => file('run.yml', CONTRACT);

  it('needs a token, and says where to get one', async () => {
    const r = await bt(['o/r', '--contract', contract()], setup(), {});
    expect(r.code).toBe(2);
    expect(r.err.join('\n')).toMatch(/GITHUB_TOKEN/);
    expect(r.s.made()).toBe(0);
  });

  it('refuses a private repository before reading any PR', async () => {
    const s = setup({ isPrivate: true, merged: [raw(1)] });
    const r = await bt(['o/r', '--contract', contract()], s);
    expect(r.code).toBe(2);
    expect(r.err.join('\n')).toMatch(/public/);
    expect(s.calls).toEqual(['/repos/o/r']);
  });

  it('refuses to overwrite a report without --force, before spending any request', async () => {
    const s = setup();
    s.written.set('report.md', 'old');
    const r = await bt(['o/r', '--contract', contract(), '--out', 'report.md'], s);
    expect(r.code).toBe(2);
    expect(r.err.join('\n')).toMatch(/--force/);
    expect(s.made()).toBe(0);
    const forced = await bt(['o/r', '--contract', contract(), '--out', 'report.md', '--force'], s);
    expect(forced.code).toBe(0);
    expect(s.written.get('report.md')).toContain('# StackKora backtest: o/r');
  });

  it('writes the report (default file name), and prints the two numbers and the cost', async () => {
    const s = setup({ merged: [withIssue(1), raw(2), raw(3, { authorAssociation: 'MEMBER' })], closed: [raw(4), withIssue(5)] });
    const r = await bt(['o/r', '--contract', contract()], s);
    expect(r.code).toBe(0);
    const report = s.written.get('stackkora-backtest-o-r.md') ?? '';
    expect(report).toContain('# StackKora backtest: o/r');
    expect(report).toContain('Merged PRs that would have been held (false alarms): **1 of 2 judged (50.0%)**');
    expect(report).toContain('Closed, unmerged PRs that would have been held (likely saved review time): **1 of 2 judged (50.0%)**');
    expect(report).toMatch(/\| member \| 1 \| 0 \|/);
    const text = r.out.join('\n');
    expect(text).toContain('stackkora-backtest-o-r.md');
    expect(text).toMatch(/GraphQL points: \d+/);
    expect(text).toMatch(/Requests: \d+/);
  });

  it('prints the same warning on the terminal when most PRs could not be judged', async () => {
    const checks = file('checking.yml', 'version: 1\nrules:\n  accepted_issue: off\n  protected_paths: off\n  required_checks:\n    - { name: run, app_id: 15368 }\n');
    const bad = await bt(['o/r', '--contract', checks, '--out', join(dir, 'w1.md')], setup({ merged: [raw(1), raw(2)] }));
    expect(bad.out.join('\n')).toContain('Most PRs could not be judged. Run stackkora doctor on this contract.');
    const good = await bt(['o/r', '--contract', contract(), '--out', join(dir, 'w2.md')], setup({ merged: [withIssue(1)] }));
    expect(good.out.join('\n')).not.toContain('Most PRs');
  });

  it('searches merged and closed PRs since six months ago by default, and since a date when given', async () => {
    const s = setup();
    await bt(['o/r', '--contract', contract()], s);
    const qs = s.queries.map((v) => String(v['q']));
    expect(qs[0]).toBe('repo:o/r is:pr is:merged merged:>=2026-06-09 sort:updated-desc');
    expect(qs[1]).toBe('repo:o/r is:pr is:closed is:unmerged closed:>=2026-06-09 sort:updated-desc');
    const s2 = setup();
    await bt(['o/r', '--contract', contract(), '--since', '2026-09-01', '--limit', '7'], s2);
    expect(String(s2.queries[0]?.['q'])).toContain('merged:>=2026-09-01');
    expect(s2.queries[0]?.['first']).toBe(7);
  });

  it('warns when the window reaches back further than six months', async () => {
    const s = setup();
    const r = await bt(['o/r', '--contract', contract(), '--since', '2026-01-01'], s);
    expect(r.out.concat(r.err).join('\n')).toMatch(/CI facts will mostly be unknown/);
    expect(s.written.get('stackkora-backtest-o-r.md')).toContain('mostly be unknown');
    const quiet = await bt(['o/r', '--contract', contract()], setup());
    expect(quiet.out.concat(quiet.err).join('\n')).not.toMatch(/mostly be unknown/);
  });

  it('switches competing_pr off even when the contract has it on', async () => {
    const s = setup({ merged: [withIssue(1)] });
    await bt(['o/r', '--contract', file('comp.yml', 'version: 1\nrules:\n  competing_pr: warn\n  required_checks: off\n  protected_paths: off\n')], s);
    expect(s.written.get('stackkora-backtest-o-r.md')).toMatch(/`competing_pr`: off/);
  });

  it('--seen marks the report as a seen project; without it nothing is said', async () => {
    const c = file('seen.yml', 'version: 1\nrules:\n  required_checks: off\n  protected_paths: off\n  accepted_issue: off\n');
    const a = setup({ merged: [raw(1)] });
    await bt(['o/r', '--contract', c, '--seen'], a);
    expect(a.written.get('stackkora-backtest-o-r.md')).toContain('**Seen project.**');
    const b = setup({ merged: [raw(1)] });
    await bt(['o/r', '--contract', c], b);
    expect(b.written.get('stackkora-backtest-o-r.md')).not.toContain('Seen project');
    expect(BACKTEST_USAGE.join('\n')).toContain('--seen');
  });

  it('judges exempt PRs by their reason, and --no-exemptions judges them by the rules alone', async () => {
    const c = file('ex.yml', 'version: 1\nrules:\n  required_checks: off\n  protected_paths: off\n  accepted_issue: off\nexempt:\n  merged_prs: 2\n');
    const a = setup({ merged: [raw(1), raw(2)] });
    await bt(['o/r', '--contract', c], a);
    expect(a.written.get('stackkora-backtest-o-r.md')).toMatch(/\| 2 \|[^\n]*merged pull requests/);
    const b = setup({ merged: [raw(1), raw(2)] });
    await bt(['o/r', '--contract', c, '--no-exemptions'], b);
    const report = b.written.get('stackkora-backtest-o-r.md') ?? '';
    expect(report).toContain('--no-exemptions');
    expect(report).not.toMatch(/merged pull requests here/);
    expect(b.queries.some((v) => String(v['q']).includes('author:'))).toBe(false);
  });

  it('never prints or stores the token', async () => {
    const s = setup({ merged: [withIssue(1)], closed: [raw(2)] });
    const r = await bt(['o/r', '--contract', contract(), '--since', '2026-01-01'], s);
    expect(s.token()).toBe(TOKEN);
    const everything = [...r.out, ...r.err, ...s.written.values()].join('\n');
    expect(everything).not.toContain('CANARY');
  });

  it('stops with a clear message naming the problem, not a stack trace', async () => {
    const r = await bt(['o/r', '--contract', contract()], setup({ failOnList: true }));
    expect(r.code).toBe(2);
    expect(r.err.join('\n')).toContain('GitHub answered 502');
    expect(r.err.join('\n')).not.toMatch(/\n\s+at /);
  });

  it('treats text an outsider wrote as text, in the private details; the public report has none of it', async () => {
    const s = setup({ merged: [raw(1, { title: '[click](http://evil.example) @maintainer <img src=x>' })] });
    await bt(['o/r', '--contract', contract(), '--private-details'], s);
    const details = s.written.get('interviews/o-r-details.md') ?? '';
    expect(details).not.toContain('[click](');
    expect(details).not.toContain('<img');
    expect(details).toContain('&#64;maintainer');
    const report = s.written.get('stackkora-backtest-o-r.md') ?? '';
    expect(report).not.toContain('click');
    expect(report).not.toContain('maintainer</');
  });
});

describe('--private-details', () => {
  const contract = () => file('pd.yml', CONTRACT);
  const items = () => setup({ merged: [withIssue(1), raw(2, { title: 'SECRET-TITLE one' })], closed: [raw(4, { title: 'SECRET-TITLE two' })] });

  it('is listed in the usage, and says where the file goes', () => {
    expect(BACKTEST_USAGE.join('\n')).toMatch(/--private-details[^\n]*interviews\//);
  });

  it('without it, no per-PR detail is written anywhere, and the report names no PR', async () => {
    const s = items();
    const r = await bt(['o/r', '--contract', contract()], s);
    expect(r.code).toBe(0);
    expect([...s.written.keys()]).toEqual(['stackkora-backtest-o-r.md']);
    expect(s.written.get('stackkora-backtest-o-r.md')).not.toContain('SECRET-TITLE');
    expect(s.written.get('stackkora-backtest-o-r.md')).not.toContain('/pull/');
    expect(r.out.join('\n')).not.toContain('SECRET-TITLE');
    expect(r.out.join('\n')).not.toContain('interviews/');
  });

  it('with it, writes the per-PR detail to interviews/, and keeps it out of the report and the terminal', async () => {
    const s = items();
    const r = await bt(['o/r', '--contract', contract(), '--private-details'], s);
    expect(r.code).toBe(0);
    expect([...s.written.keys()].sort()).toEqual(['interviews/o-r-details.md', 'stackkora-backtest-o-r.md']);
    const details = s.written.get('interviews/o-r-details.md') ?? '';
    expect(details).toContain('# PRIVATE: per-PR detail for o/r');
    expect(details).toContain('SECRET-TITLE one');
    expect(details).toContain('https://github.com/o/r/pull/2');
    expect(s.written.get('stackkora-backtest-o-r.md')).not.toContain('SECRET-TITLE');
    expect(r.out.join('\n')).not.toContain('SECRET-TITLE');
    expect(r.out.join('\n')).toMatch(/Per-PR details \(private, never commit\): interviews\/o-r-details\.md/);
  });

  it('the details file is always under interviews/, whatever --out says', async () => {
    const s = items();
    await bt(['o/r', '--contract', contract(), '--private-details', '--out', join(dir, 'elsewhere.md')], s);
    expect(s.written.has('interviews/o-r-details.md')).toBe(true);
    expect(s.written.get(join(dir, 'elsewhere.md'))).not.toContain('SECRET-TITLE');
  });

  it('refuses, before reading anything, when interviews/ is not ignored by git', async () => {
    const s = items();
    s.deps.gitIgnores = () => false;
    const r = await bt(['o/r', '--contract', contract(), '--private-details'], s);
    expect(r.code).toBe(2);
    expect(r.err.join('\n')).toMatch(/interviews\/ is not in \.gitignore/);
    expect(s.made()).toBe(0);
    expect(s.written.size).toBe(0);
  });

  it('outside a git repository (unknown) it goes ahead', async () => {
    const s = items();
    s.deps.gitIgnores = () => null;
    expect((await bt(['o/r', '--contract', contract(), '--private-details'], s)).code).toBe(0);
  });

  it('refuses to overwrite an existing details file without --force, before spending a request', async () => {
    const s = items();
    s.written.set('interviews/o-r-details.md', 'old');
    const r = await bt(['o/r', '--contract', contract(), '--private-details'], s);
    expect(r.code).toBe(2);
    expect(r.err.join('\n')).toContain('interviews/o-r-details.md already exists');
    expect(s.made()).toBe(0);
    expect(s.written.get('interviews/o-r-details.md')).toBe('old');
  });

  it('--force overwrites both', async () => {
    const s = items();
    s.written.set('interviews/o-r-details.md', 'old');
    expect((await bt(['o/r', '--contract', contract(), '--private-details', '--force'], s)).code).toBe(0);
    expect(s.written.get('interviews/o-r-details.md')).toContain('PRIVATE');
  });

  it('--dry-run says where the details would go, and writes nothing', async () => {
    const s = items();
    const r = await bt(['o/r', '--contract', contract(), '--private-details', '--dry-run'], s);
    expect(r.code).toBe(0);
    expect(r.out.join('\n')).toContain('interviews/o-r-details.md');
    expect(s.written.size).toBe(0);
  });
});

describe('sixMonthsAgo', () => {
  it.each([
    ['2026-12-09', '2026-06-09'],
    ['2026-01-15', '2025-07-15'],
    ['2026-08-31', '2026-02-28'],
    ['2024-08-31', '2024-02-29'],
    ['2026-07-01', '2026-01-01'],
    ['2026-06-30', '2025-12-30'],
  ])('%s -> %s', (now, expected) => {
    expect(sixMonthsAgo(new Date(`${now}T10:00:00Z`))).toBe(expected);
  });
});

describe('--since given with =', () => {
  it('works like the separate form', async () => {
    const s = setup();
    await bt(['o/r', `--contract=${file('eq.yml', CONTRACT)}`, '--since=2026-09-01'], s);
    expect(String(s.queries[0]?.['q'])).toContain('merged:>=2026-09-01');
  });
});

describe('groups in the report', () => {
  it('puts a PR whose base is not the default in its own group, and a draft in its own', async () => {
    const s = setup({ merged: [raw(1, { baseRefName: 'next' }), raw(2, { isDraft: true }), raw(3)] });
    await bt(['o/r', '--contract', file('g.yml', CONTRACT)], s);
    const report = s.written.get('stackkora-backtest-o-r.md') ?? '';
    expect(report).toMatch(/\| other-base \| 1 \| 0 \|/);
    expect(report).toMatch(/\| draft \| 1 \| 0 \|/);
    expect(report).toContain('Different base branch: 1 PRs');
  });
});

describe('realDeps.gitIgnores', () => {
  it('answers null, not true, when git cannot tell (a path outside any repository)', () => {
    expect(realDeps().gitIgnores(join(tmpdir(), 'not-in-a-repo', 'x.md'))).toBeNull();
  });
});
