import { describe, expect, test } from 'vitest';
import { parseContract } from '../src/contract.ts';

function ok(input: unknown) {
  const result = parseContract(input);
  if (!result.ok) throw new Error(`Expected a valid contract, got: ${result.errors.join('; ')}`);
  return result.contract;
}

function errors(input: unknown) {
  const result = parseContract(input);
  if (result.ok) throw new Error('Expected errors, got a valid contract');
  return result.errors;
}

const SIZE_IGNORE = ['docs/**', '**/*.md', '**/*.lock', '**/package-lock.json', '**/npm-shrinkwrap.json', '**/pnpm-lock.yaml', '**/go.sum'];

describe('defaults', () => {
  test('the smallest contract gets the documented defaults', () => {
    expect(ok({ version: 1 })).toEqual({
      version: 1,
      mode: 'observe',
      review_slots: 5,
      exempt: { merged_prs: null, users: [], vouched_file: null },
      rules: {
        accepted_issue: { label: 'accepted', required_when: null },
        size: { max_files: 20, max_lines: 600, ignore: SIZE_IGNORE },
        protected_paths: ['.github/workflows/**'],
        required_checks: { checks: [], allow_skipped: false, when_paths: null },
        tests_changed: null,
        ai_disclosure: null,
        competing_pr: 'warn',
      },
      levels: { accepted_issue: 'hold', size: 'hold', protected_paths: 'hold', required_checks: 'hold', tests_changed: 'warn', ai_disclosure: 'hold', competing_pr: 'warn' },
    });
  });

  test('the draft contract from FOUNDATION.md is accepted as written', () => {
    const contract = ok({
      version: 1,
      mode: 'observe',
      review_slots: 5,
      exempt: { merged_prs: 2, users: ['trusted-dev'], vouched_file: '.github/VOUCHED.td' },
      rules: {
        accepted_issue: { label: 'accepted', required_when: null },
        size: { max_files: 20, max_lines: 600, ignore: SIZE_IGNORE },
        protected_paths: ['.github/workflows/**'],
        required_checks: ['test', 'lint'],
        tests_changed: 'off',
        ai_disclosure: 'off',
        competing_pr: 'warn',
      },
    });
    expect(contract.exempt).toEqual({ merged_prs: 2, users: ['trusted-dev'], vouched_file: '.github/VOUCHED.td' });
    expect(contract.rules.tests_changed).toBeNull();
  });
});

test('the parsed contract has real types, not unknown', () => {
  const { rules } = ok({ version: 1 });
  const size: { max_files: number; max_lines: number } | null = rules.size;
  const checks: { checks: { name: string; app_id: number | null }[]; allow_skipped: boolean; when_paths: string[] | null } | null = rules.required_checks;
  expect(size).not.toBeNull();
  expect(checks).toEqual({ checks: [], allow_skipped: false, when_paths: null });
});

describe('top level', () => {
  test.each([null, undefined, 'text', 5, [], true])('%j is not a contract', (input) => {
    expect(errors(input)).toEqual(['The contract must be a set of settings, such as "version: 1".']);
  });

  test.each([undefined, '1', 0, 1.5, -1, null])('version %j is rejected', (version) => {
    expect(errors({ version })).toEqual(['version: must be the number 1.']);
  });

  test.each([2, 3, 99])('a newer contract version (%j) gets one clear error and nothing else', (version) => {
    expect(errors({ version, mode: 'nonsense', some_new_setting: true })).toEqual([
      `This file uses contract version ${version}, but this StackKora supports version 1. Update StackKora or use version 1.`,
    ]);
  });

  test('an unknown setting is an error, so typos do not pass silently', () => {
    expect(errors({ version: 1, review_slot: 3 })).toEqual(['Unknown setting "review_slot".']);
    expect(errors({ version: 1, rules: { sise: {} } })).toEqual(['rules: Unknown setting "sise".']);
  });

  test('an unknown setting name is clipped and quoted, as it is outsider-controlled text', () => {
    const [message] = errors({ version: 1, ['@everyone\n' + 'x'.repeat(500)]: 1 });
    expect(message).toContain('@everyone\\n');
    expect(message).not.toContain('\n');
    expect(message?.length).toBeLessThanOrEqual(70);
  });

  test.each(['watch', 'ENFORCE', 5, null])('mode %j is rejected', (mode) => {
    expect(errors({ version: 1, mode })).toEqual(['mode: must be "observe" or "enforce".']);
  });

  test('enforce mode is accepted', () => {
    expect(ok({ version: 1, mode: 'enforce' }).mode).toBe('enforce');
  });

  test.each([0, 101, 2.5, '5', -1, null])('review_slots %j is rejected', (review_slots) => {
    expect(errors({ version: 1, review_slots })).toEqual(['review_slots: must be a whole number from 1 to 100.']);
  });
});

