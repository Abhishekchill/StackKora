import { describe, expect, test } from 'vitest';
import { parseContract } from '../src/contract.ts';
import { known, unknownFact, type LinkedIssue } from '../src/facts.ts';
import { checkAcceptedIssue } from '../src/rules/acceptedIssue.ts';
import { makeFacts, sized } from './helpers.ts';

type When = { min_changed_lines: number | null; paths: string[] | null; title_prefixes: string[] | null };
const run = (required_when: When | null, overrides = {}, issues: LinkedIssue[] = []) =>
  checkAcceptedIssue({ label: 'accepted', required_when }, makeFacts({ linkedIssues: known(issues), ...overrides }));
const lines = { min_changed_lines: 50, paths: null, title_prefixes: null };
const paths = { min_changed_lines: null, paths: ['lib/**', 'src/core/**'], title_prefixes: null };
const both = { min_changed_lines: 50, paths: ['lib/**'], title_prefixes: null };

describe('required_when: when no issue is needed', () => {
  test('without required_when, an issue is always needed', () => {
    expect(run(null, { size: sized(1, 1, 0) }).verdict).toBe('fail');
  });

  test('a small PR needs no issue', () => {
    expect(run(lines, { size: sized(1, 20, 29) })).toEqual({
      rule: 'accepted_issue',
      verdict: 'pass',
      reason: 'This PR changes 49 lines, under the 50 lines from which an accepted issue is needed, so it does not need an accepted issue.',
    });
  });

  test('exactly the threshold needs an issue (additions plus deletions)', () => {
    expect(run(lines, { size: sized(1, 25, 25) }).verdict).toBe('fail');
    expect(run(lines, { size: sized(1, 50, 0) }).verdict).toBe('fail');
    expect(run(lines, { size: sized(1, 0, 50) }).verdict).toBe('fail');
  });

  test('a PR outside the listed paths needs no issue', () => {
    expect(run(paths, { changedFiles: known(['docs/a.md', 'test/a.js']) })).toEqual({
      rule: 'accepted_issue',
      verdict: 'pass',
      reason: 'This PR changes none of the paths "lib/**", "src/core/**", so it does not need an accepted issue.',
    });
  });

  test('a PR touching a listed path needs an issue', () => {
    expect(run(paths, { changedFiles: known(['docs/a.md', 'src/core/x.js']) }).verdict).toBe('fail');
  });

  test('with both, small and outside the paths needs no issue; either one is enough to need it', () => {
    const small = sized(1, 10, 0);
    expect(run(both, { size: small, changedFiles: known(['docs/a.md']) })).toEqual({
      rule: 'accepted_issue',
      verdict: 'pass',
      reason: 'This PR changes 10 lines, under the 50 lines from which an accepted issue is needed, and changes none of the paths "lib/**", so it does not need an accepted issue.',
    });
    expect(run(both, { size: small, changedFiles: known(['lib/a.js']) }).verdict).toBe('fail');
    expect(run(both, { size: sized(1, 60, 0), changedFiles: known(['docs/a.md']) }).verdict).toBe('fail');
  });

  test('a needed issue is still checked in full, and a PR that needs none is not checked at all', () => {
    const unlabelled: LinkedIssue = { number: 3, state: 'open', labels: [], sameRepository: true };
    expect(run(lines, { size: sized(1, 60, 0) }, [unlabelled]).reason).toContain('#3 does not have the label');
    expect(run(lines, { size: sized(1, 5, 0) }, [unlabelled]).verdict).toBe('pass');
  });

  test('a PR that needs no issue is not told to retarget', () => {
    expect(run(lines, { size: sized(1, 5, 0), baseBranch: 'next' }).verdict).toBe('pass');
    expect(run(lines, { size: sized(1, 500, 0), baseBranch: 'next' }).reason).toContain('Retarget');
  });

  test('paths match capitals and dotfiles like every other path setting', () => {
    expect(run({ min_changed_lines: null, paths: ['.github/**'], title_prefixes: null }, { changedFiles: known(['.GitHub/x.yml']) }).verdict).toBe('fail');
  });
});

describe('required_when: missing data is unknown, never a pass', () => {
  test('lines unknown and the paths do not settle it', () => {
    const outcome = run(both, { size: unknownFact('Size could not be read.'), changedFiles: known(['docs/a.md']) });
    expect(outcome.verdict).toBe('unknown');
    expect(outcome.reason).toContain('Size could not be read.');
  });

  test('files unknown and the lines do not settle it', () => {
    const outcome = run(both, { size: sized(1, 5, 0), changedFiles: unknownFact('Files could not be read.') });
    expect(outcome.verdict).toBe('unknown');
    expect(outcome.reason).toContain('Files could not be read.');
  });

  test('an unknown fact does not matter once the other condition already needs an issue', () => {
    expect(run(both, { size: sized(1, 90, 0), changedFiles: unknownFact('x') }).verdict).toBe('fail');
    expect(run(both, { size: unknownFact('x'), changedFiles: known(['lib/a.js']) }).verdict).toBe('fail');
  });

  test('an unused setting is never read: paths only does not need the size', () => {
    expect(run(paths, { size: unknownFact('x'), changedFiles: known(['docs/a.md']) }).verdict).toBe('pass');
    expect(run(lines, { size: sized(1, 1, 0), changedFiles: unknownFact('x') }).verdict).toBe('pass');
  });
});

describe('required_when in the contract', () => {
  const parse = (rule: unknown) => parseContract({ version: 1, rules: { accepted_issue: rule } });
  const okRule = (rule: unknown) => {
    const parsed = parse(rule);
    if (!parsed.ok) throw new Error(parsed.errors.join('; '));
    return parsed.contract.rules.accepted_issue;
  };
  const errorsOf = (rule: unknown) => {
    const parsed = parse(rule);
    return parsed.ok ? [] : parsed.errors;
  };

  test('is off by default', () => {
    expect(okRule('on')).toEqual({ label: 'accepted', required_when: null });
  });

  test('takes a line threshold, paths, or both', () => {
    expect(okRule({ required_when: { min_changed_lines: 30 } })?.required_when).toEqual({ min_changed_lines: 30, paths: null, title_prefixes: null });
    expect(okRule({ required_when: { paths: ['lib/**'] } })?.required_when).toEqual({ min_changed_lines: null, paths: ['lib/**'], title_prefixes: null });
    expect(okRule({ required_when: { min_changed_lines: 30, paths: ['lib/**'] } })?.required_when).toEqual({ min_changed_lines: 30, paths: ['lib/**'], title_prefixes: null });
  });

  test('needs at least one of them', () => {
    expect(errorsOf({ required_when: {} })).toEqual(['rules.accepted_issue.required_when: needs "min_changed_lines", "paths" or "title_prefixes".']);
  });

  test('rejects bad values and unknown names', () => {
    expect(errorsOf({ required_when: { min_changed_lines: 0 } })).toEqual(['rules.accepted_issue.required_when.min_changed_lines: must be a whole number from 1 to 100000.']);
    expect(errorsOf({ required_when: { paths: [] } })).toEqual(['rules.accepted_issue.required_when.paths: needs at least one pattern.']);
    expect(errorsOf({ required_when: { lines: 3 } })[0]).toContain('rules.accepted_issue.required_when');
  });
});
