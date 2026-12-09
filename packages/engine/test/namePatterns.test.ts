import { describe, expect, test } from 'vitest';
import { parseContract } from '../src/contract.ts';
import { known, type CheckRun, type CommitStatus } from '../src/facts.ts';
import { checkRequiredChecks } from '../src/rules/requiredChecks.ts';
import { makeFacts } from './helpers.ts';

type Check = { name: string; app_id: number | null; status: boolean; creators: string[] | null; when_paths: string[] | null };
const run = (name: string): Check => ({ name, app_id: 15368, status: false, creators: null, when_paths: null });
const stat = (name: string, creators: string[] | null = null): Check => ({ name, app_id: null, status: true, creators, when_paths: null });

let id = 1;
const runOf = (name: string, conclusion: CheckRun['conclusion'] = 'success', extra: Partial<CheckRun> = {}): CheckRun => ({ id: id++, name, appId: 15368, headSha: 'sha-new', status: conclusion === null ? 'in_progress' : 'completed', conclusion, ...extra });
const statusOf = (context: string, state: CommitStatus['state'] = 'success', extra: Partial<CommitStatus> = {}): CommitStatus => ({ id: id++, context, state, headSha: 'sha-new', creator: { login: 'maintainer', isBot: false }, ...extra });

const check = (checks: Check[], runs: CheckRun[], statuses: CommitStatus[] = [], allowSkipped = false) =>
  checkRequiredChecks({ checks, allow_skipped: allowSkipped, when_paths: null }, makeFacts({ ci: known({ checkRuns: runs, workflowRuns: [], statuses }) }));

describe('a check run name with *', () => {
  const P = 'Lint: node-*, ubuntu-latest';

  test('matches a run whose name fits, whatever the version', () => {
    expect(check([run(P)], [runOf('Lint: node-26, ubuntu-latest')]).verdict).toBe('pass');
    expect(check([run(P)], [runOf('Lint: node-24, ubuntu-latest')]).verdict).toBe('pass');
  });

  test('the pass reason names the pattern', () => {
    expect(check([run(P)], [runOf('Lint: node-26, ubuntu-latest')]).reason).toBe(`All required checks passed: "${P}".`);
  });

  test('no run that fits is pending, naming the pattern', () => {
    const r = check([run(P)], [runOf('Lint: node-26, windows-latest')]);
    expect(r.verdict).toBe('pending');
    expect(r.reason).toContain(`"${P}"`);
    expect(r.reason).toContain('No result yet');
  });

  test('the app id still has to match', () => {
    expect(check([run(P)], [runOf('Lint: node-26, ubuntu-latest', 'success', { appId: 999 })]).verdict).toBe('pending');
  });

  test('every different name that fits must pass: a failing one fails the check', () => {
    const r = check([run('test (*)')], [runOf('test (22)'), runOf('test (24)', 'failure')]);
    expect(r.verdict).toBe('fail');
    expect(r.reason).toBe('Required check "test (*)" failed. Fix the problem and push a new commit.');
  });

  test('every different name that fits must pass: all passing is a pass', () => {
    expect(check([run('test (*)')], [runOf('test (22)'), runOf('test (24)')]).verdict).toBe('pass');
  });

  test('a run that is still going keeps the check pending, even if another fitting run passed', () => {
    const r = check([run('test (*)')], [runOf('test (22)'), runOf('test (24)', null)]);
    expect(r.verdict).toBe('pending');
    expect(r.reason).toContain('Still running: "test (*)"');
  });

  test('a skipped one among passing ones is pending unless skipping is allowed', () => {
    const runs = [runOf('test (22)'), runOf('test (24)', 'skipped')];
    expect(check([run('test (*)')], runs).verdict).toBe('pending');
    expect(check([run('test (*)')], runs, [], true).verdict).toBe('pass');
  });

  test('a failure wins over a running one', () => {
    expect(check([run('test (*)')], [runOf('test (22)', null), runOf('test (24)', 'failure')]).verdict).toBe('fail');
  });

  test('for each different name only the latest run counts: a re-run that passed clears an old failure', () => {
    const old = runOf('test (22)', 'failure');
    const rerun = runOf('test (22)');
    expect(check([run('test (*)')], [old, rerun]).verdict).toBe('pass');
    expect(check([run('test (*)')], [rerun, old]).verdict).toBe('pass');
  });

  test('a re-run that failed after an old pass fails', () => {
    expect(check([run('test (*)')], [runOf('test (22)'), runOf('test (22)', 'failure')]).verdict).toBe('fail');
  });

  test('runs for another commit are ignored', () => {
    expect(check([run('test (*)')], [runOf('test (22)', 'success', { headSha: 'sha-old' })]).verdict).toBe('pending');
  });

  test('a failure wins over a run that waits for approval', () => {
    expect(check([run('test (*)')], [runOf('test (22)', 'action_required'), runOf('test (24)', 'failure')]).verdict).toBe('fail');
  });

  test('a run that is still going is reported as running, not as skipped', () => {
    const r = check([run('test (*)')], [runOf('test (22)', 'skipped'), runOf('test (24)', null)]);
    expect(r.reason).toContain('Still running: "test (*)"');
    expect(r.reason).not.toContain('skipped');
  });

  test('an action_required run is waiting for approval', () => {
    expect(check([run('test (*)')], [runOf('test (22)', 'action_required')]).verdict).toBe('approve-ci');
  });

  test('a name without * still matches exactly', () => {
    expect(check([run('Lint')], [runOf('Lint 2')]).verdict).toBe('pending');
  });

  test('one pattern does not use up a run another check needs', () => {
    const r = check([run('a*'), run('ab')], [runOf('ab')]);
    expect(r.verdict).toBe('pass');
  });
});

