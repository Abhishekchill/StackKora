import { spawnSync } from 'node:child_process';
import { describe, expect, test } from 'vitest';
import { matchesName } from '../src/names.ts';

describe('matchesName: a check name, where * is any run of characters', () => {
  test('a name without * must match exactly, with the same capitals', () => {
    expect(matchesName('Lint', 'Lint')).toBe(true);
    expect(matchesName('Lint', 'lint')).toBe(false);
    expect(matchesName('Lint', 'Lint ')).toBe(false);
    expect(matchesName('Lint', 'Lin')).toBe(false);
    expect(matchesName('', '')).toBe(true);
    expect(matchesName('', 'x')).toBe(false);
  });

  test('* in the middle matches any run, including none', () => {
    expect(matchesName('Lint: node-*', 'Lint: node-26')).toBe(true);
    expect(matchesName('Lint: node-*', 'Lint: node-')).toBe(true);
    expect(matchesName('Lint: node-*, ubuntu-latest', 'Lint: node-26, ubuntu-latest')).toBe(true);
    expect(matchesName('Lint: node-*, ubuntu-latest', 'Lint: node-26, windows-latest')).toBe(false);
  });

  test('the whole name must match: no match on a part of it', () => {
    expect(matchesName('Lint*', 'My Lint')).toBe(false);
    expect(matchesName('*Lint', 'Lint 2')).toBe(false);
    expect(matchesName('Lint*', 'Lint 2')).toBe(true);
    expect(matchesName('*Lint', 'My Lint')).toBe(true);
  });

  test('* also matches slashes, spaces and brackets', () => {
    expect(matchesName('ci/circleci: test_*', 'ci/circleci: test_unit/1 (x)')).toBe(true);
  });

  test('several * work, and backtracking is right', () => {
    expect(matchesName('a*b*c', 'aXbYbZc')).toBe(true);
    expect(matchesName('a*b*c', 'abc')).toBe(true);
    expect(matchesName('a*b*c', 'aXbYbZ')).toBe(false);
    expect(matchesName('*a*', 'bab')).toBe(true);
    expect(matchesName('**x', 'yx')).toBe(true);
    expect(matchesName('a*a', 'a')).toBe(false);
    expect(matchesName('a*a', 'aa')).toBe(true);
    expect(matchesName('*ab', 'aab')).toBe(true);
    expect(matchesName('*ab', 'aabb')).toBe(false);
  });

  test('the text before and after a * never overlap', () => {
    expect(matchesName('aa*ab', 'aab')).toBe(false);
    expect(matchesName('ab*ba', 'aba')).toBe(false);
    expect(matchesName('aa*ab', 'aaab')).toBe(true);
    expect(matchesName('ab*ba', 'abba')).toBe(true);
  });

  test('every other character is literal: no regular expressions, no ? wildcard', () => {
    expect(matchesName('a.c', 'abc')).toBe(false);
    expect(matchesName('a.c', 'a.c')).toBe(true);
    expect(matchesName('a?c', 'abc')).toBe(false);
    expect(matchesName('a(b)', 'a(b)')).toBe(true);
    expect(matchesName('[x]', 'x')).toBe(false);
  });

  test('a long name with many stars stays fast', () => {
    const name = 'a'.repeat(5000);
    expect(matchesName(`${'a*'.repeat(30)}b`, name)).toBe(false);
  });

  // A loop that never ends blocks the test's own thread, so a Vitest timeout cannot stop it. These
  // run matchesName in a separate process that is killed after 5 seconds: a hang fails the test.
  test('non-matching * patterns finish: a hang fails in 5 seconds, not hours', () => {
    const script = `
      import { matchesName } from ${JSON.stringify(new URL('../src/names.ts', import.meta.url).href)};
      const cases = [['a*b', 'ac'], ['a*a', 'a'], ['*ab', 'aabb'], ['a*b*c', 'abxbd'], ['x*', 'y'],
        ['a*b', 'a'.repeat(20000)]];
      for (const [p, n] of cases) if (matchesName(p, n)) throw new Error('matched ' + p);
      if (!matchesName('a*b*c', 'aXbYc')) throw new Error('missed');
    `;
    const r = spawnSync(process.execPath, ['--input-type=module', '--eval', script], {
      timeout: 5000,
      killSignal: 'SIGKILL',
      encoding: 'utf8',
    });
    expect(r.error, 'timed out: matchesName does not finish').toBeUndefined();
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
  });
});
