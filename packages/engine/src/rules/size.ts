import type { PullRequestFacts } from '../facts.ts';
import { matchesAny } from '../paths.ts';
import { count } from '../quote.ts';
import { needs, result, type RuleResult, type Settings } from '../result.ts';

/**
 * Files are the changed paths. Lines are additions plus deletions, so a changed line counts twice.
 * Paths matching `ignore` (docs, lockfiles by default) count for neither. Taking them out needs
 * the per-file list; if GitHub's list is incomplete the size is unknown, never a guess.
 */
export function checkSize(limits: Settings<'size'>, facts: PullRequestFacts): RuleResult {
  return needs('size', { size: facts.size }, ({ size }) => {
    let { files, additions, deletions } = size;
    if (![files, additions, deletions].every((n) => Number.isInteger(n) && n >= 0)) {
      return result('size', 'unknown', 'GitHub reported a size for this PR that could not be used, so its size cannot be checked.');
    }
    let ignored = 0;
    if (limits.ignore.length > 0) {
      if (size.changes.length !== files) {
        return result('size', 'unknown', 'GitHub did not list every changed file with its size, so the files that do not count towards the size cannot be taken out.');
      }
      const counted = size.changes.filter((c) => !matchesAny(limits.ignore, c.path));
      ignored = files - counted.length;
      files = counted.length;
      additions = counted.reduce((n, c) => n + c.additions, 0);
      deletions = counted.reduce((n, c) => n + c.deletions, 0);
      if (![files, additions, deletions].every((n) => Number.isInteger(n) && n >= 0)) {
        return result('size', 'unknown', 'GitHub reported a size for this PR that could not be used, so its size cannot be checked.');
      }
    }
    const lines = additions + deletions;
    const note = ignored > 0 ? ` ${count(ignored, 'file')} matching the ignore list ${ignored === 1 ? 'was' : 'were'} not counted.` : '';

    const problems: string[] = [];
    if (files > limits.max_files) {
      problems.push(`This PR changes ${count(files, 'file')}, but the limit is ${limits.max_files}.`);
    }
    if (lines > limits.max_lines) {
      problems.push(
        `This PR changes ${count(lines, 'line')} (${additions} added, ${deletions} removed), but the limit is ${limits.max_lines}.`,
      );
    }
    if (problems.length > 0) return result('size', 'fail', `${problems.join(' ')} Split it into smaller pull requests.${note}`);

    return result(
      'size',
      'pass',
      `This PR changes ${count(files, 'file')} and ${count(lines, 'line')}, within the limits of ${count(limits.max_files, 'file')} and ${count(limits.max_lines, 'line')}.${note}`,
    );
  });
}
