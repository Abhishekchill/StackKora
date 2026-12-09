import type { PullRequestFacts } from '../facts.ts';
import { listSome } from '../quote.ts';
import { result, type RuleResult } from '../result.ts';

/**
 * Warns when another OPEN PR closes an issue this PR closes. It never fails: a hard
 * block would let a careless PR claim an issue and shut out a better one. When it
 * cannot look, it warns rather than passing, and still does not hold the PR.
 */
export function checkCompetingPr(facts: PullRequestFacts): RuleResult {
  const { linkedIssues, otherPrs } = facts;
  if (!linkedIssues.known || !otherPrs.known) {
    const why = [linkedIssues, otherPrs].flatMap((f) => (f.known ? [] : [f.why]));
    return result('competing_pr', 'warn', `${why.join(' ')} Competing pull requests were not checked.`);
  }

  const mine = new Set(linkedIssues.value.filter((i) => i.sameRepository).map((i) => i.number));
  if (mine.size === 0) {
    return result('competing_pr', 'pass', 'This PR does not close an issue, so no other PR competes with it.');
  }

  const rivals = new Set<number>();
  for (const pr of otherPrs.value) {
    if (pr.state === 'open' && pr.number !== facts.number && pr.closes.some((n) => mine.has(n))) rivals.add(pr.number);
  }
  if (rivals.size === 0) return result('competing_pr', 'pass', 'No other open PR closes the same issue.');

  return result(
    'competing_pr',
    'warn',
    `Other open PRs also close an issue this PR closes: ${listSome([...rivals].map((n) => `#${n}`))}. This does not block your PR; a maintainer will decide which to review.`,
  );
}
