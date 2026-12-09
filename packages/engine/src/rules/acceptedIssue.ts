import type { PullRequestFacts } from '../facts.ts';
import { conventionalType } from '../conventional.ts';
import { matchesAny } from '../paths.ts';
import { count, listSome, quote, quoteSome } from '../quote.ts';
import { needs, result, type RuleResult, type Settings } from '../result.ts';

/**
 * The PR must close at least one issue, and EVERY issue it closes must be open and
 * carry the label. Otherwise "Closes #1, closes #2" could close an unapproved issue
 * on merge. A PR aimed at a branch other than the default has no linked issues at
 * all (GitHub ignores closing words there), so that is said first and plainly.
 */
export function checkAcceptedIssue({ label, required_when }: Settings<'accepted_issue'>, facts: PullRequestFacts): RuleResult {
  if (required_when !== null) {
    const waived = waivedBy(required_when, facts);
    if (waived !== null) return waived;
  }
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

/**
 * With `required_when`, an issue is needed only if the PR is big enough or touches a
 * listed path. Returns a result when the rule is settled here (no issue needed, or a
 * needed fact is missing), and null when the issue must be checked as usual.
 */
function waivedBy(when: NonNullable<Settings<'accepted_issue'>['required_when']>, facts: PullRequestFacts): RuleResult | null {
  const small: string[] = [];
  const missing: string[] = [];
  if (when.min_changed_lines !== null) {
    if (!facts.size.known) missing.push(facts.size.why);
    else {
      const lines = facts.size.value.additions + facts.size.value.deletions;
      if (lines >= when.min_changed_lines) return null;
      small.push(`changes ${count(lines, 'line')}, under the ${count(when.min_changed_lines, 'line')} from which an accepted issue is needed`);
    }
  }
  if (when.paths !== null) {
    if (!facts.changedFiles.known) missing.push(facts.changedFiles.why);
    else {
      if (facts.changedFiles.value.some((f) => matchesAny(when.paths ?? [], f))) return null;
      small.push(`changes none of the paths ${quoteSome(when.paths)}`);
    }
  }
  if (when.title_prefixes !== null) {
    if (!facts.title.known) missing.push(facts.title.why);
    else {
      const type = conventionalType(facts.title.value);
      if (type !== null && when.title_prefixes.some((p) => p.toLowerCase() === type)) return null;
      small.push(`has a title that does not start with ${listSome(when.title_prefixes.map(quote))}`);
    }
  }
  if (missing.length > 0) return result('accepted_issue', 'unknown', missing.join(' '));
  return result('accepted_issue', 'pass', `This PR ${small.join(', and ')}, so it does not need an accepted issue.`);
}
