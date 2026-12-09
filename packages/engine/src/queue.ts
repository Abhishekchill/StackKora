import type { Status } from './decision.ts';
import type { Fact } from './facts.ts';

export type QueueEntry = {
  number: number;
  /** The status from `evaluate`. Only `eligible` PRs enter the queue. */
  status: Status;
  /** The PR's latest commit. */
  headSha: string;
  /** When this PR first became eligible (milliseconds), as stored after the last run. Null if never. */
  firstEligibleAt: number | null;
  /** Whether the PR held a review slot after the last run. */
  wasReady: boolean;
  /**
   * The latest review decision. `changesRequestedOnSha` is the commit the blocking
   * review was written against, or null when no changes are requested.
   */
  review: Fact<{ changesRequestedOnSha: string | null; reReviewRequested: boolean }>;
};

export type QueueState = 'ready' | 'waiting' | 'none';

export type QueuePlace = {
  number: number;
  state: QueueState;
  /** 1 for the next PR to get a slot. Null unless waiting. */
  position: number | null;
  /** To be stored and passed back in next time. Never changes once set. */
  firstEligibleAt: number | null;
  /** Plain words for the contributor. */
  reason: string;
};

export type QueueResult = {
  /** One place per input PR, sorted by PR number. */
  places: QueuePlace[];
  /** Ready PRs, earliest first. */
  ready: number[];
  /** Waiting PRs, in the order they will get a slot. */
  waiting: number[];
  /** PRs waiting for a maintainer's decision about protected files. They use no slot. Ascending PR number. */
  maintainerReview: number[];
};

const HOLDS_SLOT_WHILE_CHECKING: readonly Status[] = ['eligible', 'checking', 'approve-ci'];

/**
 * Who gets the review slots. A pure function: the current time is passed in, and the
 * same input always gives the same output, in any order.
 *
 * - At most `slots` PRs are ready.
 * - PRs are ordered by the time they first became eligible, then by PR number.
 * - A PR that is already ready keeps its slot while it stays eligible, or while its
 *   checks or its review state are being worked out. A PR that comes back keeps its
 *   original time, so it waits near the front, but it never pushes out a ready PR.
 * - A PR that fails a rule, waits for maintainer review, is closed, merged, a draft or exempt, or has changes
 *   requested on its current commit, leaves and frees its slot. Changes requested
 *   stop counting after a new commit or a re-requested review.
 * - If there are fewer slots than PRs holding one, the latest are sent back to waiting.
 *
 * ponytail: a PR whose checks are running or review is unreadable is out of the queue (keeping its time) unless it already held a slot; add a "pending" queue state if that confuses people.
 */
export function queue(slots: number, entries: readonly QueueEntry[], now: number): QueueResult {
  if (!Number.isInteger(slots) || slots < 1) throw new RangeError('The number of review slots must be a whole number, at least 1.');
  if (!Number.isFinite(now)) throw new RangeError('The current time must be a finite number.');
  const seen = new Set<number>();
  for (const { number } of entries) {
    if (seen.has(number)) throw new Error(`Pull request #${number} appears twice in the queue input.`);
    seen.add(number);
  }

  const work = entries.map((e) => {
    const review = e.review;
    const blocked =
      review.known &&
      review.value.changesRequestedOnSha !== null &&
      review.value.changesRequestedOnSha === e.headSha &&
      !review.value.reReviewRequested;
    const reviewUnknown = !review.known;
    const candidate = e.status === 'eligible' && !blocked && !reviewUnknown;
    return {
      e,
      blocked,
      reviewUnknown,
      candidate,
      mayKeep: e.wasReady && !blocked && HOLDS_SLOT_WHILE_CHECKING.includes(e.status),
      firstEligibleAt: e.firstEligibleAt ?? (candidate ? now : null),
    };
  });
  type Item = (typeof work)[number];

  const earlier = (a: Item, b: Item) => (a.firstEligibleAt ?? now) - (b.firstEligibleAt ?? now) || a.e.number - b.e.number;

  const kept = new Set(work.filter((w) => w.mayKeep).sort(earlier).slice(0, slots).map((w) => w.e.number));
  const line = work.filter((w) => w.candidate && !kept.has(w.e.number)).sort(earlier);
  const promoted = new Set(line.slice(0, slots - kept.size).map((w) => w.e.number));
  const waiting = line.filter((w) => !promoted.has(w.e.number));

  const places = work
    .map((w): QueuePlace => {
      const { number, status } = w.e;
      const place = (state: QueueState, position: number | null, reason: string): QueuePlace => ({
        number,
        state,
        position,
        firstEligibleAt: w.firstEligibleAt,
        reason,
      });

      if (kept.has(number)) {
        return place(
          'ready',
          null,
          status === 'eligible' ? READY : 'This pull request keeps its review slot while its checks finish.',
        );
      }
      if (promoted.has(number)) return place('ready', null, READY);
      const index = waiting.indexOf(w);
      if (index >= 0) {
        return place('waiting', index + 1, `This pull request is waiting for a review slot. It is number ${index + 1} in the queue.`);
      }
      return place('none', null, whyNot(w));
    })
    .sort((a, b) => a.number - b.number);

  return {
    places,
    ready: work.filter((w) => kept.has(w.e.number) || promoted.has(w.e.number)).sort(earlier).map((w) => w.e.number),
    waiting: waiting.map((w) => w.e.number),
    maintainerReview: work.filter((w) => w.e.status === 'maintainer-review').map((w) => w.e.number).sort((a, b) => a - b),
  };
}

const READY = 'This pull request is ready for maintainer review.';

function whyNot(w: { e: QueueEntry; blocked: boolean; reviewUnknown: boolean }): string {
  const { status } = w.e;
  if (status === 'exempt') return 'Exempt pull requests skip the queue.';
  if (status === 'maintainer-review') {
    return 'This pull request changes protected files, so it waits for a maintainer\'s decision. It is not in the review queue.';
  }
  if (status === 'not-evaluated') return 'Closed, merged and draft pull requests are not queued.';
  if (w.blocked && status !== 'needs-work') {
    return 'Changes were requested. This pull request can return to the queue after a new commit or a new review request.';
  }
  if (w.reviewUnknown && status === 'eligible') {
    return 'The review state could not be read, so this pull request was not queued. This is not a problem with your pull request.';
  }
  return `This pull request is not in the queue because its status is "${status}".`;
}
