import type { PullRequestFacts } from '../facts.ts';
import { listSome, quote } from '../quote.ts';
import { needs, result, type RuleResult, type Settings } from '../result.ts';

/**
 * The PR must close at least one issue, and EVERY issue it closes must be open and
 * carry the label. Otherwise "Closes #1, closes #2" could close an unapproved issue
 * on merge. A PR aimed at a branch other than the default has no linked issues at
 * all (GitHub ignores closing words there), so that is said first and plainly.
 */
export function checkAcceptedIssue({ label }: Settings<'accepted_issue'>, facts: PullRequestFacts): RuleResult {
  if (facts.baseBranch !== facts.defaultBranch) {
    return result(
      'accepted_issue',
      'fail',
      `This PR targets ${quote(facts.baseBranch)}. Retarget it to ${quote(facts.defaultBranch)} so it can close its issue.`,
    );
  }

  return needs('accepted_issue', { issues: facts.linkedIssues }, ({ issues }) => {
    const unique = [...new Map(issues.map((issue) => [issue.number, issue])).values()];
    if (unique.length === 0) {
      return result(
        'accepted_issue',
        'fail',
        `This PR does not close any issue. Link an issue labelled ${quote(label)} by writing "Closes #123" in the description.`,
      );
    }

    const wanted = label.toLowerCase();
    const problems: string[] = [];
    for (const issue of unique) {
      if (!issue.sameRepository) {
        problems.push(`#${issue.number} is in another repository`);
        continue;
      }
      const wrong: string[] = [];
      if (issue.state !== 'open') wrong.push('is closed');
      if (!issue.labels.some((l) => l.toLowerCase() === wanted)) wrong.push('does not have the label');
      if (wrong.length > 0) problems.push(`#${issue.number} ${wrong.join(' and ')}`);
    }

    if (problems.length > 0) {
      return result(
        'accepted_issue',
        'fail',
        `Every issue this PR closes must be open and labelled ${quote(label)}. Problems: ${listSome(problems, 3, '; ')}. Change the links in the description, or ask a maintainer.`,
      );
    }

    const numbers = unique.map((issue) => `#${issue.number}`);
    return result(
      'accepted_issue',
      'pass',
      unique.length === 1
        ? `This PR closes the accepted open issue ${numbers[0]}.`
        : `This PR closes only accepted open issues: ${listSome(numbers)}.`,
    );
  });
}
