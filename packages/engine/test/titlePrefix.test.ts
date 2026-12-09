import { describe, expect, test } from 'vitest';
import { parseContract } from '../src/contract.ts';
import { known, unknownFact } from '../src/facts.ts';
import { conventionalType } from '../src/conventional.ts';
import { checkAcceptedIssue } from '../src/rules/acceptedIssue.ts';
import { makeFacts, sized } from './helpers.ts';

describe('conventionalType: the type of a Conventional Commit title', () => {
  test.each([
    ['feat: add a thing', 'feat'],
    ['feat(scope): add a thing', 'feat'],
    ['feat!: add a thing', 'feat'],
    ['feat(scope)!: add a thing', 'feat'],
    ['FEAT: Capitals', 'feat'],
    ['fix:no space', 'fix'],
    ['build-tools: dash', 'build-tools'],
    ['feat(a(b)): nested closes at the first bracket', null],
    ['feature: is not feat', 'feature'],
    ['feat add a thing', null],
    ['feat (scope): space before the scope', null],
    ['feat(scope: unclosed', null],
    ['feat(): empty scope is allowed', 'feat'],
    ['!: no type', null],
    [': no type', null],
    ['', null],
    ['  feat: leading space', null],
    ['Add a feat: in the middle', null],
    ['feat\n: new line', null],
    ['feat(sc\nope): new line in scope', null],
    ['feat(sc\rope): carriage return in scope', null],
    ['ab_c1: underscore and digit', 'ab_c1'],
    ['i18n: starts with letters then digits', 'i18n'],
    ['2fast: starts with a digit', '2fast'],
  ])('%j gives %j', (title, expected) => {
    expect(conventionalType(title)).toBe(expected);
  });

  test('a very long title is read without trouble', () => {
    expect(conventionalType(`feat(${'x'.repeat(100_000)}): y`)).toBe(null);
    expect(conventionalType(`feat: ${'x'.repeat(100_000)}`)).toBe('feat');
  });
});

type When = { min_changed_lines: number | null; paths: string[] | null; title_prefixes: string[] | null };
const none: When = { min_changed_lines: null, paths: null, title_prefixes: null };
const run = (when: Partial<When>, overrides = {}) =>
  checkAcceptedIssue({ label: 'accepted', required_when: { ...none, ...when } }, makeFacts({ linkedIssues: known([]), ...overrides }));

describe('required_when.title_prefixes', () => {
  const feat = { title_prefixes: ['feat'] };

  test('a title of another type needs no issue', () => {
    expect(run(feat, { title: known('fix: a bug') })).toEqual({
      rule: 'accepted_issue',
      verdict: 'pass',
      reason: 'This PR has a title that does not start with "feat", so it does not need an accepted issue.',
    });
  });

  test('a title that is not a Conventional Commit needs no issue', () => {
    expect(run(feat, { title: known('Add a feature') }).verdict).toBe('pass');
  });

  test('a matching title needs an issue, with scope, bang and capitals', () => {
    for (const t of ['feat: a', 'feat(x): a', 'feat!: a', 'FEAT(x)!: a']) expect(run(feat, { title: known(t) }).verdict).toBe('fail');
  });

  test('any of several prefixes matches', () => {
    const w = { title_prefixes: ['feat', 'perf'] };
    expect(run(w, { title: known('perf: faster') }).verdict).toBe('fail');
    expect(run(w, { title: known('fix: x') }).reason).toContain('"feat", "perf"');
  });

  test('the prefix in the contract is not case sensitive either', () => {
    expect(run({ title_prefixes: ['Feat'] }, { title: known('feat: x') }).verdict).toBe('fail');
  });

  test('a prefix is a whole type: feat does not match feature', () => {
    expect(run(feat, { title: known('feature: x') }).verdict).toBe('pass');
  });

  test('any configured condition is enough: lines, paths or title', () => {
    const all = { min_changed_lines: 50, paths: ['lib/**'], title_prefixes: ['feat'] };
    const small = { size: sized(1, 5, 0), changedFiles: known(['docs/a.md']) };
    expect(run(all, { ...small, title: known('fix: x') }).verdict).toBe('pass');
    expect(run(all, { ...small, title: known('feat: x') }).verdict).toBe('fail');
    expect(run(all, { ...small, size: sized(1, 60, 0), title: known('fix: x') }).verdict).toBe('fail');
    expect(run(all, { ...small, changedFiles: known(['lib/a.js']), title: known('fix: x') }).verdict).toBe('fail');
  });

  test('all the reasons are said when none applies', () => {
    const all = { min_changed_lines: 50, paths: ['lib/**'], title_prefixes: ['feat'] };
    expect(run(all, { size: sized(1, 5, 0), changedFiles: known(['docs/a.md']), title: known('fix: x') }).reason).toBe(
      'This PR changes 5 lines, under the 50 lines from which an accepted issue is needed, and changes none of the paths "lib/**", and has a title that does not start with "feat", so it does not need an accepted issue.',
    );
  });

  test('an unknown title is unknown, unless another condition already needs an issue', () => {
    const lost = unknownFact('The title was changed after the pull request ended.');
    const outcome = run(feat, { title: lost });
    expect(outcome.verdict).toBe('unknown');
    expect(outcome.reason).toContain('The title was changed');
    expect(run({ ...feat, min_changed_lines: 10 }, { title: lost, size: sized(1, 60, 0) }).verdict).toBe('fail');
  });

  test('an unused setting never reads the title', () => {
    expect(run({ paths: ['lib/**'] }, { title: unknownFact('x'), changedFiles: known(['docs/a.md']) }).verdict).toBe('pass');
  });
});

describe('title_prefixes in the contract', () => {
  const parse = (when: unknown) => parseContract({ version: 1, rules: { accepted_issue: { required_when: when } } });
  const okWhen = (when: unknown) => {
    const parsed = parse(when);
    if (!parsed.ok) throw new Error(parsed.errors.join('; '));
    return parsed.contract.rules.accepted_issue?.required_when;
  };
  const errorsOf = (when: unknown) => {
    const parsed = parse(when);
    return parsed.ok ? [] : parsed.errors;
  };

  test('alone is enough, and defaults to null', () => {
    expect(okWhen({ title_prefixes: ['feat'] })).toEqual({ min_changed_lines: null, paths: null, title_prefixes: ['feat'] });
    expect(okWhen({ paths: ['a/**'] })?.title_prefixes).toBe(null);
  });

  test('"needs one of" is said with all three names', () => {
    expect(errorsOf({})).toEqual(['rules.accepted_issue.required_when: needs "min_changed_lines", "paths" or "title_prefixes".']);
  });

  test('rejects an empty list and bad prefixes', () => {
    expect(errorsOf({ title_prefixes: [] })).toEqual(['rules.accepted_issue.required_when.title_prefixes: needs at least one prefix.']);
    expect(errorsOf({ title_prefixes: Array.from({ length: 21 }, (_, i) => `t${i}`) })[0]).toContain('has at most 20 prefixes.');
    for (const bad of ['', 'feat:', 'a b', '(x)', 'x'.repeat(31)]) {
      expect(errorsOf({ title_prefixes: [bad] })[0], bad).toContain('title_prefixes');
    }
  });
});
