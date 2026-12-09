import { describe, expect, test } from 'vitest';
import { known, unknownFact, type CheckRun, type WorkflowRun } from '../src/facts.ts';
import { checkRequiredChecks } from '../src/rules/requiredChecks.ts';
import { makeFacts } from './helpers.ts';

const ACTIONS = 15368;
const need = (...names: string[]) =>
  names.map((name) => ({ name, app_id: ACTIONS as number | null, status: false, creators: null as string[] | null, when_paths: null as string[] | null }));

let nextId = 1;
const run = (name: string, conclusion: CheckRun['conclusion'], extra: Partial<CheckRun> = {}): CheckRun => ({
  id: nextId++,
  name,
  appId: ACTIONS,
  headSha: 'sha-new',
  status: conclusion === null ? 'in_progress' : 'completed',
  conclusion,
  ...extra,
});
const held = (extra: Partial<WorkflowRun> = {}): WorkflowRun => ({
  name: 'ci',
  headSha: 'sha-new',
  status: 'completed',
  conclusion: 'action_required',
  ...extra,
});
const check = (
  checks: ReturnType<typeof need>,
  checkRuns: CheckRun[],
  workflowRuns: WorkflowRun[] = [],
  allow_skipped = false,
) => checkRequiredChecks({ checks, allow_skipped, when_paths: null }, makeFacts({ ci: known({ checkRuns, workflowRuns }) }));

describe('pass', () => {
  test('when every required check succeeded on the latest commit', () => {
    expect(check(need('test', 'lint'), [run('test', 'success'), run('lint', 'success')])).toEqual({
      rule: 'required_checks',
      verdict: 'pass',
      reason: 'All required checks passed: "test", "lint".',
    });
  });
  test('neutral counts as passing, as it does for GitHub itself', () => {
    expect(check(need('test'), [run('test', 'neutral')]).verdict).toBe('pass');
  });
  test('with no required checks, even a held workflow does not matter', () => {
    expect(check([], [], [held()])).toEqual({ rule: 'required_checks', verdict: 'pass', reason: 'No checks are required.' });
  });
  test('names at most three', () => {
    const names = ['a', 'b', 'c', 'd', 'e'];
    expect(check(need(...names), names.map((n) => run(n, 'success'))).reason).toBe(
      'All required checks passed: "a", "b", "c" and 2 more.',
    );
  });
  test('a held workflow for something else does not matter once the required checks passed', () => {
    expect(check(need('test'), [run('test', 'success')], [held()]).verdict).toBe('pass');
  });
});

describe('only the latest commit counts', () => {
  test('a pass on an older commit is not a pass', () => {
    const outcome = check(need('test'), [run('test', 'success', { headSha: 'sha-old' })]);
    expect(outcome.verdict).toBe('pending');
  });
  test('a failure on an older commit does not count against the PR either', () => {
    expect(check(need('test'), [run('test', 'failure', { headSha: 'sha-old' }), run('test', 'success')]).verdict).toBe('pass');
  });
  test('a held workflow on an older commit is not a hold', () => {
    const outcome = check(need('test'), [], [held({ headSha: 'sha-old' })]);
    expect(outcome.verdict).toBe('pending');
  });
});

describe('matching', () => {
  test('a check with the right name from the wrong app does not count', () => {
    const outcome = check(need('test'), [run('test', 'success', { appId: 999 })]);
    expect(outcome.verdict).toBe('pending');
  });
  test('another CI app is matched by its app id', () => {
    const required = [{ name: 'build', app_id: 1234, status: false, creators: null, when_paths: null }];
    expect(check(required, [run('build', 'success', { appId: 1234 })]).verdict).toBe('pass');
    expect(check(required, [run('build', 'success')]).verdict).toBe('pending');
  });
  test('names must match exactly', () => {
    expect(check(need('test'), [run('Test', 'success'), run('test ', 'success')]).verdict).toBe('pending');
  });
  test('when a check re-ran, the latest result counts: failure then success passes', () => {
    expect(check(need('test'), [run('test', 'failure'), run('test', 'success')]).verdict).toBe('pass');
  });
  test('when a check re-ran, the latest result counts: success then failure fails', () => {
    expect(check(need('test'), [run('test', 'success'), run('test', 'failure')]).verdict).toBe('fail');
  });
  test('the latest is decided by id, not by the order of the list', () => {
    const late = run('test', 'success');
    const early = { ...run('test', 'failure'), id: late.id - 1 };
    expect(check(need('test'), [late, early]).verdict).toBe('pass');
    expect(check(need('test'), [early, late]).verdict).toBe('pass');
  });
});

