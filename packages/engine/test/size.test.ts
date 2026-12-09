import { describe, expect, test } from 'vitest';
import { known, unknownFact } from '../src/facts.ts';
import { checkSize } from '../src/rules/size.ts';
import { makeFacts, sized } from './helpers.ts';

const limits = { max_files: 20, max_lines: 600, ignore: ['docs/**', '**/*.md', '**/*.lock'] };
const run = (files: number, additions: number, deletions: number) =>
  checkSize(limits, makeFacts({ size: sized(files, additions, deletions) }));

describe('size', () => {
  test('passes inside the limits and says so', () => {
    expect(run(3, 30, 10)).toEqual({
      rule: 'size',
      verdict: 'pass',
      reason: 'This PR changes 3 files and 40 lines, within the limits of 20 files and 600 lines.',
    });
  });

  test('uses the right form of a word for one', () => {
    expect(run(1, 1, 0).reason).toBe('This PR changes 1 file and 1 line, within the limits of 20 files and 600 lines.');
  });

  test('exactly at the limits passes', () => {
    expect(run(20, 300, 300).verdict).toBe('pass');
  });

  test('an empty change passes', () => {
    expect(run(0, 0, 0).verdict).toBe('pass');
  });

  test('one file over the limit fails with a reason the author can act on', () => {
    expect(run(21, 10, 0)).toEqual({
      rule: 'size',
      verdict: 'fail',
      reason: 'This PR changes 21 files, but the limit is 20. Split it into smaller pull requests.',
    });
  });

  test('one line over the limit fails; a changed line counts as an addition plus a deletion', () => {
    expect(run(2, 400, 201)).toEqual({
      rule: 'size',
      verdict: 'fail',
      reason:
        'This PR changes 601 lines (400 added, 201 removed), but the limit is 600. Split it into smaller pull requests.',
    });
  });

  test('both limits broken: both are reported, with one closing sentence', () => {
    expect(run(30, 500, 200).reason).toBe(
      'This PR changes 30 files, but the limit is 20. This PR changes 700 lines (500 added, 200 removed), but the limit is 600. Split it into smaller pull requests.',
    );
  });

  test('an unknown size is unknown, with the reason from the facts', () => {
    expect(checkSize(limits, makeFacts({ size: unknownFact('GitHub did not report the size.') }))).toEqual({
      rule: 'size',
      verdict: 'unknown',
      reason: 'GitHub did not report the size.',
    });
  });

  test.each([
    [Number.NaN, 1, 1],
    [1, -1, 0],
    [1, 0, 1.5],
    [Number.POSITIVE_INFINITY, 0, 0],
  ])('numbers that make no sense (%j, %j, %j) are unknown, never a pass', (files, additions, deletions) => {
    const outcome = run(files, additions, deletions);
    expect(outcome.verdict).toBe('unknown');
    expect(outcome.reason).toContain('size');
  });
});

describe('ignored paths do not count', () => {
  const change = (path: string, additions: number, deletions = 0) => ({ path, additions, deletions });
  const withChanges = (changes: ReturnType<typeof change>[], settings = limits) => {
    const additions = changes.reduce((n, c) => n + c.additions, 0);
    const deletions = changes.reduce((n, c) => n + c.deletions, 0);
    return checkSize(settings, makeFacts({ size: known({ files: changes.length, additions, deletions, changes }) }));
  };

  test('a big lockfile and big docs do not make a PR too big', () => {
    const outcome = withChanges([change('src/a.ts', 30, 10), change('yarn.lock', 9000), change('docs/guide.txt', 700), change('README.md', 50)]);
    expect(outcome).toEqual({
      rule: 'size',
      verdict: 'pass',
      reason: 'This PR changes 1 file and 40 lines, within the limits of 20 files and 600 lines. 3 files matching the ignore list were not counted.',
    });
  });

  test('ignored deletions are not counted either', () => {
    const outcome = withChanges([change('src/a.ts', 700, 20), change('yarn.lock', 5, 500)]);
    expect(outcome.reason).toContain('720 lines (700 added, 20 removed)');
  });

  test('ignored files do not count towards the file limit either', () => {
    const files = [...Array.from({ length: 20 }, (_, i) => change(`src/f${i}.ts`, 1)), ...Array.from({ length: 30 }, (_, i) => change(`docs/d${i}.txt`, 1))];
    expect(withChanges(files).verdict).toBe('pass');
    expect(withChanges([...files, change('src/extra.ts', 1)]).verdict).toBe('fail');
  });

  test('a fail still says what was counted, and mentions what was left out', () => {
    const outcome = withChanges([change('src/a.ts', 700), change('CHANGELOG.md', 5)]);
    expect(outcome.verdict).toBe('fail');
    expect(outcome.reason).toBe('This PR changes 700 lines (700 added, 0 removed), but the limit is 600. Split it into smaller pull requests. 1 file matching the ignore list was not counted.');
  });

  test('matching ignores capitals', () => {
    expect(withChanges([change('src/a.ts', 1), change('DOCS/X.TXT', 5000)]).verdict).toBe('pass');
  });

  test('an empty ignore list counts everything, and needs no per-file list', () => {
    const none = { ...limits, ignore: [] };
    expect(checkSize(none, makeFacts({ size: known({ files: 3, additions: 700, deletions: 0, changes: [] }) })).verdict).toBe('fail');
  });

  test('with an ignore list, an incomplete per-file list is unknown, never a guess', () => {
    const outcome = checkSize(limits, makeFacts({ size: known({ files: 5, additions: 10, deletions: 0, changes: [change('a.ts', 10)] }) }));
    expect(outcome.verdict).toBe('unknown');
    expect(outcome.reason).toContain('every changed file');
  });
});
