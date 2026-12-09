import { describe, expect, test } from 'vitest';
import { known, unknownFact } from '../src/facts.ts';
import { checkSize } from '../src/rules/size.ts';
import { makeFacts } from './helpers.ts';

const limits = { max_files: 20, max_lines: 600 };
const run = (files: number, additions: number, deletions: number) =>
  checkSize(limits, makeFacts({ size: known({ files, additions, deletions }) }));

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
