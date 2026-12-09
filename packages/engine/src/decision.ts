import type { Contract, Level } from './contract.ts';
import type { PullRequestFacts } from './facts.ts';
import { count } from './quote.ts';
import type { RuleResult } from './result.ts';
import { checkAcceptedIssue } from './rules/acceptedIssue.ts';
import { checkAiDisclosure } from './rules/aiDisclosure.ts';
import { checkCompetingPr } from './rules/competingPr.ts';
import { checkProtectedPaths } from './rules/protectedPaths.ts';
import { checkRequiredChecks } from './rules/requiredChecks.ts';
import { checkSize } from './rules/size.ts';
import { checkTestsChanged } from './rules/testsChanged.ts';

/** A maintainer adds this label to send a PR straight to review. */
export const OVERRIDE_LABEL = 'intake/override';

/**
 * - not-evaluated: closed, merged or draft.
 * - exempt: skips the rules and the queue, and uses no slot (write access, the exempt
 *   list, merged PRs, the vouched file, or the override label).
 * - needs-work: at least one rule failed; the author has something to fix.
 * - maintainer-review: nothing to fix, but a maintainer has to decide (a protected path is changed).
 *   It comes after needs-work, and before approve-ci and checking: nobody should be asked to approve a
 *   CI run on a workflow change before a maintainer has looked at it.
 * - approve-ci: GitHub is holding CI until a maintainer approves it.
 * - checking: something is unfinished or unknown. Not the contributor's fault.
 * - eligible: every rule passed or only warned. The queue decides what happens next.
 */
export type Status = 'not-evaluated' | 'exempt' | 'needs-work' | 'maintainer-review' | 'approve-ci' | 'checking' | 'eligible';

export type Decision = {
  status: Status;
  /** Why, in plain words: the failures, the holds, or what is still unknown. */
  reasons: string[];
  /** Warnings from rules that only warn. Attached to every evaluated status. */
  warnings: string[];
  /** What each rule that ran said, for the audit log. */
  results: RuleResult[];
};

const NOT_THEIR_FAULT = 'This is not a problem with your pull request.';
const SKIPS = 'so this pull request skips the rules and the queue.';

const decided = (status: Status, reason: string): Decision => ({ status, reasons: [reason], warnings: [], results: [] });

type Exemption = { exempt: string } | { unknown: string[] } | null;

/**
 * Finds the reason an author skips the rules. Only a known fact can grant it, and a
 * known exemption wins over an unknown one.
 */
function exemption(contract: Contract, facts: PullRequestFacts): Exemption {
  const { author } = facts;
  const login = author.login.toLowerCase();

  if (facts.labels.some((l) => l.toLowerCase() === OVERRIDE_LABEL)) {
    return { exempt: `A maintainer added the "${OVERRIDE_LABEL}" label, ${SKIPS}` };
  }

  const unknown: string[] = [];

  if (facts.authorHasWriteAccess.known) {
    if (facts.authorHasWriteAccess.value) return { exempt: `The author has write access to this repository, ${SKIPS}` };
  } else {
    unknown.push(facts.authorHasWriteAccess.why);
  }

  const listed = contract.exempt.users.some((name) => {
    const lower = name.toLowerCase();
    // A name ending in [bot] matches only an account of type Bot, so a person cannot take a bot's place.
    return lower === login && (!lower.endsWith('[bot]') || author.isBot);
  });
  if (listed) return { exempt: `The author is on the exempt list, ${SKIPS}` };

  const needed = contract.exempt.merged_prs;
  if (needed !== null) {
    if (!facts.authorMergedPrs.known) unknown.push(facts.authorMergedPrs.why);
    else if (facts.authorMergedPrs.value >= needed) {
      return { exempt: `The author has ${count(facts.authorMergedPrs.value, 'merged pull request')} here, ${SKIPS}` };
    }
  }

  if (contract.exempt.vouched_file !== null) {
    if (!facts.vouchedLogins.known) unknown.push(facts.vouchedLogins.why);
    else if (facts.vouchedLogins.value.some((name) => name.toLowerCase() === login)) {
      return { exempt: `The author is vouched for, ${SKIPS}` };
    }
  }

  return unknown.length > 0 ? { unknown } : null;
}

