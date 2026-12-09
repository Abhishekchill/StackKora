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

  test('fail on one protected file, naming it', () => {
    expect(run(['src/a.ts', '.github/workflows/ci.yml'])).toEqual({
      rule: 'protected_paths',
      verdict: 'fail',
      reason:
        'This PR changes a protected file: ".github/workflows/ci.yml". Protected files are changed by maintainers only. Remove this change from the PR, or ask a maintainer.',
    });
  });

  test('fail on several, naming the first three and counting the rest', () => {
    const files = ['package.json', '.github/workflows/a.yml', '.github/workflows/b.yml', '.github/workflows/c.yml', '.github/workflows/d.yml'];
    expect(run(files).reason).toBe(
      'This PR changes 5 protected files: "package.json", ".github/workflows/a.yml", ".github/workflows/b.yml" and 2 more. Protected files are changed by maintainers only. Remove these changes from the PR, or ask a maintainer.',
    );
  });

  test('matching is not fooled by capitals or similar names', () => {
    expect(run(['.GITHUB/Workflows/ci.yml']).verdict).toBe('fail');
    expect(run(['.github/workflows-extra/x.yml']).verdict).toBe('pass');
  });

  test('a hostile file name cannot start a new line in the reason', () => {
    const outcome = run(['.github/workflows/x\n@everyone\n.yml']);
    expect(outcome.verdict).toBe('fail');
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
