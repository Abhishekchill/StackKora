import { describe, expect, test } from 'vitest';
import { known, unknownFact } from '../src/facts.ts';
import { queue } from '../src/queue.ts';
import { entry } from './helpers.ts';

const stateOf = (result: ReturnType<typeof queue>, number: number) => result.places.find((p) => p.number === number);
const ready = (...numbers: number[]) => numbers;

describe('slots and order', () => {
  test('at most `slots` PRs are ready; the rest wait, with a place', () => {
    const result = queue(2, [entry(1), entry(2), entry(3), entry(4)], 1000);
    expect(result.ready).toEqual([1, 2]);
    expect(result.waiting).toEqual([3, 4]);
    expect(stateOf(result, 3)).toMatchObject({ state: 'waiting', position: 1 });
    expect(stateOf(result, 4)).toMatchObject({ state: 'waiting', position: 2 });
  });

  test('order is by the time a PR first became eligible, then by number', () => {
    const result = queue(2, [entry(1, { firstEligibleAt: 300 }), entry(9, { firstEligibleAt: 100 }), entry(5, { firstEligibleAt: 100 }), entry(2, { firstEligibleAt: 200 })], 1000);
    expect(result.ready).toEqual([5, 9]);
    expect(result.waiting).toEqual([2, 1]);
  });

  test('a PR that is eligible for the first time gets the current time, and the others keep theirs', () => {
    const result = queue(5, [entry(1, { firstEligibleAt: 100 }), entry(2), entry(3, { firstEligibleAt: 50 })], 1000);
    expect(result.places.map((p) => [p.number, p.firstEligibleAt])).toEqual([[1, 100], [2, 1000], [3, 50]]);
  });

  test('PRs that are not eligible get no time', () => {
    const result = queue(5, [entry(1, { status: 'needs-work' }), entry(2, { status: 'checking' })], 1000);
    expect(result.places.map((p) => p.firstEligibleAt)).toEqual([null, null]);
  });

  test('the same input in any order gives the same output', () => {
    const entries = [entry(4), entry(2, { firstEligibleAt: 10 }), entry(9, { wasReady: true, firstEligibleAt: 5 }), entry(1)];
    expect(queue(2, [...entries].reverse(), 77)).toEqual(queue(2, entries, 77));
  });

  test('places come back sorted by PR number', () => {
    expect(queue(1, [entry(9), entry(3), entry(5)], 1).places.map((p) => p.number)).toEqual([3, 5, 9]);
  });

  test('an empty list gives an empty queue', () => {
    expect(queue(3, [], 1)).toEqual({ places: [], ready: [], waiting: [], maintainerReview: [] });
  });

  test('does not change its input', () => {
    const entries = Object.freeze([Object.freeze(entry(1)), Object.freeze(entry(2))]);
    expect(() => queue(1, entries, 5)).not.toThrow();
    expect(entries[0]?.firstEligibleAt).toBeNull();
  });
});

describe('reasons', () => {
  test('ready and waiting', () => {
    const result = queue(1, [entry(1), entry(2)], 1);
    expect(stateOf(result, 1)?.reason).toBe('This pull request is ready for maintainer review.');
    expect(stateOf(result, 2)?.reason).toBe('This pull request is waiting for a review slot. It is number 1 in the queue.');
  });
});

describe('a PR that leaves frees its slot', () => {
  test.each(['needs-work', 'not-evaluated', 'exempt'] as const)('%s', (status) => {
    const result = queue(
      2,
      [entry(1, { wasReady: true, firstEligibleAt: 10, status }), entry(2, { wasReady: true, firstEligibleAt: 20 }), entry(3, { firstEligibleAt: 30 })],
      100,
    );
    expect(result.ready).toEqual([2, 3]);
    expect(stateOf(result, 1)).toMatchObject({ state: 'none', position: null });
  });

  test('closed, merged and draft PRs all arrive as not-evaluated and leave', () => {
    expect(queue(1, [entry(1, { wasReady: true, firstEligibleAt: 1, status: 'not-evaluated' }), entry(2)], 5).ready).toEqual([2]);
  });

  test('the slot goes to the earliest waiting PR', () => {
    const result = queue(
      1,
      [entry(1, { wasReady: true, firstEligibleAt: 10, status: 'needs-work' }), entry(2, { firstEligibleAt: 40 }), entry(3, { firstEligibleAt: 30 })],
      100,
    );
    expect(result.ready).toEqual([3]);
    expect(result.waiting).toEqual([2]);
  });
});

