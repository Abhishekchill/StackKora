import { evaluate, type Contract, type Decision } from '@stackkora/engine';
import type { ExcludeReason, Rebuilt } from '@stackkora/github';

export type Kind = 'merged' | 'closed';

/**
 * - excluded: left out before judging (bot, owner, member, collaborator, deleted author).
 * - draft: not evaluated by the engine.
 * - other-base: the PR did not target today's default branch, so it is not judged.
 * - exempt, needs-work, approve-ci, checking, eligible: the engine's statuses.
 * "Held" in the report means needs-work. Maintainer-review (a protected path) is not a hold: the author cannot fix it.
 */
export type Group =
  | 'excluded'
  | 'draft'
  | 'other-base'
  | 'exempt'
  | 'needs-work'
  | 'maintainer-review'
  | 'approve-ci'
  | 'checking'
  | 'eligible';

/** One reason, reduced to its kind so that similar reasons can be counted together. */
export type ReasonKey = { rule: string; verdict: string; text: string };

export type Judged = {
  kind: Kind;
  number: number;
  title: string;
  /** The author's login, or null when the PR was left out before judging. Used to spot repeated PRs. */
  author: string | null;
  group: Group;
  excludedFor?: ExcludeReason;
  /** The engine's reasons, in full (they may quote text an outsider wrote). */
  reasons: string[];
  keys: ReasonKey[];
  /** What rules set to `warn` found. They never hold a PR. */
  warnings: ReasonKey[];
  /** Checking because a fact was unknown (rather than because a check is pending or skipped). */
  missingData: boolean;
};

const QUOTED = /"(?:[^"\\]|\\.)*"/g;
const numbers = (text: string) => text.replace(/#\d+/g, '#N').replace(/\d+/g, 'N');

/**
 * Quoted text, issue numbers and other numbers are replaced, so "#12 is closed" and "#40 is closed" count
 * together, and so text an outsider wrote (file names, branch names) never reaches the report. The one
 * exception: the check names in a `required_checks` reason come from the contract, so they stay, with
 * their digits ("Lint: node-26"), and different checks are counted apart. Who made an ignored status is hidden.
 */
export function template(reason: string, rule?: string): string {
  if (rule !== 'required_checks') return numbers(reason.replace(QUOTED, '"…"'));
  const text = reason.replace(/Ignored statuses with that name from [^.]*\./, 'Ignored statuses with that name from "…".');
  // Splitting at the quoted parts puts them at the odd positions.
  return text.split(/("(?:[^"\\]|\\.)*")/).map((part, i) => (i % 2 === 1 ? part : numbers(part))).join('');
}

const ofStatus: Record<string, string[]> = {
  'needs-work': ['fail'],
  'maintainer-review': ['maintainer-review'],
  'approve-ci': ['approve-ci'],
  checking: ['pending', 'unknown'],
};

function keysOf(decision: Decision): ReasonKey[] {
  const verdicts = ofStatus[decision.status];
  if (verdicts) {
    const fromRules = decision.results.filter((r) => verdicts.includes(r.verdict)).map((r) => ({ rule: r.rule as string, verdict: r.verdict as string, text: template(r.reason, r.rule as string) }));
    if (fromRules.length > 0) return fromRules;
  }
  // Exemptions (and unreadable exemptions) are decided before any rule runs.
  if (decision.status === 'exempt' || decision.status === 'checking') {
    return decision.reasons.map((r) => ({ rule: 'exemption', verdict: decision.status === 'exempt' ? 'exempt' : 'unknown', text: template(r) }));
  }
  return [];
}

export function classify(kind: Kind, item: Rebuilt, contract: Contract): Judged {
  if (item.kind === 'excluded') {
    return { kind, number: item.number, title: '', author: null, group: 'excluded', excludedFor: item.reason, reasons: [], keys: [], warnings: [], missingData: false };
  }
  const base = { kind, number: item.number, title: item.title, author: item.facts.author.login, reasons: [] as string[], keys: [] as ReasonKey[], warnings: [] as ReasonKey[], missingData: false };
  if (item.facts.draft) return { ...base, group: 'draft' };
  if (!item.baseIsDefault) return { ...base, group: 'other-base' };

  const decision = evaluate(contract, item.facts);
  const keys = keysOf(decision);
  return {
    ...base,
    group: decision.status as Group,
    reasons: decision.reasons,
    keys,
    warnings: decision.results.filter((r) => r.verdict === 'warn').map((r) => ({ rule: r.rule as string, verdict: 'warn', text: template(r.reason, r.rule as string) })),
    missingData: decision.status === 'checking' && (decision.results.some((r) => r.verdict === 'unknown') || decision.results.length === 0),
  };
}
