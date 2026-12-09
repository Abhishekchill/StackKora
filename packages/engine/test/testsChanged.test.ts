import { describe, expect, test } from 'vitest';
import { known, unknownFact } from '../src/facts.ts';
import { checkTestsChanged } from '../src/rules/testsChanged.ts';
import { makeFacts } from './helpers.ts';

const defaults = {
  test_paths: ['**/*.test.*', '**/*.spec.*', '**/*_test.*', '**/test_*.py', '**/test/**', '**/tests/**', '**/__tests__/**'],
  ignore_paths: ['**/*.md', 'docs/**'],
  source_paths: null as string[] | null,
};
const run = (files: string[], settings = defaults) => checkTestsChanged(settings, makeFacts({ changedFiles: known(files) }));

describe('tests changed', () => {
  test('source and tests together pass', () => {
    expect(run(['src/a.ts', 'src/a.test.ts'])).toEqual({
      rule: 'tests_changed',
      verdict: 'pass',
      reason: 'This PR changes tests along with its source files.',
    });
  });

  test('source without tests fails, naming the source files', () => {
    expect(run(['src/a.ts', 'src/b.ts'])).toEqual({
      rule: 'tests_changed',
      verdict: 'fail',
      reason: 'This PR changes source files ("src/a.ts", "src/b.ts") but no test files. Add or update a test that covers the change.',
    });
  });

  test('only tests changed passes', () => {
    expect(run(['tests/a.py']).verdict).toBe('pass');
  });

  test('only documentation changed passes, as no tests are needed', () => {
    expect(run(['README.md', 'docs/guide.txt'])).toEqual({
      rule: 'tests_changed',
      verdict: 'pass',
      reason: 'This PR changes no source files, so no tests are needed.',
    });
  });

  test('an empty change passes', () => {
    expect(run([]).verdict).toBe('pass');
  });

  test.each([
    'a.test.ts', 'src/a.spec.js', 'pkg/util_test.go', 'pkg/test_util.py', 'src/test/Helper.java',
    'src/tests/helper.rb', 'src/__tests__/a.ts', 'lib/SRC/Tests/x.ts',
  ])('%s counts as a test file', (file) => {
    expect(run(['src/main.ts', file]).verdict).toBe('pass');
  });

  test.each(['lib/contest.ts', 'latest/a.ts', 'src/attest.py', 'src/testing.ts', 'src/a.tests'])(
    '%s is not a test file',
    (file) => {
      expect(run([file]).verdict).toBe('fail');
    },
  );

  test('a .md file is never a test, even in a tests folder, so notes cannot satisfy the rule', () => {
    expect(run(['src/a.ts', 'tests/notes.md']).verdict).toBe('fail');
    expect(run(['src/a.ts', 'src/__tests__/NOTES.MD']).verdict).toBe('fail');
    expect(run(['src/a.ts', 'a.test.md']).verdict).toBe('fail');
  });

  test('a .md file in a tests folder is documentation: alone it needs no tests', () => {
    expect(run(['tests/notes.md']).reason).toBe('This PR changes no source files, so no tests are needed.');
  });

  test('the lists are configurable', () => {
    const custom = { test_paths: ['spec/**'], ignore_paths: [], source_paths: null };
    expect(run(['src/a.ts', 'spec/a.rb'], custom).verdict).toBe('pass');
    expect(run(['src/a.ts', 'src/a.test.ts'], custom).verdict).toBe('fail');
    expect(run(['README.md'], custom).verdict).toBe('fail');
  });

  test('an unknown file list is unknown, never a pass', () => {
    expect(checkTestsChanged(defaults, makeFacts({ changedFiles: unknownFact('Could not read the changed files.') }))).toEqual({
      rule: 'tests_changed',
      verdict: 'unknown',
      reason: 'Could not read the changed files.',
    });
  });
});

describe('source_paths: only files matching them need tests', () => {
  const only = { ...defaults, source_paths: ['lib/**', 'fastify.js'] };

  test('a change outside source_paths needs no tests', () => {
    expect(run(['scripts/release.sh', 'examples/a.js'], only)).toEqual({
      rule: 'tests_changed',
      verdict: 'pass',
      reason: 'This PR changes no source files, so no tests are needed.',
    });
  });

  test('a test file inside source_paths is never source', () => {
    expect(run(['lib/route.test.js'], only).reason).toBe('This PR changes no source files, so no tests are needed.');
  });

  test('a change inside source_paths without tests fails, naming only those files', () => {
    expect(run(['lib/route.js', 'scripts/x.sh'], only).reason).toBe('This PR changes source files ("lib/route.js") but no test files. Add or update a test that covers the change.');
  });

  test('a test file under a source path is a test, not source', () => {
    expect(run(['lib/route.test.js'], only).reason).toBe('This PR changes no source files, so no tests are needed.');
    expect(run(['lib/route.js', 'lib/route.test.js'], only).verdict).toBe('pass');
  });

  test('ignore_paths still win over source_paths', () => {
    expect(run(['lib/NOTES.md'], only).verdict).toBe('pass');
  });

  test('without source_paths, everything not a test and not ignored is source', () => {
    expect(run(['scripts/release.sh']).verdict).toBe('fail');
  });
});