describe('fail', () => {
  test.each(['failure', 'cancelled', 'timed_out', 'stale'] as const)('%s fails', (conclusion) => {
    expect(check(need('test'), [run('test', conclusion)])).toEqual({
      rule: 'required_checks',
      verdict: 'fail',
      reason: 'Required check "test" failed. Fix the problem and push a new commit.',
    });
  });
  test('names every failed check', () => {
    expect(check(need('test', 'lint', 'build'), [run('test', 'failure'), run('lint', 'success'), run('build', 'failure')]).reason).toBe(
      'Required checks failed: "test", "build". Fix the problems and push a new commit.',
    );
  });
  test('a failure beats a hold: the author has something to fix', () => {
    expect(check(need('test', 'lint'), [run('test', 'failure')], [held()]).verdict).toBe('fail');
  });
});

describe('approve-ci', () => {
  test('a held workflow with nothing run yet is approve-ci, never a failure', () => {
    expect(check(need('test'), [], [held()])).toEqual({
      rule: 'required_checks',
      verdict: 'approve-ci',
      reason:
        'GitHub is holding this PR\'s CI until a maintainer approves the run, so "test" has not started. Nothing is needed from you.',
    });
  });
  test('says "have" for several checks', () => {
    expect(check(need('test', 'lint'), [], [held()]).reason).toContain('so "test", "lint" have not started');
  });
  test('only a finished run that is waiting for action counts as held', () => {
    expect(check(need('test'), [], [held({ status: 'queued', conclusion: null })]).verdict).toBe('pending');
    expect(check(need('test'), [], [held({ conclusion: 'success' })]).verdict).toBe('pending');
  });
  test('a check that is running is not held, even if another workflow is', () => {
    expect(check(need('test'), [run('test', null)], [held()]).verdict).toBe('pending');
  });
  test('some checks have run and one is missing while a workflow is held', () => {
    const outcome = check(need('test', 'lint'), [run('test', 'success')], [held()]);
    expect(outcome.verdict).toBe('approve-ci');
    expect(outcome.reason).toContain('so "lint" has not started');
  });
  test('a check run that itself waits for someone to act is also approve-ci', () => {
    expect(check(need('test'), [run('test', 'action_required')]).verdict).toBe('approve-ci');
  });
});

describe('pending, never a pass', () => {
  test('a check that has not finished', () => {
    expect(check(need('test'), [run('test', null)])).toEqual({
      rule: 'required_checks',
      verdict: 'pending',
      reason: 'Still running: "test". Wait for the checks to finish.',
    });
  });
  test('a queued check', () => {
    expect(check(need('test'), [run('test', null, { status: 'queued' })]).verdict).toBe('pending');
  });
  test('no runs and no hold: a clear reason, not a pass', () => {
    expect(check(need('test'), [])).toEqual({
      rule: 'required_checks',
      verdict: 'pending',
      reason:
        'No result yet from the expected CI app on the latest commit for: "test". If checks never start, push a new commit or ask a maintainer.',
    });
  });
  test('one running and one missing: both are said', () => {
    expect(check(need('test', 'lint'), [run('test', null)]).reason).toBe(
      'No result yet from the expected CI app on the latest commit for: "lint". Still running: "test". If checks never start, push a new commit or ask a maintainer. Wait for the checks to finish.',
    );
  });
  test('a finished run with no conclusion is not a pass', () => {
    expect(check(need('test'), [run('test', null, { status: 'completed' })]).verdict).toBe('pending');
  });
});

describe('skipped checks', () => {
  test('a skipped required check did not run, so it is pending, not a pass', () => {
    expect(check(need('test'), [run('test', 'skipped')])).toEqual({
      rule: 'required_checks',
      verdict: 'pending',
      reason: 'The required check "test" was skipped, so it didn\'t run. Ask a maintainer if it should be allowed to skip.',
    });
  });
  test('several skipped checks', () => {
    expect(check(need('test', 'lint'), [run('test', 'skipped'), run('lint', 'skipped')]).reason).toBe(
      'The required checks "test", "lint" were skipped, so they didn\'t run. Ask a maintainer if they should be allowed to skip.',
    );
  });
  test('allow_skipped makes a skipped check count as passing', () => {
    expect(check(need('test'), [run('test', 'skipped')], [], true)).toEqual({
      rule: 'required_checks',
      verdict: 'pass',
      reason: 'All required checks passed: "test".',
    });
  });
  test('allow_skipped does not excuse a missing, running or failed check', () => {
    expect(check(need('test', 'lint'), [run('test', 'skipped')], [], true).verdict).toBe('pending');
    expect(check(need('test', 'lint'), [run('test', 'skipped'), run('lint', null)], [], true).verdict).toBe('pending');
    expect(check(need('test', 'lint'), [run('test', 'skipped'), run('lint', 'failure')], [], true).verdict).toBe('fail');
  });
  test('the latest result decides: skipped then success passes, success then skipped is pending', () => {
    expect(check(need('test'), [run('test', 'skipped'), run('test', 'success')]).verdict).toBe('pass');
    expect(check(need('test'), [run('test', 'success'), run('test', 'skipped')]).verdict).toBe('pending');
  });
  test('a failure still outranks a skipped check', () => {
    expect(check(need('test', 'lint'), [run('test', 'skipped'), run('lint', 'failure')]).verdict).toBe('fail');
  });
  test('skipped is said alongside missing and running checks', () => {
    expect(check(need('a', 'b', 'c'), [run('a', 'skipped'), run('b', null)]).reason).toBe(
      'No result yet from the expected CI app on the latest commit for: "c". The required check "a" was skipped, so it didn\'t run. Ask a maintainer if it should be allowed to skip. Still running: "b". If checks never start, push a new commit or ask a maintainer. Wait for the checks to finish.',
    );
  });
});

