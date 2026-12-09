import { parseContract, type Contract } from '../src/contract.ts';
import { known, type PullRequestFacts } from '../src/facts.ts';

/** Facts for an ordinary, harmless PR. Tests override only what they are about. */
/** A size fact with a made-up per-file list that adds up to the totals. */
export function sized(files: number, additions: number, deletions: number) {
  const length = Number.isInteger(files) && files >= 0 && files < 100_000 ? files : 0;
  const changes = Array.from({ length }, (_, i) => ({
    path: `src/f${i}.ts`,
    additions: i === 0 ? additions : 0,
    deletions: i === 0 ? deletions : 0,
  }));
  return known({ files, additions, deletions, changes });
}

export function makeFacts(overrides: Partial<PullRequestFacts> = {}): PullRequestFacts {
  return {
    number: 7,
    state: 'open',
    draft: false,
    author: { login: 'newbie', isBot: false },
    authorHasWriteAccess: known(false),
    labels: [],
    authorMergedPrs: known(0),
    vouchedLogins: known([]),
    headSha: 'sha-new',
    baseBranch: 'main',
    defaultBranch: 'main',
    title: known('A title'),
    body: known(''),
    size: sized(1, 1, 0),
    changedFiles: known(['src/a.ts']),
    linkedIssues: known([]),
    ci: known({ checkRuns: [], workflowRuns: [] }),
    otherPrs: known([]),
    ...overrides,
  };
}

/** An ordinary PR that meets the default rules: it closes one open, accepted issue. */
export function goodFacts(overrides: Partial<PullRequestFacts> = {}): PullRequestFacts {
  return makeFacts({
    linkedIssues: known([{ number: 1, state: 'open', labels: ['accepted'], sameRepository: true }]),
    ...overrides,
  });
}

export function contractOf(overrides: Record<string, unknown> = {}): Contract {
  const parsed = parseContract({ version: 1, ...overrides });
  if (!parsed.ok) throw new Error(`Bad test contract: ${parsed.errors.join('; ')}`);
  return parsed.contract;
}

import type { QueueEntry } from '../src/queue.ts';

/** A queue entry for an eligible PR that has never been in the queue. Tests override only what they are about. */
export function entry(number: number, overrides: Partial<QueueEntry> = {}): QueueEntry {
  return {
    number,
    status: 'eligible',
    headSha: 'sha-1',
    firstEligibleAt: null,
    wasReady: false,
    review: known({ changesRequestedOnSha: null, reReviewRequested: false }),
    ...overrides,
  };
}
