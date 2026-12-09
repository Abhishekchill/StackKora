import { describe, expect, test } from 'vitest';
import { parseContract } from '../src/contract.ts';
import { known, unknownFact, type CheckRun, type CommitStatus, type WorkflowRun } from '../src/facts.ts';
import { checkRequiredChecks } from '../src/rules/requiredChecks.ts';
import { makeFacts } from './helpers.ts';

type Check = { name: string; app_id: number | null; status: boolean; creators: string[] | null; when_paths: string[] | null };
const stat = (name: string, creators: string[] | null = null, when_paths: string[] | null = null): Check => ({ name, app_id: null, status: true, creators, when_paths });
const act = (name: string): Check => ({ name, app_id: 15368, status: false, creators: null, when_paths: null });

let nextId = 1;
const status = (context: string, state: CommitStatus['state'], extra: Partial<CommitStatus> = {}): CommitStatus => ({
  id: nextId++,
  context,
  state,
  headSha: 'sha-new',
  creator: { login: 'maintainer', isBot: false },
  ...extra,
});
const runOf = (name: string): CheckRun => ({ id: nextId++, name, appId: 15368, headSha: 'sha-new', status: 'completed', conclusion: 'success' });
const held: WorkflowRun = { name: 'ci', headSha: 'sha-new', status: 'completed', conclusion: 'action_required' };

const check = (checks: Check[], statuses: CommitStatus[] | undefined, checkRuns: CheckRun[] = [], workflowRuns: WorkflowRun[] = []) =>
  checkRequiredChecks(
    { checks, allow_skipped: false, when_paths: null },
    makeFacts({ ci: known(statuses === undefined ? { checkRuns, workflowRuns } : { checkRuns, workflowRuns, statuses }) }),
  );
const X = 'ci/circleci: test_unit';

describe('a status check', () => {
  test('passes when its status is success on the latest commit', () => {
    expect(check([stat(X)], [status(X, 'success')])).toEqual({ rule: 'required_checks', verdict: 'pass', reason: `All required checks passed: "${X}".` });
  });

  test.each(['failure', 'error'] as const)('a %s status fails', (state) => {
    expect(check([stat(X)], [status(X, state)])).toEqual({
      rule: 'required_checks',
      verdict: 'fail',
      reason: `Required check "${X}" failed. Fix the problem and push a new commit.`,
    });
  });

  test('a pending status is still running', () => {
    expect(check([stat(X)], [status(X, 'pending')])).toEqual({
      rule: 'required_checks',
      verdict: 'pending',
      reason: `Still running: "${X}". Wait for the checks to finish.`,
    });
  });

  test('no status yet is pending, said in words about statuses', () => {
    expect(check([stat(X)], [status('other', 'success')])).toEqual({
      rule: 'required_checks',
      verdict: 'pending',
      reason: `No status from a trusted creator yet for: "${X}". If checks never start, push a new commit or ask a maintainer.`,
    });
  });

  test('the highest id is the current state, whatever the order of the list', () => {
    const early = status(X, 'failure');
    const late = status(X, 'success');
    expect(check([stat(X)], [late, early]).verdict).toBe('pass');
    expect(check([stat(X)], [early, late]).verdict).toBe('pass');
    const worse = status(X, 'failure');
    expect(check([stat(X)], [early, late, worse]).verdict).toBe('fail');
  });

  test('only the latest commit counts', () => {
    expect(check([stat(X)], [status(X, 'success', { headSha: 'sha-old' })]).verdict).toBe('pending');
  });

  test('the name must match exactly', () => {
    expect(check([stat(X)], [status(X.toUpperCase(), 'success'), status(`${X} `, 'success')]).verdict).toBe('pending');
  });

  test('a check run with the same name never satisfies a status check, and a status never satisfies a check run', () => {
    expect(check([stat(X)], [], [runOf(X)]).verdict).toBe('pending');
    expect(check([act(X)], [status(X, 'success')], []).verdict).toBe('pending');
  });

  test('without any list of statuses it is unknown, never a pass', () => {
    const outcome = check([stat(X)], undefined);
    expect(outcome.verdict).toBe('unknown');
    expect(outcome.reason).toMatch(/statuses were not read/i);
  });

  test('a known CI fact with no statuses and no status check needed is not affected', () => {
    expect(check([act('test')], undefined, [runOf('test')]).verdict).toBe('pass');
  });

  test('a held workflow does not make a missing status "approve CI": only check runs wait for approval', () => {
    expect(check([stat(X)], [], [], [held]).verdict).toBe('pending');
    expect(check([stat(X), act('test')], [], [], [held]).verdict).toBe('approve-ci');
  });

  test('mixed checks: every one must pass, and each kind is matched in its own way', () => {
    expect(check([stat(X), act('test')], [status(X, 'success')], [runOf('test')]).reason).toBe(`All required checks passed: "${X}", "test".`);
    expect(check([stat(X), act('test')], [status(X, 'failure')], [runOf('test')]).verdict).toBe('fail');
  });
});