describe('a PR that comes back keeps its place and never pushes out a ready PR', () => {
  test('it waits at the front while the slot is taken', () => {
    const result = queue(1, [entry(10, { wasReady: true, firstEligibleAt: 500 }), entry(2, { firstEligibleAt: 100 }), entry(3, { firstEligibleAt: 300 })], 1000);
    expect(result.ready).toEqual([10]);
    expect(result.waiting).toEqual([2, 3]);
    expect(stateOf(result, 2)).toMatchObject({ position: 1, firstEligibleAt: 100 });
  });

  test('when the ready PR leaves, the returning one is next, ahead of later PRs', () => {
    const result = queue(
      1,
      [entry(10, { wasReady: true, firstEligibleAt: 500, status: 'needs-work' }), entry(2, { firstEligibleAt: 100 }), entry(3, { firstEligibleAt: 300 })],
      1000,
    );
    expect(result.ready).toEqual([2]);
  });

  test('after failing a rule and passing again it has the original time, not a new one', () => {
    const afterFailing = queue(3, [entry(4, { firstEligibleAt: 100, status: 'needs-work' })], 2000);
    expect(afterFailing.places[0]?.firstEligibleAt).toBe(100);
    const backAgain = queue(3, [entry(4, { firstEligibleAt: afterFailing.places[0]?.firstEligibleAt ?? null })], 9000);
    expect(backAgain.places[0]?.firstEligibleAt).toBe(100);
  });
});

describe('a PR that is already ready stays ready while its checks finish', () => {
  test.each(['checking', 'approve-ci'] as const)('%s keeps the slot', (status) => {
    const result = queue(1, [entry(1, { wasReady: true, firstEligibleAt: 10, status }), entry(2, { firstEligibleAt: 5 })], 100);
    expect(result.ready).toEqual([1]);
    expect(stateOf(result, 1)?.reason).toBe('This pull request keeps its review slot while its checks finish.');
  });

  test('but a PR that was not ready is not queued while it is checking', () => {
    const result = queue(2, [entry(1, { status: 'checking', firstEligibleAt: 10 }), entry(2)], 100);
    expect(result.ready).toEqual([2]);
    expect(stateOf(result, 1)).toMatchObject({ state: 'none', firstEligibleAt: 10 });
  });
});

describe('changes requested', () => {
  const requested = (sha: string, again = false) => known({ changesRequestedOnSha: sha, reReviewRequested: again });

  test('a PR with changes requested on its current commit is not eligible, and frees its slot', () => {
    const result = queue(1, [entry(1, { wasReady: true, firstEligibleAt: 10, headSha: 'a', review: requested('a') }), entry(2, { firstEligibleAt: 20 })], 100);
    expect(result.ready).toEqual([2]);
    expect(stateOf(result, 1)).toMatchObject({
      state: 'none',
      reason: 'Changes were requested. This pull request can return to the queue after a new commit or a new review request.',
    });
  });

  test('a new commit makes it eligible again, at its original place', () => {
    const result = queue(1, [entry(1, { firstEligibleAt: 10, headSha: 'b', review: requested('a') }), entry(2, { firstEligibleAt: 20 })], 100);
    expect(result.ready).toEqual([1]);
  });

  test('a re-requested review makes it eligible again', () => {
    const result = queue(1, [entry(1, { firstEligibleAt: 10, headSha: 'a', review: requested('a', true) })], 100);
    expect(result.ready).toEqual([1]);
  });

  test('changes requested on an earlier commit no longer block', () => {
    expect(queue(1, [entry(1, { headSha: 'c', review: requested('a') })], 100).ready).toEqual([1]);
  });

  test('a PR that has not been eligible before gets no time while blocked', () => {
    const result = queue(1, [entry(1, { headSha: 'a', review: requested('a') })], 100);
    expect(result.places[0]).toMatchObject({ state: 'none', firstEligibleAt: null });
  });

  test('a blocked PR does not hold a slot even while its checks are running', () => {
    const result = queue(1, [entry(1, { status: 'checking', wasReady: true, firstEligibleAt: 10, headSha: 'a', review: requested('a') })], 100);
    expect(result.places[0]?.state).toBe('none');
  });

  describe('when the review state cannot be read', () => {
    const unreadable = unknownFact('Could not read the reviews.');
    test('a ready PR keeps its slot rather than lose it to a bad read', () => {
      expect(queue(1, [entry(1, { wasReady: true, firstEligibleAt: 10, review: unreadable })], 100).ready).toEqual([1]);
    });
    test('a PR that was not ready is not promoted, and the contributor is not blamed', () => {
      const result = queue(2, [entry(1, { firstEligibleAt: 10, review: unreadable }), entry(2)], 100);
      expect(result.ready).toEqual([2]);
      expect(stateOf(result, 1)).toMatchObject({
        state: 'none',
        reason: 'The review state could not be read, so this pull request was not queued. This is not a problem with your pull request.',
        firstEligibleAt: 10,
      });
    });
  });
});