describe('a commit status name with *', () => {
  test('matches a context that fits, from a trusted creator', () => {
    expect(check([stat('ci/circleci: test_*')], [], [statusOf('ci/circleci: test_unit')]).verdict).toBe('pass');
  });

  test('every different context that fits must succeed', () => {
    expect(check([stat('ci/*')], [], [statusOf('ci/a'), statusOf('ci/b', 'failure')]).verdict).toBe('fail');
    expect(check([stat('ci/*')], [], [statusOf('ci/a'), statusOf('ci/b', 'pending')]).verdict).toBe('pending');
    expect(check([stat('ci/*')], [], [statusOf('ci/a'), statusOf('ci/b')]).verdict).toBe('pass');
  });

  test('the highest id per context wins', () => {
    expect(check([stat('ci/*')], [], [statusOf('ci/a', 'failure'), statusOf('ci/a')]).verdict).toBe('pass');
  });

  test('a creator that is not trusted does not count, and is named', () => {
    const r = check([stat('ci/*')], [], [statusOf('ci/a', 'success', { creator: { login: 'some-bot[bot]', isBot: true } })]);
    expect(r.verdict).toBe('pending');
    expect(r.reason).toContain('some-bot[bot]');
  });

  test('creators still restrict who counts', () => {
    expect(check([stat('ci/*', ['someone-else'])], [], [statusOf('ci/a')]).verdict).toBe('pending');
    expect(check([stat('ci/*', ['maintainer'])], [], [statusOf('ci/a')]).verdict).toBe('pass');
  });

  test('no context that fits is pending', () => {
    expect(check([stat('ci/*')], [], [statusOf('other/a')]).reason).toContain('No status from a trusted creator yet for: "ci/*"');
  });
});

describe('a check name with * in the contract', () => {
  const parse = (name: string) => parseContract({ version: 1, rules: { required_checks: [name] } });

  test('is allowed', () => {
    const parsed = parse('Lint: node-*');
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.contract.rules.required_checks?.checks[0]?.name).toBe('Lint: node-*');
  });

  test('a name that is only stars would match everything and is refused', () => {
    for (const name of ['*', '**', '***']) {
      const parsed = parse(name);
      expect(parsed.ok).toBe(false);
      if (!parsed.ok) expect(parsed.errors.join(' ')).toContain('only "*"');
    }
  });

  test('is allowed in a status check, and with an app id', () => {
    expect(parseContract({ version: 1, rules: { required_checks: [{ name: 'ci/*', status: true }, { name: 'x-*', app_id: 5 }] } }).ok).toBe(true);
  });
});