describe('exempt', () => {
  test.each([0, 1001, 1.5, 'two'])('merged_prs %j is rejected', (merged_prs) => {
    expect(errors({ version: 1, exempt: { merged_prs } })).toEqual([
      'exempt.merged_prs: must be a whole number from 1 to 1000.',
    ]);
  });

  test('user names must look like GitHub logins', () => {
    expect(ok({ version: 1, exempt: { users: ['a', 'Trusted-Dev', 'dependabot[bot]'] } }).exempt.users).toHaveLength(3);
    for (const bad of ['', '-leading', 'has space', 'a'.repeat(40), '@name', 'x[bot', 'line\nbreak']) {
      expect(errors({ version: 1, exempt: { users: [bad] } })).toEqual([
        'exempt.users.0: must be a GitHub user name, such as "octocat".',
      ]);
    }
  });

  test('at most 500 users', () => {
    const users = Array.from({ length: 501 }, (_, i) => `user${i}`);
    expect(errors({ version: 1, exempt: { users } })).toEqual(['exempt.users: at most 500 names.']);
  });

  test('vouched_file is a plain file path', () => {
    expect(ok({ version: 1, exempt: { vouched_file: '.github/VOUCHED.td' } }).exempt.vouched_file).toBe('.github/VOUCHED.td');
    for (const bad of ['/etc/passwd', '../secret', 'a/../b', 'a\\b', '', 'dir/*', 'x'.repeat(201)]) {
      expect(errors({ version: 1, exempt: { vouched_file: bad } }).length).toBe(1);
    }
  });
});

describe('rule switches', () => {
  test.each(['off', false])('%j turns a rule off', (value) => {
    const { rules } = ok({
      version: 1,
      rules: { accepted_issue: value, size: value, protected_paths: value, required_checks: value, tests_changed: value, ai_disclosure: value, competing_pr: value },
    });
    expect(Object.values(rules)).toEqual(Array(7).fill(null));
  });

  test.each(['on', true])('%j turns an optional rule on with its defaults', (value) => {
    const { rules } = ok({ version: 1, rules: { tests_changed: value, ai_disclosure: value, size: value, accepted_issue: value } });
    expect(rules.ai_disclosure).toEqual({ marker: 'AI use:' });
    expect(rules.size).toEqual({ max_files: 20, max_lines: 600, ignore: SIZE_IGNORE });
    expect(rules.accepted_issue).toEqual({ label: 'accepted', required_when: null });
    expect(rules.tests_changed?.test_paths).toContain('**/*.test.*');
  });

  test('an empty value is an error, not a silent "off"', () => {
    expect(errors({ version: 1, rules: { size: null } })).toEqual(['rules.size: must be "on", "off" or a list of settings.']);
  });

  test.each(['maybe', 1, 'OFF'])('%j is not a valid switch', (value) => {
    expect(errors({ version: 1, rules: { ai_disclosure: value } })).toEqual([
      'rules.ai_disclosure: must be "on", "off" or a list of settings.',
    ]);
  });

  test('competing_pr only warns; it cannot block', () => {
    expect(errors({ version: 1, rules: { competing_pr: 'block' } })).toEqual(['rules.competing_pr: must be "warn" or "off".']);
  });
});

