import { known, parseContract, unknownFact, type Contract, type PullRequestFacts } from '@stackkora/engine';
import type { Rebuilt } from '@stackkora/github';

export function contractOf(rules: Record<string, unknown> = {}, exempt: Record<string, unknown> = {}): Contract {
  const parsed = parseContract({ version: 1, rules, exempt });
  if (!parsed.ok) throw new Error(parsed.errors.join('; '));
  return parsed.contract;
}

/** A PR that passes the default rules apart from the issue link. Tests override only what they are about. */
export function factsOf(overrides: Partial<PullRequestFacts> = {}): PullRequestFacts {
  return {
    number: 7,
    state: 'open',
    draft: false,
    author: { login: 'user-1', isBot: false },
    authorHasWriteAccess: known(false),
    labels: [],
    authorMergedPrs: known(0),
    vouchedLogins: known([]),
    headSha: 'a'.repeat(40),
    baseBranch: 'main',
    defaultBranch: 'main',
    body: known('AI use: none'),
    size: known({ files: 1, additions: 1, deletions: 0 }),
    changedFiles: known(['src/a.ts']),
    linkedIssues: known([{ number: 1, state: 'open', labels: ['accepted'], sameRepository: true }]),
    ci: known({ checkRuns: [], workflowRuns: [] }),
    otherPrs: unknownFact('not rebuilt'),
    ...overrides,
  };
}

export function rebuilt(overrides: Partial<PullRequestFacts> = {}, extra: { baseIsDefault?: boolean; title?: string; ended?: 'merged' | 'closed' } = {}): Rebuilt {
  const facts = factsOf(overrides);
  return { kind: 'rebuilt', number: facts.number, title: extra.title ?? `PR ${facts.number}`, ended: extra.ended ?? 'merged', endedAt: '2026-06-01T12:00:00Z', baseIsDefault: extra.baseIsDefault ?? true, facts };
}