describe('who may create a status', () => {
  const bot = { login: 'github-actions[bot]', isBot: true };

  test('by default a User is trusted and a Bot is not', () => {
    expect(check([stat(X)], [status(X, 'success', { creator: bot })]).verdict).toBe('pending');
  });

  test('an ignored status is said, with its creator quoted', () => {
    const outcome = check([stat(X)], [status(X, 'success', { creator: bot })]);
    expect(outcome.reason).toBe(
      `No status from a trusted creator yet for: "${X}". Ignored statuses with that name from "github-actions[bot]". If checks never start, push a new commit or ask a maintainer.`,
    );
  });

  test('a deleted creator is not trusted', () => {
    expect(check([stat(X)], [status(X, 'success', { creator: null })]).verdict).toBe('pending');
  });

  test('a faked success from a bot after a real failure does not hide the failure', () => {
    expect(check([stat(X)], [status(X, 'failure'), status(X, 'success', { creator: bot })]).verdict).toBe('fail');
  });

  test('a faked success from a bot after a real pending does not finish the check', () => {
    expect(check([stat(X)], [status(X, 'pending'), status(X, 'success', { creator: bot })]).verdict).toBe('pending');
  });

  test('with creators listed, only those count, whatever their type, and capitals do not matter', () => {
    const argos = stat('argos', ['Argos-CI[bot]']);
    expect(check([argos], [status('argos', 'success', { creator: { login: 'argos-ci[bot]', isBot: true } })]).verdict).toBe('pass');
    expect(check([argos], [status('argos', 'success', { creator: { login: 'someone', isBot: false } })]).verdict).toBe('pending');
    expect(check([argos], [status('argos', 'success', { creator: null })]).verdict).toBe('pending');
  });

  test('says at most three ignored creators', () => {
    const many = ['a', 'b', 'c', 'd'].map((login) => status(X, 'success', { creator: { login, isBot: true } }));
    expect(check([stat(X)], many).reason).toContain('"a", "b", "c" and 1 more');
  });
});

describe('path rules still apply to status checks', () => {
  test('a status check with when_paths is not required for other paths', () => {
    const outcome = checkRequiredChecks(
      { checks: [stat(X, null, ['lib/**'])], allow_skipped: false, when_paths: null },
      makeFacts({ changedFiles: known(['docs/a.md']), ci: known({ checkRuns: [], workflowRuns: [], statuses: [] }) }),
    );
    expect(outcome.reason).toBe('No required check applies to the files this PR changes.');
  });

  test('an unknown CI fact is unknown', () => {
    const outcome = checkRequiredChecks({ checks: [stat(X)], allow_skipped: false, when_paths: null }, makeFacts({ ci: unknownFact('CI unreadable.') }));
    expect(outcome).toEqual({ rule: 'required_checks', verdict: 'unknown', reason: 'CI unreadable.' });
  });
});

describe('status checks in the contract', () => {
  const parse = (checks: unknown) => parseContract({ version: 1, rules: { required_checks: { checks } } });
  const checksOf = (checks: unknown) => {
    const parsed = parse(checks);
    if (!parsed.ok) throw new Error(parsed.errors.join('; '));
    return parsed.contract.rules.required_checks?.checks;
  };
  const errorsOf = (checks: unknown) => {
    const parsed = parse(checks);
    return parsed.ok ? [] : parsed.errors;
  };

  test('a status check has no app id', () => {
    expect(checksOf([{ name: X, status: true }])).toEqual([{ name: X, app_id: null, status: true, creators: null, when_paths: null }]);
  });

  test('a check run keeps its defaults', () => {
    expect(checksOf(['test', { name: 'lint', app_id: 5 }])).toEqual([
      { name: 'test', app_id: 15368, status: false, creators: null, when_paths: null },
      { name: 'lint', app_id: 5, status: false, creators: null, when_paths: null },
    ]);
  });

  test('creators and when_paths can be set on a status check', () => {
    expect(checksOf([{ name: 'argos', status: true, creators: ['argos-ci[bot]'], when_paths: ['lib/**'] }])?.[0]).toMatchObject({ creators: ['argos-ci[bot]'], when_paths: ['lib/**'] });
  });

  test('a status check with an app id is an error', () => {
    expect(errorsOf([{ name: X, status: true, app_id: 15368 }])).toEqual(['rules.required_checks.checks.0: a status check ("status: true") has no "app_id".']);
  });

  test('creators without status is an error, and so is a null app id without status', () => {
    expect(errorsOf([{ name: 'test', creators: ['bob'] }])).toEqual(['rules.required_checks.checks.0: "creators" can only be set on a status check ("status: true").']);
    expect(errorsOf([{ name: 'test', app_id: null }])).toEqual(['rules.required_checks.checks.0: a check run needs an "app_id" (or set "status: true" for a commit status).']);
  });

  test('creators must be a non-empty list of user names', () => {
    expect(errorsOf([{ name: X, status: true, creators: [] }])[0]).toContain('creators');
    expect(errorsOf([{ name: X, status: true, creators: ['not a name'] }])[0]).toContain('creators');
    expect(errorsOf([{ name: X, status: 'yes' }])[0]).toContain('status');
    expect(errorsOf([{ name: X, status: true, creators: Array.from({ length: 21 }, (_, i) => `user${i}`) }])).toEqual(['rules.required_checks.checks.0.creators: has at most 20 user names.']);
  });
});
