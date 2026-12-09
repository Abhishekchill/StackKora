import { known, type PullRequestFacts } from '../src/facts.ts';

/** Facts for an ordinary, harmless PR. Tests override only what they are about. */
export function makeFacts(overrides: Partial<PullRequestFacts> = {}): PullRequestFacts {
  return {
    number: 7,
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
