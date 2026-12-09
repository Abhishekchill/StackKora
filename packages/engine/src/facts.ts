/**
 * A fact about a pull request is either known, or unknown with a reason.
 * "Unknown" is never a pass: a rule that needs an unknown fact cannot pass.
 */
export type Fact<T> = { known: true; value: T } | { known: false; why: string };

export const known = <T>(value: T): Fact<T> => ({ known: true, value });

export function unknownFact(why: string): Fact<never> {
  if (why.trim() === '') throw new Error('An unknown fact needs a reason.');
  return { known: false, why };
}

export type LinkedIssue = {
  number: number;
  state: 'open' | 'closed';
  labels: readonly string[];
  /** False for an issue in another repository, which can never carry this project's label. */
  sameRepository: boolean;
};

export type OtherPr = {
  number: number;
  state: 'open' | 'closed' | 'merged';
  /** Numbers of the issues in this repository that it closes. */
  closes: readonly number[];
};

type Status = 'queued' | 'in_progress' | 'completed';
type Conclusion =
  | 'success' | 'failure' | 'neutral' | 'cancelled' | 'skipped' | 'timed_out' | 'action_required' | 'stale'
  | null;

/** `id` grows over time, so when a check re-ran, the highest id is the latest result. */
export type CheckRun = { id: number; name: string; appId: number; headSha: string; status: Status; conclusion: Conclusion };

/** A workflow run. A fork PR's CI held for approval has one of these, with `action_required`, and no check runs. */
export type WorkflowRun = { name: string; headSha: string; status: Status; conclusion: Conclusion };

/**
 * What the rules need to know about one pull request, as read from GitHub for its
 * latest commit. Facts that come from a separate GitHub request can be unknown.
 * Text here is written by outsiders and must be treated as hostile.
 */
export type PullRequestFacts = {
  number: number;
  /** The PR's latest commit. Results for any other commit never count. */
  headSha: string;
  baseBranch: string;
  defaultBranch: string;
  /** The description; empty text when there is none. */
  body: string;
  size: Fact<{ files: number; additions: number; deletions: number }>;
  changedFiles: Fact<readonly string[]>;
  linkedIssues: Fact<readonly LinkedIssue[]>;
  ci: Fact<{ checkRuns: readonly CheckRun[]; workflowRuns: readonly WorkflowRun[] }>;
  /** Other PRs in this repository that close issues, in any state. */
  otherPrs: Fact<readonly OtherPr[]>;
};