describe('accepted_issue', () => {
  test('label can be changed', () => {
    expect(ok({ version: 1, rules: { accepted_issue: { label: 'approved' } } }).rules.accepted_issue).toEqual({ label: 'approved', required_when: null });
  });
  test.each(['', 'x'.repeat(51), 5, 'a\nb'])('label %j is rejected', (label) => {
    expect(errors({ version: 1, rules: { accepted_issue: { label } } })).toEqual([
      'rules.accepted_issue.label: must be a label name of 1 to 50 characters.',
    ]);
  });
});

describe('size', () => {
  test('limits can be set separately', () => {
    expect(ok({ version: 1, rules: { size: { max_files: 3 } } }).rules.size).toEqual({ max_files: 3, max_lines: 600, ignore: SIZE_IGNORE });
  });
  test.each([0, -1, 100001, 1.5, '20'])('max_files %j is rejected', (max_files) => {
    expect(errors({ version: 1, rules: { size: { max_files } } })).toEqual([
      'rules.size.max_files: must be a whole number from 1 to 100000.',
    ]);
  });
  test('max_lines is checked the same way', () => {
    expect(errors({ version: 1, rules: { size: { max_lines: 0 } } })).toEqual([
      'rules.size.max_lines: must be a whole number from 1 to 100000.',
    ]);
  });
});

describe('path patterns', () => {
  const valid = ['.github/workflows/**', '**/*.test.*', 'docs/**', '*.md', '**/test_*.py', '.env', 'src/(group)/[id]/page.ts', 'a/b/c.txt', 'docs/'];
  test.each(valid)('%s is accepted', (pattern) => {
    expect(ok({ version: 1, rules: { protected_paths: [pattern] } }).rules.protected_paths).toEqual([pattern]);
  });

  const invalid: [string, string][] = [
    ['', 'must not be empty'],
    ['/abs/path', 'must not start with "/"'],
    ['a/../b', 'must not contain ".."'],
    ['..', 'must not contain ".."'],
    ['a\\b', 'must not contain "\\"'],
    ['a**b', 'must only be used as a whole folder name'],
    ['a/***/b', 'must only be used as a whole folder name'],
    ['x'.repeat(201), 'at most 200 characters'],
    ['bad\nname', 'must not contain control characters'],
    ['bad\u0000name', 'must not contain control characters'],
  ];
  test.each(invalid)('%j is rejected', (pattern, reason) => {
    const [message, ...rest] = errors({ version: 1, rules: { protected_paths: [pattern] } });
    expect(rest).toEqual([]);
    expect(message).toMatch(/^rules\.protected_paths\.0: /);
    expect(message).toContain(reason);
  });

  test('at most 50 patterns per list', () => {
    const patterns = Array.from({ length: 51 }, (_, i) => `dir${i}/**`);
    expect(errors({ version: 1, rules: { protected_paths: patterns } })).toEqual(['rules.protected_paths: at most 50 patterns.']);
    expect(ok({ version: 1, rules: { protected_paths: patterns.slice(0, 50) } }).rules.protected_paths).toHaveLength(50);
  });

  test('protected_paths must be a list', () => {
    expect(errors({ version: 1, rules: { protected_paths: '.github/**' } })).toEqual([
      'rules.protected_paths: must be "off" or a list of path patterns.',
    ]);
  });
});

