import { describe, expect, test } from 'vitest';
import { parseContract } from '../src/contract.ts';
import { known, unknownFact } from '../src/facts.ts';
import { RULE_NAMES, allowsReady, needs, result, type Verdict } from '../src/result.ts';

describe('rule names', () => {
  test('are exactly the rules in the contract, in the documented order', () => {
    const parsed = parseContract({ version: 1 });
    if (!parsed.ok) throw new Error('contract should be valid');
    expect(RULE_NAMES).toEqual([
      'accepted_issue', 'size', 'protected_paths', 'required_checks', 'tests_changed', 'ai_disclosure', 'competing_pr',
    ]);
    expect([...RULE_NAMES].sort()).toEqual(Object.keys(parsed.contract.rules).sort());
  });
});

describe('result', () => {
  test('holds the rule, the verdict and a reason', () => {
    expect(result('size', 'fail', 'This PR changes 31 files; the limit is 20.')).toEqual({
      rule: 'size',
      verdict: 'fail',
      reason: 'This PR changes 31 files; the limit is 20.',
    });
  });

  test('a result without a reason is a mistake in our own code', () => {
    expect(() => result('size', 'fail', '')).toThrow('reason');
    expect(() => result('size', 'pass', '  ')).toThrow('reason');
  });
});

describe('allowsReady: what may reach the ready list', () => {
  const cases: [Verdict, boolean][] = [
    ['pass', true],
    ['warn', true],
    ['fail', false],
    ['unknown', false], // missing information is never a pass
    ['pending', false], // CI still running or unreadable is never a pass
    ['approve-ci', false], // a maintainer must approve CI first
  ];
  test.each(cases)('%s -> %s', (verdict, allowed) => {
    expect(allowsReady(verdict)).toBe(allowed);
  });
});

describe('needs', () => {
  test('passes the known values to the rule', () => {
    const outcome = needs('size', { files: known(3), paths: known(['a', 'b']) }, ({ files, paths }) =>
      result('size', 'pass', `${files} files, ${paths.length} paths`),
    );
    expect(outcome).toEqual({ rule: 'size', verdict: 'pass', reason: '3 files, 2 paths' });
  });

  test('values that are falsy but known still reach the rule', () => {
    const outcome = needs('size', { n: known(0), s: known('') }, ({ n, s }) => result('size', 'pass', `${n}|${s}|`));
    expect(outcome.verdict).toBe('pass');
  });

  test('an unknown fact gives "unknown" with its reason, and the rule is not run', () => {
    let ran = false;
    const outcome = needs('protected_paths', { files: unknownFact('Could not read the changed files.') }, () => {
      ran = true;
      return result('protected_paths', 'pass', 'ok');
    });
    expect(ran).toBe(false);
    expect(outcome).toEqual({ rule: 'protected_paths', verdict: 'unknown', reason: 'Could not read the changed files.' });
    expect(allowsReady(outcome.verdict)).toBe(false);
  });

  test('when several facts are unknown, every reason is reported', () => {
    const outcome = needs(
      'accepted_issue',
      { issues: unknownFact('Could not read linked issues.'), other: known(1), ci: unknownFact('Could not read CI.') },
      () => result('accepted_issue', 'pass', 'ok'),
    );
    expect(outcome.reason).toBe('Could not read linked issues. Could not read CI.');
  });

  test('with no facts it simply runs the rule', () => {
    expect(needs('competing_pr', {}, () => result('competing_pr', 'pass', 'ok')).verdict).toBe('pass');
  });
});
