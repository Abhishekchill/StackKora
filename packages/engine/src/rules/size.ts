import type { PullRequestFacts } from '../facts.ts';
import { count } from '../quote.ts';
import { needs, result, type RuleResult, type Settings } from '../result.ts';

/** Files are the changed paths. Lines are additions plus deletions, so a changed line counts twice. */
export function checkSize(limits: Settings<'size'>, facts: PullRequestFacts): RuleResult {
  return needs('size', { size: facts.size }, ({ size }) => {
    const { files, additions, deletions } = size;
    if (![files, additions, deletions].every((n) => Number.isInteger(n) && n >= 0)) {
      return result('size', 'unknown', 'GitHub reported a size for this PR that could not be used, so its size cannot be checked.');
    }
    const lines = additions + deletions;

    const problems: string[] = [];
    if (files > limits.max_files) {
      problems.push(`This PR changes ${count(files, 'file')}, but the limit is ${limits.max_files}.`);
    }
    if (lines > limits.max_lines) {
      problems.push(
        `This PR changes ${count(lines, 'line')} (${additions} added, ${deletions} removed), but the limit is ${limits.max_lines}.`,
      );
    }
    if (problems.length > 0) return result('size', 'fail', `${problems.join(' ')} Split it into smaller pull requests.`);

    return result(
      'size',
      'pass',
      `This PR changes ${count(files, 'file')} and ${count(lines, 'line')}, within the limits of ${count(limits.max_files, 'file')} and ${count(limits.max_lines, 'line')}.`,
    );
  });
}