test('unreadable CI is unknown, never a pass', () => {
  expect(
    checkRequiredChecks({ checks: need('test'), allow_skipped: false, when_paths: null }, makeFacts({ ci: unknownFact('Could not read the CI results.') })),
  ).toEqual({
    rule: 'required_checks',
    verdict: 'unknown',
    reason: 'Could not read the CI results.',
  });
});

describe('when_paths: a check is required only when the PR touches those paths', () => {
  const unit = { name: 'test-unit', app_id: ACTIONS as number | null, status: false, creators: null as string[] | null, when_paths: ['lib/**', 'test/**'] as string[] | null };
  const title = { name: 'title', app_id: ACTIONS as number | null, status: false, creators: null as string[] | null, when_paths: null as string[] | null };
  const go = (checks: (typeof unit)[], files: ReturnType<typeof known<string[]>> | ReturnType<typeof unknownFact>, ci = known({ checkRuns: [] as CheckRun[], workflowRuns: [] as WorkflowRun[] }), rule: string[] | null = null) =>
    checkRequiredChecks({ checks, allow_skipped: false, when_paths: rule }, makeFacts({ changedFiles: files as never, ci }));

  test('a docs-only PR does not need the path-filtered check, and needs no CI facts at all', () => {
    expect(go([unit], known(['docs/a.md']), unknownFact('CI expired.'))).toEqual({
      rule: 'required_checks',
      verdict: 'pass',
      reason: 'No required check applies to the files this PR changes.',
    });
  });

  test('a PR that touches the paths needs the check (missing means pending, as before)', () => {
    const outcome = go([unit], known(['lib/route.js']));
    expect(outcome.verdict).toBe('pending');
    expect(outcome.reason).toContain('"test-unit"');
  });

  test('only the applicable checks are required; a passing set passes and names only them', () => {
    const outcome = go([unit, title], known(['docs/a.md']), known({ checkRuns: [run('title', 'success')], workflowRuns: [] }));
    expect(outcome).toEqual({ rule: 'required_checks', verdict: 'pass', reason: 'All required checks passed: "title".' });
  });

  test('a failing applicable check still fails', () => {
    expect(go([unit], known(['test/a.js']), known({ checkRuns: [run('test-unit', 'failure')], workflowRuns: [] })).verdict).toBe('fail');
  });

  test('the rule-level when_paths applies to checks that set none; a check\'s own list wins', () => {
    expect(go([title], known(['docs/a.md']), known({ checkRuns: [], workflowRuns: [] }), ['lib/**']).verdict).toBe('pass');
    expect(go([title], known(['lib/a.js']), known({ checkRuns: [], workflowRuns: [] }), ['lib/**']).verdict).toBe('pending');
    const own = { ...unit, when_paths: ['docs/**'] as string[] | null };
    expect(go([own], known(['docs/a.md']), known({ checkRuns: [], workflowRuns: [] }), ['lib/**']).verdict).toBe('pending');
  });

  test('"**" makes a check required for every PR that changes anything', () => {
    const always = { ...unit, when_paths: ['**'] as string[] | null };
    expect(go([always], known(['x']), known({ checkRuns: [], workflowRuns: [] })).verdict).toBe('pending');
  });

  test('an unknown file list is unknown (we cannot tell whether the check applies), only if paths are used', () => {
    const files = unknownFact('Could not read the changed files.');
    expect(go([unit], files)).toEqual({ rule: 'required_checks', verdict: 'unknown', reason: 'Could not read the changed files.' });
    expect(go([title], files, known({ checkRuns: [run('title', 'success')], workflowRuns: [] })).verdict).toBe('pass');
  });

  test('a PR with no changed files needs no path-filtered check', () => {
    expect(go([unit], known([])).verdict).toBe('pass');
  });

  test('a held fork PR is approve-ci only for checks that apply', () => {
    expect(go([unit], known(['docs/a.md']), known({ checkRuns: [], workflowRuns: [held()] })).verdict).toBe('pass');
    expect(go([unit], known(['lib/a.js']), known({ checkRuns: [], workflowRuns: [held()] })).verdict).toBe('approve-ci');
  });
});