/**
 * A rule at level `warn` never holds a PR: whatever it found (a failure, a protected path, something
 * unknown or still pending) is shown as a warning. A pass stays a pass.
 */
function atLevel(outcome: RuleResult, level: Level): RuleResult {
  return level === 'hold' || outcome.verdict === 'pass' || outcome.verdict === 'warn' ? outcome : { ...outcome, verdict: 'warn' };
}

/** Runs every rule that the contract switches on, in the documented order. */
function runRules(contract: Contract, facts: PullRequestFacts): RuleResult[] {
  const { rules, levels } = contract;
  const results: RuleResult[] = [];
  if (rules.accepted_issue) results.push(atLevel(checkAcceptedIssue(rules.accepted_issue, facts), levels.accepted_issue));
  if (rules.size) results.push(atLevel(checkSize(rules.size, facts), levels.size));
  if (rules.protected_paths) results.push(atLevel(checkProtectedPaths(rules.protected_paths, facts), levels.protected_paths));
  if (rules.required_checks) results.push(atLevel(checkRequiredChecks(rules.required_checks, facts), levels.required_checks));
  if (rules.tests_changed) results.push(atLevel(checkTestsChanged(rules.tests_changed, facts), levels.tests_changed));
  if (rules.ai_disclosure) results.push(atLevel(checkAiDisclosure(rules.ai_disclosure, facts), levels.ai_disclosure));
  if (rules.competing_pr) results.push(checkCompetingPr(facts));
  return results;
}

/**
 * Turns rule results into one status. Order: any fail is needs-work; otherwise any
 * maintainer-review; otherwise any approve-ci; otherwise any pending or unknown is checking; otherwise eligible.
 * An unknown can never produce needs-work.
 */
export function decide(results: RuleResult[]): Decision {
  const reasonsOf = (...verdicts: string[]) => results.filter((r) => verdicts.includes(r.verdict)).map((r) => r.reason);
  const warnings = reasonsOf('warn');

  if (results.some((r) => r.verdict === 'fail')) {
    return { status: 'needs-work', reasons: reasonsOf('fail'), warnings, results };
  }
  if (results.some((r) => r.verdict === 'maintainer-review')) {
    return { status: 'maintainer-review', reasons: reasonsOf('maintainer-review'), warnings, results };
  }
  if (results.some((r) => r.verdict === 'approve-ci')) {
    return { status: 'approve-ci', reasons: reasonsOf('approve-ci'), warnings, results };
  }
  if (results.some((r) => r.verdict === 'pending' || r.verdict === 'unknown')) {
    const reasons = results
      .filter((r) => r.verdict === 'pending' || r.verdict === 'unknown')
      .map((r) => (r.verdict === 'unknown' ? `${r.reason} ${NOT_THEIR_FAULT}` : r.reason));
    return { status: 'checking', reasons, warnings, results };
  }
  return { status: 'eligible', reasons: [], warnings, results };
}

/**
 * The decision for one pull request. The contract's `mode` is deliberately not read
 * here: observe and enforce decide the same, and differ only in what is posted.
 */
export function evaluate(contract: Contract, facts: PullRequestFacts): Decision {
  if (facts.state !== 'open') return decided('not-evaluated', `This pull request is ${facts.state}, so it is not evaluated.`);
  if (facts.draft) {
    return decided('not-evaluated', 'This is a draft pull request. It is evaluated when it is marked ready for review.');
  }

  const skip = exemption(contract, facts);
  if (skip && 'exempt' in skip) return decided('exempt', skip.exempt);
  // Whether this author is exempt cannot be known, so do not judge the PR by the rules yet.
  if (skip) return { status: 'checking', reasons: skip.unknown.map((why) => `${why} ${NOT_THEIR_FAULT}`), warnings: [], results: [] };

  return decide(runRules(contract, facts));
}
