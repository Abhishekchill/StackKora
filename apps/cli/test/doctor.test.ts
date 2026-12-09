import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Client } from '@stackkora/github';
import { GitHubError } from '@stackkora/github';
import { afterAll, describe, expect, it } from 'vitest';
import type { Deps } from '../src/backtest.ts';
import { DOCTOR_USAGE } from '../src/doctor.ts';
import { main, run } from '../src/index.ts';

const TOKEN = 'ghp_CANARYCANARYCANARYCANARYCANARY123456';
const SHA = 'b'.repeat(40);
const REPO = '/repos/o/r';

// Created when the file loads, because describe blocks that write files run before beforeAll.
const dir = mkdtempSync(join(tmpdir(), 'stackkora-doctor-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const file = (name: string, text: string) => {
  const path = join(dir, name);
  writeFileSync(path, text);
  return path;
};

const GOOD = 'version: 1\nrules:\n  accepted_issue: off\n  protected_paths: off\n  required_checks:\n    - Lint\n';
const BAD = 'version: 1\nrules:\n  accepted_issue: off\n  protected_paths: off\n  required_checks:\n    - { name: ha-bot, app_id: 97978 }\n';

type World = { runs?: unknown[]; statuses?: unknown[]; isPrivate?: boolean; fail?: GitHubError; labels?: string[]; files?: string[] };
function setup(world: World = {}) {
  const calls: string[] = [];
  let made = 0;
  let tokenSeen: string | null = null;
  const client = {
    get: async (path: string) => {
      calls.push(path);
      if (world.fail) throw world.fail;
      if (path === REPO) return { private: world.isPrivate ?? false, default_branch: 'main' };
      if (path.startsWith(`${REPO}/pulls?`)) return [{ number: 1, head: { sha: SHA } }];
      if (path.includes('/files')) return [{ filename: 'src/a.ts' }];
      if (path.includes('/check-runs')) return { total_count: (world.runs ?? []).length, check_runs: world.runs ?? [] };
      if (path.includes('/statuses')) return world.statuses ?? [];
      if (path.includes('/labels')) return (world.labels ?? []).map((name) => ({ name }));
      if (path.includes('/git/trees/')) return { truncated: false, tree: (world.files ?? ['src/a.ts']).map((p) => ({ path: p, type: 'blob' })) };
      throw new Error(`unexpected ${path}`);
    },
    graphql: async () => {
      throw new Error('doctor must not use GraphQL');
    },
  };
  const deps: Deps = {
    env: { GITHUB_TOKEN: TOKEN },
    now: () => new Date('2026-12-09T12:00:00Z'),
    home: join(dir, 'home'),
    gh: () => null,
    makeClient: (token) => {
      made++;
      tokenSeen = token;
      return client as unknown as Client;
    },
    exists: () => false,
    gitIgnores: () => true,
    writeReport: () => {
      throw new Error('doctor writes no files');
    },
  };
  return { deps, calls, made: () => made, token: () => tokenSeen };
}

async function doctor(args: string[], s = setup(), env?: Record<string, string | undefined>) {
  const out: string[] = [];
  const err: string[] = [];
  const deps = env ? { ...s.deps, env } : s.deps;
  const code = await main(['doctor', ...args], { out: (l) => out.push(l), err: (l) => err.push(l) }, deps);
  return { code, out, err, text: out.join('\n'), s };
}

const lintRun = { id: 5, name: 'Lint', status: 'completed', conclusion: 'success', app: { id: 15368 } };

describe('bad usage never touches the network', () => {
  const contract = file('c.yml', GOOD);
  it.each([
    [[], /owner\/repo/],
    [['nope'], /owner\/repo/],
    [['o/r'], /--contract/],
    [['o/r', '--contract'], /needs a value/],
    [['o/r', '--contract', contract, '--wat'], /Unknown option/],
    [['o/r', '--contract', contract, '--limit', '5'], /Unknown option/],
    [['a b/r', '--contract', contract], /owner\/repo/],
    [['o/r', 'extra', '--contract', contract], /one repository/],
    [['o/r', '--contract', join(dir, 'missing.yml')], /Cannot read/],
  ] as const)('%j', async (args, message) => {
    const r = await doctor([...args]);
    expect(r.code).toBe(2);
    expect(r.err.join('\n')).toMatch(message);
    expect(r.s.made()).toBe(0);
  });

  it('an invalid contract exits 1, lists the problems, and asks GitHub nothing', async () => {
    const r = await doctor(['o/r', '--contract', file('bad.yml', 'version: 1\nmode: watch\n')]);
    expect(r.code).toBe(1);
    expect(r.err.join('\n')).toContain('is not valid');
    expect(r.s.made()).toBe(0);
  });

  it('--help prints the usage and exits 0', async () => {
    const r = await doctor(['--help']);
    expect(r.code).toBe(0);
    expect(r.out).toEqual(DOCTOR_USAGE);
  });

  it('is listed in the main usage', () => {
    const out: string[] = [];
    expect(run(['--help'], { out: (l) => out.push(l), err: () => undefined })).toBe(0);
    expect(out.join('\n')).toContain('stackkora doctor');
  });

  it('run() alone, which cannot reach GitHub, says doctor needs main()', () => {
    const err: string[] = [];
    expect(run(['doctor'], { out: () => undefined, err: (l) => err.push(l) })).toBe(2);
    expect(err.join('\n')).toMatch(/main\(\)/);
  });
});

describe('a contract that fits', () => {
  it('exits 0 and reports each check as ok, then a summary', async () => {
    const r = await doctor(['o/r', '--contract', file('good.yml', GOOD)], setup({ runs: [lintRun] }));
    expect(r.code).toBe(0);
    expect(r.text).toContain('[ok]');
    expect(r.text).not.toContain('[PROBLEM]');
    expect(r.text).toMatch(/0 problems/);
    expect(r.text).toContain('Read 1 recent PR');
    expect(r.text).not.toContain('Labels');
    expect(r.text).not.toContain('Paths');
    expect(r.text).not.toContain('not a pass');
  });

  it('only reads: GET requests under the repository, never GraphQL', async () => {
    const r = await doctor(['o/r', '--contract', file('good.yml', GOOD)], setup({ runs: [lintRun] }));
    expect(r.s.calls.every((c) => c.startsWith(REPO))).toBe(true);
  });

  it('never prints the token', async () => {
    const r = await doctor(['o/r', '--contract', file('good.yml', GOOD)], setup({ runs: [lintRun] }));
    expect(r.out.join('\n') + r.err.join('\n')).not.toContain(TOKEN);
    expect(r.s.token()).toBe(TOKEN);
  });
});

describe('a contract with a mistake', () => {
  it('a check that is really a commit status: exits 1 and prints the exact fix', async () => {
    const s = setup({ runs: [lintRun], statuses: [{ context: 'ha-bot', creator: { login: 'home-assistant[bot]', type: 'Bot' } }] });
    const r = await doctor(['o/r', '--contract', file('bad2.yml', BAD)], s);
    expect(r.code).toBe(1);
    expect(r.text).toContain('[PROBLEM]');
    expect(r.text).toContain('Fix:');
    expect(r.text).toContain('{ name: "ha-bot", status: true, creators: ["home-assistant[bot]"] }');
    expect(r.text).toMatch(/1 problem\b/);
  });

  it('prints the area headings that have something to say', async () => {
    const r = await doctor(['o/r', '--contract', file('bad3.yml', 'version: 1\nrules:\n  protected_paths: [lib/**]\n  accepted_issue:\n    label: nope\n  required_checks:\n    - Lint\n')], setup({ runs: [lintRun], labels: ['bug'] }));
    expect(r.code).toBe(1);
    expect(r.text).toContain('Required checks');
    expect(r.text).toContain('Labels');
    expect(r.text).toContain('Paths');
    expect(r.text).toMatch(/2 problems/);
  });

  it('a contract with nothing to check says so, and exits 0', async () => {
    const r = await doctor(['o/r', '--contract', file('none.yml', 'version: 1\nrules:\n  accepted_issue: off\n  protected_paths: off\n')]);
    expect(r.code).toBe(0);
    expect(r.text).toMatch(/nothing to check/i);
  });

  it('unknown findings are listed and counted, and do not make the exit code 1', async () => {
    const r = await doctor(['o/r', '--contract', file('good2.yml', GOOD)], setup({ runs: [], statuses: [] }));
    expect(r.code).toBe(0);
    expect(r.text).toContain('[unknown]');
    expect(r.text).toMatch(/1 could not be checked/);
  });

  it('a PR whose CI could not be read is named, not silently dropped', async () => {
    const s = setup({ runs: [lintRun] });
    const original = s.deps.makeClient;
    s.deps.makeClient = (token, cacheDir) => {
      const c = original(token, cacheDir) as unknown as { get: (p: string) => Promise<unknown> };
      const get = c.get;
      c.get = async (p: string) => (p.includes('/check-runs') ? { total_count: 900, check_runs: [] } : get(p));
      return c as unknown as Client;
    };
    const r = await doctor(['o/r', '--contract', file('good3.yml', GOOD)], s);
    expect(r.text).toMatch(/#1 was set aside/);
  });

  it('control characters in names from GitHub never reach the terminal', async () => {
    const s = setup({ runs: [{ ...lintRun, name: 'Lint\u001b[2J (x)' }, { ...lintRun, id: 9, name: 'Other' }] });
    const r = await doctor(['o/r', '--contract', file('esc.yml', 'version: 1\nrules:\n  accepted_issue: off\n  protected_paths: off\n  required_checks:\n    - lint\n')], s);
    expect(r.text).not.toContain('\u001b');
  });
});

describe('advice', () => {
  const VERSIONED = 'version: 1\nrules:\n  accepted_issue: off\n  protected_paths: off\n  required_checks:\n    - "Lint: node-26"\n';

  it('a versioned name is advice with the exact pattern: exit 0, and counted apart from problems', async () => {
    const r = await doctor(['o/r', '--contract', file('v.yml', VERSIONED)], setup({ runs: [{ ...lintRun, name: 'Lint: node-26' }] }));
    expect(r.code).toBe(0);
    expect(r.text).toContain('[advice]');
    expect(r.text).toContain('Fix: Write it as "Lint: node-*"');
    expect(r.text).toMatch(/0 problems, 0 could not be checked, 1 advice, 1 ok/);
  });

  it('no advice is counted as 0', async () => {
    const r = await doctor(['o/r', '--contract', file('nv.yml', GOOD)], setup({ runs: [lintRun] }));
    expect(r.text).toMatch(/0 advice/);
    expect(r.text).not.toContain('[advice]');
  });
});

describe('failures', () => {
  it('a private repository is refused with exit 2', async () => {
    const r = await doctor(['o/r', '--contract', file('p.yml', GOOD)], setup({ isPrivate: true }));
    expect(r.code).toBe(2);
    expect(r.err.join('\n')).toMatch(/public/);
  });

  it('a GitHub error exits 2 with its message and no token', async () => {
    const r = await doctor(['o/r', '--contract', file('f.yml', GOOD)], setup({ fail: new GitHubError(`GitHub answered 502 for /repos/o/r ${'x'}`, 502) }));
    expect(r.code).toBe(2);
    expect(r.err.join('\n')).toContain('502');
    expect(r.err.join('\n')).not.toContain(TOKEN);
  });

  it('no token: exits 2 with the usual message, before any request', async () => {
    const s = setup();
    const r = await doctor(['o/r', '--contract', file('t.yml', GOOD)], s, {});
    expect(r.code).toBe(2);
    expect(r.err.join('\n')).toMatch(/token/i);
    expect(s.calls).toEqual([]);
  });
});
