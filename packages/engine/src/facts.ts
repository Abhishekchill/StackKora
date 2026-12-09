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

export type FileChange = { path: string; additions: number; deletions: number };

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

/**
 * A commit status (the older way CircleCI, Jenkins and others report). Statuses of the latest
 * commit are read from the base repository only. `id` grows over time, so the highest id for a
 * context is its current state. `creator` is null for a deleted account.
 */
export type CommitStatus = {
  id: number;
  context: string;
  state: 'success' | 'pending' | 'failure' | 'error';
  headSha: string;
  creator: { login: string; isBot: boolean } | null;
};

/** A workflow run. A fork PR's CI held for approval has one of these, with `action_required`, and no check runs. */
export type WorkflowRun = { name: string; headSha: string; status: Status; conclusion: Conclusion };

/**
 * What the rules need to know about one pull request, as read from GitHub for its
 * latest commit. Facts that come from a separate GitHub request can be unknown.
 * Text here is written by outsiders and must be treated as hostile.
 */
export type PullRequestFacts = {
  number: number;
  state: 'open' | 'closed' | 'merged';
  draft: boolean;
  author: {
    login: string;
    /** The account type is Bot. Only such an account may match a `[bot]` name in the contract. */
    isBot: boolean;
  };
  /**
   * Whether the author has write access to the repository, which exempts them. GitHub's
   * MEMBER and COLLABORATOR labels are not enough: in an organisation a real maintainer
   * can show as MEMBER, but so can a person with no access to the repository.
   */
  authorHasWriteAccess: Fact<boolean>;
  /** Labels on the PR, such as `intake/override`. */
  labels: readonly string[];
  /** Merged PRs by this author in this repository, for `exempt.merged_prs`. */
  authorMergedPrs: Fact<number>;
  /**
   * User names listed in the contract's `exempt.vouched_file`, already read and parsed.
   * A file that does not exist is a known empty list. Only a file that exists but cannot
   * be read is unknown.
   */
  vouchedLogins: Fact<readonly string[]>;
  /** The PR's latest commit. Results for any other commit never count. */
  headSha: string;
  baseBranch: string;
  defaultBranch: string;
  /** The description; empty text when there is none. Unknown when it may have changed since the moment judged. */
  /** The title, as outsider text. Unknown when it was changed after the PR ended and cannot be replayed. */
  title: Fact<string>;
  body: Fact<string>;
  /**
   * Totals, and the same per file. `changes` is complete when its length equals `files`;
   * GitHub lists at most 3000 files, so a bigger PR has a shorter list.
   */
  size: Fact<{ files: number; additions: number; deletions: number; changes: readonly FileChange[] }>;
  changedFiles: Fact<readonly string[]>;
  linkedIssues: Fact<readonly LinkedIssue[]>;
  /** `statuses` is absent when they were not read; a status check then cannot be judged. */
  ci: Fact<{ checkRuns: readonly CheckRun[]; workflowRuns: readonly WorkflowRun[]; statuses?: readonly CommitStatus[] }>;
  /** Other PRs in this repository that close issues, in any state. */
  otherPrs: Fact<readonly OtherPr[]>;
};
