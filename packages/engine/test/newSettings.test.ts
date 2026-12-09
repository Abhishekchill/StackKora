import { describe, expect, test } from 'vitest';
import { parseContract } from '../src/contract.ts';
import { matchesAny } from '../src/paths.ts';

const ok = (input: unknown) => {
  const result = parseContract(input);
  if (!result.ok) throw new Error(result.errors.join('; '));
  return result.contract;
};
const errors = (input: unknown) => {
  const result = parseContract(input);
  if (result.ok) throw new Error('Expected errors');
  return result.errors;
};

describe('rules.size.ignore', () => {
  test('defaults to docs, markdown and lockfiles', () => {
    const { ignore } = ok({ version: 1 }).rules.size ?? { ignore: [] };
    expect(ignore).toEqual(['docs/**', '**/*.md', '**/*.lock', '**/package-lock.json', '**/npm-shrinkwrap.json', '**/pnpm-lock.yaml', '**/go.sum']);
    for (const file of ['docs/a/b.txt', 'README.md', 'pkg/CHANGELOG.MD', 'yarn.lock', 'a/Cargo.lock', 'package-lock.json', 'web/pnpm-lock.yaml', 'go.sum']) {
      expect(matchesAny(ignore, file)).toBe(true);
    }
    for (const file of ['src/a.ts', 'lock.ts', 'docs.txt']) expect(matchesAny(ignore, file)).toBe(false);
  });

  test('can be replaced or emptied', () => {
    expect(ok({ version: 1, rules: { size: { ignore: ['gen/**'] } } }).rules.size?.ignore).toEqual(['gen/**']);
    expect(ok({ version: 1, rules: { size: { ignore: [] } } }).rules.size?.ignore).toEqual([]);
  });

  test('follows the path pattern rules', () => {
    expect(errors({ version: 1, rules: { size: { ignore: ['/abs'] } } })).toEqual(['rules.size.ignore.0: must not start with "/".']);
    expect(errors({ version: 1, rules: { size: { ignore: 'docs/**' } } })).toEqual(['rules.size.ignore: must be a list of path patterns.']);
  });
});

describe('rules.tests_changed.source_paths and the new default ignore list', () => {
  const rule = (value: unknown = 'on') => ok({ version: 1, rules: { tests_changed: value } }).rules.tests_changed;

  test('source_paths is not set by default: everything not ignored is source', () => {
    expect(rule()?.source_paths).toBeNull();
  });

  test('the default ignore list covers docs, dotfiles and config', () => {
    const ignore = rule()?.ignore_paths ?? [];
    for (const file of ['README.md', 'docs/a.txt', '.npmignore', '.eslintrc.js', '.github/workflows/ci.yml', 'a/.hidden/x.js', 'package.json', 'tsconfig.json', 'a/b/config.yml', 'x.yaml', 'pyproject.toml', 'yarn.lock', 'LICENSE', 'LICENSE.txt']) {
      expect(matchesAny(ignore, file), file).toBe(true);
    }
    for (const file of ['src/a.ts', 'lib/route.js', 'main.py', 'types/x.d.ts', 'fastify.js']) expect(matchesAny(ignore, file), file).toBe(false);
  });

  test('source_paths can be set; an empty list is an error', () => {
    expect(rule({ source_paths: ['lib/**', 'src/**'] })?.source_paths).toEqual(['lib/**', 'src/**']);
    expect(errors({ version: 1, rules: { tests_changed: { source_paths: [] } } })).toEqual(['rules.tests_changed.source_paths: needs at least one pattern.']);
    expect(errors({ version: 1, rules: { tests_changed: { source_paths: ['..'] } } })[0]).toContain('rules.tests_changed.source_paths.0');
  });
});

describe('rules.required_checks.when_paths', () => {
  const checks = (value: unknown) => ok({ version: 1, rules: { required_checks: value } }).rules.required_checks;

  test('not set by default, on the rule or on a check', () => {
    expect(checks(['test'])).toEqual({ checks: [{ name: 'test', app_id: 15368, status: false, creators: null, when_paths: null }], allow_skipped: false, when_paths: null });
  });

  test('on the rule: applies to every check', () => {
    expect(checks({ checks: ['test'], when_paths: ['lib/**'] })?.when_paths).toEqual(['lib/**']);
  });

  test('on one check: that check only', () => {
    const rule = checks([{ name: 'test', when_paths: ['lib/**'] }, 'lint']);
    expect(rule?.checks.map((c) => c.when_paths)).toEqual([['lib/**'], null]);
  });

  test('an empty list could never apply, so it is an error, as is a bad pattern', () => {
    expect(errors({ version: 1, rules: { required_checks: { checks: ['t'], when_paths: [] } } })).toEqual(['rules.required_checks.when_paths: needs at least one pattern.']);
    expect(errors({ version: 1, rules: { required_checks: [{ name: 't', when_paths: [] }] } })).toEqual(['rules.required_checks.checks.0.when_paths: needs at least one pattern.']);
    expect(errors({ version: 1, rules: { required_checks: [{ name: 't', when_paths: ['/x'] }] } })[0]).toContain('rules.required_checks.checks.0.when_paths.0');
  });
});
