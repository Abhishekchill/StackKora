import { parseContract, type Contract } from '../src/contract.ts';
import { known, type PullRequestFacts } from '../src/facts.ts';

/** Facts for an ordinary, harmless PR. Tests override only what they are about. */
export function makeFacts(overrides: Partial<PullRequestFacts> = {}): PullRequestFacts {
  return {
    number: 7,
    state: 'open',
    draft: false,
    author: { login: 'newbie', isBot: false, association: 'NONE' },
    labels: [],
    authorMergedPrs: known(0),
    vouchedLogins: known([]),
    headSha: 'sha-new',
    baseBranch: 'main',
    defaultBranch: 'main',
    body: '',
    size: known({ files: 1, additions: 1, deletions: 0 }),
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
