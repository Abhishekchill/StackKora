import { describe, expect, test } from 'vitest';
import { known, unknownFact, type LinkedIssue } from '../src/facts.ts';
import { checkAcceptedIssue } from '../src/rules/acceptedIssue.ts';
import { makeFacts } from './helpers.ts';

const settings = { label: 'accepted', required_when: null };
const issue = (number: number, extra: Partial<LinkedIssue> = {}): LinkedIssue => ({
  number,
  state: 'open',
  labels: ['accepted'],
  sameRepository: true,
  ...extra,
});
const run = (issues: LinkedIssue[], overrides = {}) =>
  checkAcceptedIssue(settings, makeFacts({ linkedIssues: known(issues), ...overrides }));
const headline = 'Every issue this PR closes must be open and labelled "accepted".';
const advice = 'Change the links in the description, or ask a maintainer.';

describe('passes', () => {
  test('one open accepted issue', () => {
    expect(run([issue(1)])).toEqual({
      rule: 'accepted_issue',
      verdict: 'pass',
      reason: 'This PR closes the accepted open issue #1.',
    });
  });
  test('several, when every one is open and accepted', () => {
    expect(run([issue(1), issue(2)]).reason).toBe('This PR closes only accepted open issues: #1, #2.');
  });
  test('the label is not case sensitive, as GitHub labels are not', () => {
    expect(run([issue(1, { labels: ['Accepted', 'bug'] })]).verdict).toBe('pass');
  });
  test('the same issue listed twice counts once', () => {
    expect(run([issue(1), issue(1)]).reason).toBe('This PR closes the accepted open issue #1.');
  });
});

describe('no issue', () => {
  test('fails and says how to link one', () => {
    expect(run([])).toEqual({
      rule: 'accepted_issue',
      verdict: 'fail',
      reason:
        'This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes #123" in the description.',
    });
  });
});

describe('every linked issue must be open and accepted', () => {
  test('a closed issue fails and is named', () => {
    expect(run([issue(1), issue(2, { state: 'closed' })])).toEqual({
      rule: 'accepted_issue',
      verdict: 'fail',
      reason: `${headline} Problems: #2 is closed. ${advice}`,
    });
  });
  test('an issue without the label fails and is named', () => {
    expect(run([issue(1), issue(2, { labels: ['bug'] })]).reason).toBe(
      `${headline} Problems: #2 does not have the label. ${advice}`,
    );
  });
  test('"Closes #1, closes #2" with only #1 accepted does not pass', () => {
    expect(run([issue(1), issue(2, { labels: [] })]).verdict).toBe('fail');
  });
  test('closed and unlabelled is one problem, said once', () => {
    expect(run([issue(2, { state: 'closed', labels: [] })]).reason).toBe(
      `${headline} Problems: #2 is closed and does not have the label. ${advice}`,
    );
  });
  test('an issue in another repository never counts as accepted', () => {
    expect(run([issue(5, { sameRepository: false })]).reason).toBe(
      `${headline} Problems: #5 is in another repository. ${advice}`,
    );
  });
  test('names at most three problems and counts the rest', () => {
    const many = [1, 2, 3, 4, 5].map((n) => issue(n, { state: 'closed' }));
    expect(run(many).reason).toBe(`${headline} Problems: #1 is closed; #2 is closed; #3 is closed and 2 more. ${advice}`);
  });
  test('uses the label from the contract', () => {
    const outcome = checkAcceptedIssue({ label: 'approved', required_when: null }, makeFacts({ linkedIssues: known([issue(1)]) }));
    expect(outcome.reason).toContain('labelled "approved"');
  });
});

describe('base branch', () => {
  test('a PR aimed at another branch fails with the way to fix it', () => {
    expect(run([issue(1)], { baseBranch: 'dev', defaultBranch: 'main' })).toEqual({
      rule: 'accepted_issue',
      verdict: 'fail',
      reason: 'This PR targets "dev". Retarget it to "main" so it can close its issue.',
    });
  });
  test('this is reported even when the issues could not be read', () => {
    const outcome = run([], { baseBranch: 'dev', linkedIssues: unknownFact('Could not read issues.') });
    expect(outcome.verdict).toBe('fail');
    expect(outcome.reason).toContain('Retarget it to "main"');
  });
  test('branch names are outsider text: quoted, no new lines', () => {
    const outcome = run([], { baseBranch: 'x\n@everyone' });
    expect(outcome.reason).not.toContain('\n');
    expect(outcome.reason).toContain('"x\\n@everyone"');
  });
});

test('unreadable issues are unknown, never a pass', () => {
  expect(checkAcceptedIssue(settings, makeFacts({ linkedIssues: unknownFact('Could not read the linked issues.') }))).toEqual({
    rule: 'accepted_issue',
    verdict: 'unknown',
    reason: 'Could not read the linked issues.',
  });
});
