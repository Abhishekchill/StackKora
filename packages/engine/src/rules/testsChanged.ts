import type { PullRequestFacts } from '../facts.ts';
import { matchesAny } from '../paths.ts';
import { quoteSome } from '../quote.ts';
import { needs, result, type RuleResult, type Settings } from '../result.ts';

/**
 * A test file matches `test_paths`, but a .md file is never a test, so notes in a
 * tests folder cannot satisfy the rule. A source file is anything that is neither
 * a test nor ignored; if `source_paths` is set, it must also match one of them.
 */
export function checkTestsChanged(settings: Settings<'tests_changed'>, facts: PullRequestFacts): RuleResult {
  return needs('tests_changed', { files: facts.changedFiles }, ({ files }) => {
    const isTest = (file: string) => !/\.md$/i.test(file) && matchesAny(settings.test_paths, file);
    const tests = files.filter(isTest);
    // With source_paths, only matching files need tests; a test file is never source, and ignored paths never are.
    const source = files.filter(
      (f) => !isTest(f) && !matchesAny(settings.ignore_paths, f) && (settings.source_paths === null || matchesAny(settings.source_paths, f)),
    );

    if (source.length === 0) return result('tests_changed', 'pass', 'This PR changes no source files, so no tests are needed.');
    if (tests.length > 0) return result('tests_changed', 'pass', 'This PR changes tests along with its source files.');
    return result(
      'tests_changed',
      'fail',
      `This PR changes source files (${quoteSome(source)}) but no test files. Add or update a test that covers the change.`,
    );
  });
}