describe('required_checks', () => {
  const checks = (required_checks: unknown) => ok({ version: 1, rules: { required_checks } }).rules.required_checks;

  test('a plain list is shorthand, and a plain name means a GitHub Actions check', () => {
    expect(checks(['test'])).toEqual({ checks: [{ name: 'test', app_id: 15368, status: false, creators: null, when_paths: null }], allow_skipped: false, when_paths: null });
  });
  test('another CI app is named by its ID', () => {
    expect(checks([{ name: 'build', app_id: 1234 }])?.checks).toEqual([{ name: 'build', app_id: 1234, status: false, creators: null, when_paths: null }]);
  });
  test('the full form can allow skipped checks', () => {
    expect(checks({ checks: ['test'], allow_skipped: true })).toEqual({
      checks: [{ name: 'test', app_id: 15368, status: false, creators: null, when_paths: null }],
      allow_skipped: true,
      when_paths: null,
    });
  });
  test('allow_skipped alone is allowed, and is off by default', () => {
    expect(checks({ allow_skipped: true })).toEqual({ checks: [], allow_skipped: true, when_paths: null });
    expect(checks({ checks: ['test'] })?.allow_skipped).toBe(false);
    expect(checks('on')).toEqual({ checks: [], allow_skipped: false, when_paths: null });
  });
  test.each(['yes', 1, null, 'true'])('allow_skipped %j is rejected', (allow_skipped) => {
    expect(errors({ version: 1, rules: { required_checks: { allow_skipped } } })).toEqual([
      'rules.required_checks.allow_skipped: must be true or false.',
    ]);
  });
  test('unknown settings inside are reported', () => {
    expect(errors({ version: 1, rules: { required_checks: { skip: true } } })).toEqual(['rules.required_checks: Unknown setting "skip".']);
  });
  test('a bare word is not a list', () => {
    expect(errors({ version: 1, rules: { required_checks: 'test' } })).toEqual([
      'rules.required_checks: must be "off", a list of checks, or settings with "checks" and "allow_skipped".',
    ]);
  });
  test.each([['', 15368], ['a\nb', 15368], ['x'.repeat(101), 15368], ['ok', 0], ['ok', -3], ['ok', 1.5], ['ok', '15368']])(
    'name %j with app_id %j is rejected',
    (name, app_id) => {
      const result = errors({ version: 1, rules: { required_checks: [{ name, app_id }] } });
      expect(result).toHaveLength(1);
      expect(result[0]).toMatch(/^rules\.required_checks\.checks\.0/);
    },
  );
  test('at most 30 checks', () => {
    const names = Array.from({ length: 31 }, (_, i) => `job${i}`);
    expect(errors({ version: 1, rules: { required_checks: names } })).toEqual(['rules.required_checks.checks: at most 30 checks.']);
  });
});

describe('tests_changed', () => {
  test('default test paths include the agreed patterns', () => {
    const paths = ok({ version: 1, rules: { tests_changed: 'on' } }).rules.tests_changed?.test_paths;
    expect(paths).toEqual([
      '**/*.test.*', '**/*.spec.*', '**/*_test.*', '**/test_*.py', '**/test/**', '**/tests/**', '**/__tests__/**',
    ]);
  });
  test('documentation is ignored by default (the full default list is tested in newSettings)', () => {
    expect(ok({ version: 1, rules: { tests_changed: 'on' } }).rules.tests_changed?.ignore_paths.slice(0, 2)).toEqual(['**/*.md', 'docs/**']);
  });
  test('both lists can be replaced', () => {
    const rule = ok({ version: 1, rules: { tests_changed: { test_paths: ['spec/**'], ignore_paths: [] } } }).rules.tests_changed;
    expect(rule).toEqual({ test_paths: ['spec/**'], ignore_paths: [], source_paths: null });
  });
  test('an empty list of test paths could never pass, so it is rejected', () => {
    expect(errors({ version: 1, rules: { tests_changed: { test_paths: [] } } })).toEqual([
      'rules.tests_changed.test_paths: needs at least one pattern.',
    ]);
  });
  test('patterns follow the same rules', () => {
    expect(errors({ version: 1, rules: { tests_changed: { ignore_paths: ['../x'] } } })[0]).toContain('rules.tests_changed.ignore_paths.0');
  });
});

describe('ai_disclosure', () => {
  test('the marker can be changed', () => {
    expect(ok({ version: 1, rules: { ai_disclosure: { marker: 'Used AI:' } } }).rules.ai_disclosure).toEqual({ marker: 'Used AI:' });
  });
  test.each(['', 'x'.repeat(101), 'a\nb', 5])('marker %j is rejected', (marker) => {
    expect(errors({ version: 1, rules: { ai_disclosure: { marker } } })).toEqual([
      'rules.ai_disclosure.marker: must be 1 to 100 characters on one line.',
    ]);
  });
});

test('every problem is reported at once', () => {
  expect(errors({ version: 1, mode: 'x', review_slots: 0, rules: { size: { max_files: 0 } } })).toHaveLength(3);
});
