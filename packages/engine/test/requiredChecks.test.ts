import { describe, expect, test } from 'vitest';
import { known, unknownFact, type CheckRun, type WorkflowRun } from '../src/facts.ts';
import { checkRequiredChecks } from '../src/rules/requiredChecks.ts';
import { makeFacts } from './helpers.ts';

const ACTIONS = 15368;
const need = (...names: string[]) => names.map((name) => ({ name, app_id: ACTIONS }));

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
const check = (required: ReturnType<typeof need>, checkRuns: CheckRun[], workflowRuns: WorkflowRun[] = []) =>
  checkRequiredChecks(required, makeFacts({ ci: known({ checkRuns, workflowRuns }) }));

describe('pass', () => {
  test('when every required check succeeded on the latest commit', () => {
    expect(check(need('test', 'lint'), [run('test', 'success'), run('lint', 'success')])).toEqual({
      rule: 'required_checks',
      verdict: 'pass',
      reason: 'All required checks passed: "test", "lint".',
    });
  });
  test.each(['neutral', 'skipped'] as const)('%s counts as passing, as it does for GitHub itself', (conclusion) => {
    expect(check(need('test'), [run('test', conclusion)]).verdict).toBe('pass');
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
    const required = [{ name: 'build', app_id: 1234 }];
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

test('unreadable CI is unknown, never a pass', () => {
  expect(checkRequiredChecks(need('test'), makeFacts({ ci: unknownFact('Could not read the CI results.') }))).toEqual({
    rule: 'required_checks',
    verdict: 'unknown',
    reason: 'Could not read the CI results.',
  });
});
