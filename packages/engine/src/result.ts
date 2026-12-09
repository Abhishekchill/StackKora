import type { Contract } from './contract.ts';
import type { Fact } from './facts.ts';

/**
 * What a rule decided.
 * - pass: the rule is met.
 * - warn: not met, but only worth a warning (the competing-PR rule).
 * - fail: not met; the author has something to fix.
 * - maintainer-review: not for the author to fix; a maintainer has to decide (protected paths).
 * - unknown: a needed fact is missing. Never a pass.
 * - pending: CI is still running or unreadable. Never a pass.
 * - approve-ci: GitHub is holding CI until a maintainer approves it.
 */
export type Verdict = 'pass' | 'warn' | 'fail' | 'maintainer-review' | 'unknown' | 'pending' | 'approve-ci';

export type RuleName = keyof Contract['rules'];

// Written as a record so that adding a rule to the contract without adding it here fails the type check.
const names: Record<RuleName, null> = {
  accepted_issue: null,
  size: null,
  protected_paths: null,
  required_checks: null,
  tests_changed: null,
  ai_disclosure: null,
  competing_pr: null,
};
export const RULE_NAMES = Object.keys(names) as RuleName[];

/** What a rule is configured with, once it is known to be switched on. */
export type Settings<R extends RuleName> = NonNullable<Contract['rules'][R]>;

export type RuleResult = {
  rule: RuleName;
  verdict: Verdict;
  /** Plain words a contributor can act on. */
  reason: string;
};

export function result(rule: RuleName, verdict: Verdict, reason: string): RuleResult {
  if (reason.trim() === '') throw new Error('A rule result needs a reason.');
  return { rule, verdict, reason };
}

/** Only these may reach the ready list. Everything else is held. */
export const allowsReady = (verdict: Verdict) => verdict === 'pass' || verdict === 'warn';

type Values<F extends Record<string, Fact<unknown>>> = { [K in keyof F]: F[K] extends Fact<infer T> ? T : never };

/**
 * Runs `decide` only when every fact is known. Otherwise the result is "unknown"
 * with the reason of each missing fact, and the rule is not run.
 */
export function needs<F extends Record<string, Fact<unknown>>>(
  rule: RuleName,
  facts: F,
  decide: (values: Values<F>) => RuleResult,
): RuleResult {
  const missing = Object.values(facts).flatMap((fact) => (fact.known ? [] : [fact.why]));
  if (missing.length > 0) return result(rule, 'unknown', missing.join(' '));
  const values = Object.fromEntries(
    Object.entries(facts).map(([key, fact]) => [key, fact.known ? fact.value : undefined]),
  ) as Values<F>;
  return decide(values);
}
