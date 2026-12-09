import { describe, expect, test } from 'vitest';
import { known, unknownFact } from '../src/facts.ts';
import { checkProtectedPaths } from '../src/rules/protectedPaths.ts';
import { makeFacts } from './helpers.ts';

const patterns = ['.github/workflows/**', 'package.json'];
const run = (files: string[], list = patterns) => checkProtectedPaths(list, makeFacts({ changedFiles: known(files) }));

describe('protected paths', () => {
  test('pass when no protected file is changed', () => {
    expect(run(['src/a.ts', 'docs/x.md'])).toEqual({
      rule: 'protected_paths',
      verdict: 'pass',
      reason: 'No protected files are changed.',
    });
  });

  test('one protected file goes to maintainer review, naming it (not a fail: the author cannot fix it)', () => {
    expect(run(['src/a.ts', '.github/workflows/ci.yml'])).toEqual({
      rule: 'protected_paths',
      verdict: 'maintainer-review',
      reason:
        'This PR changes a protected file: ".github/workflows/ci.yml". A maintainer has to decide on it, so it waits for maintainer review. If you did not mean to change it, remove it from the PR.',
    });
  });

  test('several are named, first three, with a count of the rest, naming the first three and counting the rest', () => {
    const files = ['package.json', '.github/workflows/a.yml', '.github/workflows/b.yml', '.github/workflows/c.yml', '.github/workflows/d.yml'];
    expect(run(files).reason).toBe(
      'This PR changes 5 protected files: "package.json", ".github/workflows/a.yml", ".github/workflows/b.yml" and 2 more. A maintainer has to decide on them, so it waits for maintainer review. If you did not mean to change them, remove them from the PR.',
    );
  });

  test('matching is not fooled by capitals or similar names', () => {
    expect(run(['.GITHUB/Workflows/ci.yml']).verdict).toBe('maintainer-review');
    expect(run(['.github/workflows-extra/x.yml']).verdict).toBe('pass');
  });

  test('a hostile file name cannot start a new line in the reason', () => {
    const outcome = run(['.github/workflows/x\n@everyone\n.yml']);
    expect(outcome.verdict).toBe('maintainer-review');
    expect(outcome.reason).not.toContain('\n');
  });

  test('no patterns means nothing is protected', () => {
    expect(run(['.github/workflows/ci.yml'], [])).toEqual({
      rule: 'protected_paths',
      verdict: 'pass',
      reason: 'No protected paths are configured.',
    });
  });

  test('an unknown file list is unknown, never a pass', () => {
    expect(checkProtectedPaths(patterns, makeFacts({ changedFiles: unknownFact('Could not read the changed files.') }))).toEqual({
      rule: 'protected_paths',
      verdict: 'unknown',
      reason: 'Could not read the changed files.',
    });
  });
});
