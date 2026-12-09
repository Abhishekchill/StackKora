import { describe, expect, test } from 'vitest';
import { known, unknownFact, type LinkedIssue, type OtherPr } from '../src/facts.ts';
import { checkCompetingPr } from '../src/rules/competingPr.ts';
import { makeFacts } from './helpers.ts';

const issue = (number: number, extra: Partial<LinkedIssue> = {}): LinkedIssue => ({
  number,
  state: 'open',
  labels: ['accepted'],
  sameRepository: true,
  ...extra,
});
const other = (number: number, closes: number[], state: OtherPr['state'] = 'open'): OtherPr => ({ number, state, closes });
const run = (others: OtherPr[], issues = [issue(1)]) =>
  checkCompetingPr(makeFacts({ number: 7, linkedIssues: known(issues), otherPrs: known(others) }));

describe('no competitor', () => {
  test('passes and says so', () => {
    expect(run([])).toEqual({ rule: 'competing_pr', verdict: 'pass', reason: 'No other open PR closes the same issue.' });
  });
  test('closed and merged PRs do not compete', () => {
    expect(run([other(12, [1], 'closed'), other(13, [1], 'merged')]).verdict).toBe('pass');
  });
  test('this PR itself does not compete with itself', () => {
    expect(run([other(7, [1])]).verdict).toBe('pass');
  });
  test('a PR that closes a different issue does not compete', () => {
    expect(run([other(12, [2, 3])]).verdict).toBe('pass');
  });
  test('an issue from another repository is not matched by its number', () => {
    expect(run([other(12, [5])], [issue(5, { sameRepository: false })]).verdict).toBe('pass');
  });
  test('a PR that closes no issue has no competitors', () => {
    expect(run([other(12, [1])], [])).toEqual({
      rule: 'competing_pr',
      verdict: 'pass',
      reason: 'This PR does not close an issue, so no other PR competes with it.',
    });
  });
});

describe('a competitor', () => {
  test('warns and names it', () => {
    expect(run([other(12, [1])])).toEqual({
      rule: 'competing_pr',
      verdict: 'warn',
      reason:
        'Other open PRs also close an issue this PR closes: #12. This does not block your PR; a maintainer will decide which to review.',
    });
  });
  test('sharing just one of several issues is enough', () => {
    expect(run([other(12, [3, 2])], [issue(1), issue(2)]).verdict).toBe('warn');
  });
  test('names at most three and counts the rest, each PR once', () => {
    const others = [12, 13, 14, 15, 16].map((n) => other(n, [1, 1]));
    expect(run(others).reason).toContain('#12, #13, #14 and 2 more.');
    expect(run([other(12, [1]), other(12, [1])]).reason).toContain(': #12.');
  });
  test('only open PRs are named', () => {
    expect(run([other(12, [1], 'closed'), other(13, [1])]).reason).toContain(': #13.');
  });
});

describe('never a fail, never a pass when it could not look', () => {
  test('unreadable PRs: a warning that says it could not check', () => {
    expect(checkCompetingPr(makeFacts({ otherPrs: unknownFact('Could not list other PRs.') }))).toEqual({
      rule: 'competing_pr',
      verdict: 'warn',
      reason: 'Could not list other PRs. Competing pull requests were not checked.',
    });
  });
  test('unreadable issues: the same', () => {
    expect(checkCompetingPr(makeFacts({ linkedIssues: unknownFact('Could not read issues.') })).verdict).toBe('warn');
  });
  test.each([
    makeFacts({ otherPrs: known([other(12, [1])]), linkedIssues: known([issue(1)]) }),
    makeFacts({ otherPrs: unknownFact('x'), linkedIssues: known([]) }),
    makeFacts({ otherPrs: known([]), linkedIssues: unknownFact('x') }),
  ])('verdict is never "fail"', (facts) => {
    expect(checkCompetingPr(facts).verdict).not.toBe('fail');
  });
});