describe('exempt pull requests never use a slot and never appear in the queue', () => {
  test('exempt, even if it was ready before', () => {
    const result = queue(1, [entry(1, { status: 'exempt', wasReady: true, firstEligibleAt: 5 }), entry(2)], 100);
    expect(result.ready).toEqual([2]);
    expect(stateOf(result, 1)).toMatchObject({ state: 'none', reason: 'Exempt pull requests skip the queue.' });
  });
});

describe('fewer slots than PRs that hold one', () => {
  test('the latest are sent back to waiting; the earliest keep their slot', () => {
    const result = queue(2, [entry(1, { wasReady: true, firstEligibleAt: 10 }), entry(2, { wasReady: true, firstEligibleAt: 20 }), entry(3, { wasReady: true, firstEligibleAt: 30 })], 100);
    expect(result.ready).toEqual(ready(1, 2));
    expect(result.waiting).toEqual([3]);
  });

  test('a PR that cannot wait (its checks are running) is simply out', () => {
    const result = queue(1, [entry(1, { wasReady: true, firstEligibleAt: 10 }), entry(2, { wasReady: true, firstEligibleAt: 20, status: 'checking' })], 100);
    expect(result.ready).toEqual([1]);
    expect(stateOf(result, 2)?.state).toBe('none');
  });

  test('more slots than PRs is fine', () => {
    expect(queue(50, [entry(1), entry(2)], 1).ready).toEqual([1, 2]);
  });
});

describe('why a PR is not in the queue', () => {
  test.each([
    ['needs-work', 'This pull request is not in the queue because its status is "needs-work".'],
    ['checking', 'This pull request is not in the queue because its status is "checking".'],
    ['approve-ci', 'This pull request is not in the queue because its status is "approve-ci".'],
    ['not-evaluated', 'Closed, merged and draft pull requests are not queued.'],
  ] as const)('%s', (status, reason) => {
    expect(queue(1, [entry(1, { status })], 1).places[0]).toMatchObject({ state: 'none', reason });
  });
});

describe('bad input is a mistake in our own code', () => {
  test.each([0, -1, 1.5, Number.NaN])('slots %j', (slots) => {
    expect(() => queue(slots, [], 1)).toThrow(RangeError);
  });
  test.each([Number.NaN, Number.POSITIVE_INFINITY])('time %j', (now) => {
    expect(() => queue(1, [], now)).toThrow(RangeError);
  });
  test('the same PR twice', () => {
    expect(() => queue(1, [entry(1), entry(1)], 1)).toThrow('#1');
  });
});

describe('maintainer-review is shown apart from the queue', () => {
  test('it takes no slot and is listed separately, in PR number order', () => {
    const result = queue(1, [entry(9, { status: 'maintainer-review' }), entry(3, { status: 'maintainer-review' }), entry(5)], 1000);
    expect(result.ready).toEqual([5]);
    expect(result.waiting).toEqual([]);
    expect(result.maintainerReview).toEqual([3, 9]);
    expect(stateOf(result, 3)).toMatchObject({ state: 'none', position: null, firstEligibleAt: null });
    expect(stateOf(result, 3)?.reason).toBe('This pull request changes protected files, so it waits for a maintainer\'s decision. It is not in the review queue.');
  });

  test('a ready PR that starts touching protected files frees its slot', () => {
    const result = queue(1, [entry(1, { status: 'maintainer-review', wasReady: true, firstEligibleAt: 10 }), entry(2, { firstEligibleAt: 20 })], 1000);
    expect(result.ready).toEqual([2]);
    expect(result.maintainerReview).toEqual([1]);
  });

  test('it keeps its original time, so it returns to its place when it becomes eligible again', () => {
    const result = queue(1, [entry(1, { status: 'maintainer-review', firstEligibleAt: 10 }), entry(2, { firstEligibleAt: 20 })], 1000);
    expect(stateOf(result, 1)?.firstEligibleAt).toBe(10);
  });

  test('no PR needs a maintainer: the list is empty', () => {
    expect(queue(2, [entry(1)], 1000).maintainerReview).toEqual([]);
  });
});
