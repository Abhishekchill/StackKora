import { describe, expect, test } from 'vitest';
import { known, unknownFact } from '../src/facts.ts';
import { queue, type QueueEntry, type QueueResult } from '../src/queue.ts';
import type { Status } from '../src/decision.ts';

/** A small, repeatable random number generator, so a failure can be replayed from its seed. */
function random(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const STATUSES: Status[] = ['eligible', 'eligible', 'eligible', 'eligible', 'needs-work', 'checking', 'approve-ci', 'exempt', 'not-evaluated'];

type Sim = { number: number; status: Status; headSha: string; changes: string | null; again: boolean; reviewUnknown: boolean; firstEligibleAt: number | null; wasReady: boolean };

const blocked = (s: Sim) => s.changes !== null && s.changes === s.headSha && !s.again && !s.reviewUnknown;
const entryOf = (s: Sim): QueueEntry => ({
  number: s.number,
  status: s.status,
  headSha: s.headSha,
  firstEligibleAt: s.firstEligibleAt,
  wasReady: s.wasReady,
  review: s.reviewUnknown ? unknownFact('Could not read the reviews.') : known({ changesRequestedOnSha: s.changes, reReviewRequested: s.again }),
});
const isCandidate = (s: Sim) => s.status === 'eligible' && !blocked(s) && !s.reviewUnknown;
const canKeepSlot = (s: Sim) => s.wasReady && !blocked(s) && (s.status === 'eligible' || s.status === 'checking' || s.status === 'approve-ci');
const before = (a: { t: number; n: number }, b: { t: number; n: number }) => a.t < b.t || (a.t === b.t && a.n < b.n);

function check(seed: number) {
  const rand = random(seed);
  const pick = <T>(items: readonly T[]) => items[Math.floor(rand() * items.length)] as T;
  const count = 1 + Math.floor(rand() * 12);
  const sims: Sim[] = Array.from({ length: count }, (_, i) => ({
    number: i + 1, status: pick(STATUSES), headSha: 'a', changes: null, again: false, reviewUnknown: false, firstEligibleAt: null, wasReady: false,
  }));
  let now = 1000;
  let slots = 1 + Math.floor(rand() * 4);

  for (let step = 0; step < 40; step++) {
    // Things that happen between two runs.
    now += Math.floor(rand() * 4); // zero is allowed, so ties happen
    if (rand() < 0.15) slots = 1 + Math.floor(rand() * 4);
    for (const s of sims) {
      if (rand() < 0.3) s.status = pick(STATUSES);
      if (rand() < 0.15) { s.headSha = `sha${step}`; s.again = false; }
      if (rand() < 0.15) s.changes = rand() < 0.7 ? s.headSha : 'old';
      if (rand() < 0.1) s.again = !s.again;
      s.reviewUnknown = rand() < 0.07;
    }

    const input = sims.map(entryOf);
    const shuffled = [...input].sort(() => rand() - 0.5);
    const result: QueueResult = queue(slots, shuffled, now);
    const where = `seed ${seed}, step ${step}`;
    const place = (n: number) => {
      const found = result.places.find((p) => p.number === n);
      if (!found) throw new Error(`${where}: #${n} was lost`);
      return found;
    };

    // Determinism: same input, same output, whatever the order.
    expect(queue(slots, input, now), where).toEqual(result);

    // No PR lost or duplicated, and a fixed order.
    expect(result.places.map((p) => p.number), where).toEqual(sims.map((s) => s.number));

    const readyNow = result.places.filter((p) => p.state === 'ready');
    const waitingNow = result.places.filter((p) => p.state === 'waiting');
    expect(result.ready.slice().sort(), where).toEqual(readyNow.map((p) => p.number).sort());
    expect(result.waiting.slice().sort(), where).toEqual(waitingNow.map((p) => p.number).sort());

    // Never more ready than slots.
    expect(readyNow.length, where).toBeLessThanOrEqual(slots);

    // Nobody is waiting while a slot is free.
    if (readyNow.length < slots) expect(waitingNow, where).toEqual([]);

    // Exempt, closed and failing PRs are never in the queue; waiting PRs are all candidates.
    for (const s of sims) {
      const p = place(s.number);
      if (['exempt', 'not-evaluated', 'needs-work'].includes(s.status)) expect(p.state, `${where} #${s.number}`).toBe('none');
      if (p.state === 'waiting') expect(isCandidate(s), `${where} #${s.number}`).toBe(true);
      if (p.state === 'ready') expect(isCandidate(s) || canKeepSlot(s), `${where} #${s.number}`).toBe(true);
      if (blocked(s)) expect(p.state, `${where} #${s.number} is blocked`).toBe('none');
    }

    // First-eligible times: set once, then never change.
    for (const s of sims) {
      const p = place(s.number);
      if (s.firstEligibleAt !== null) expect(p.firstEligibleAt, where).toBe(s.firstEligibleAt);
      else expect(p.firstEligibleAt, where).toBe(isCandidate(s) ? now : null);
    }
    const simOf = (n: number) => {
      const found = sims.find((s) => s.number === n);
      if (!found) throw new Error(`${where}: #${n} is unknown`);
      return found;
    };
    const key = (n: number) => ({ t: place(n).firstEligibleAt as number, n });

    // Waiting positions are 1, 2, 3... in order of time, then number.
    result.waiting.forEach((n, i) => expect(place(n).position, where).toBe(i + 1));
    expect(result.waiting, where).toEqual(waitingNow.slice().sort((a, b) => (before(key(a.number), key(b.number)) ? -1 : 1)).map((p) => p.number));

    // A ready PR is not pushed out: those that may keep a slot are the earliest ones that fit.
    const keepers = sims.filter(canKeepSlot).sort((a, b) => (before({ t: a.firstEligibleAt ?? now, n: a.number }, { t: b.firstEligibleAt ?? now, n: b.number }) ? -1 : 1));
    for (const s of keepers.slice(0, slots)) expect(place(s.number).state, `${where} #${s.number} keeps its slot`).toBe('ready');

    // Newly ready PRs are the earliest eligible ones that fit: earlier than everyone still waiting.
    for (const p of readyNow.filter((r) => !simOf(r.number).wasReady)) {
      for (const w of waitingNow) expect(before(key(p.number), key(w.number)), `${where} #${p.number} before #${w.number}`).toBe(true);
    }

    // With nobody holding a slot yet, the ready PRs are exactly the first ones in line.
    if (!sims.some((s) => s.wasReady)) {
      const line = sims.filter(isCandidate).map((s) => s.number).sort((a, b) => (before(key(a), key(b)) ? -1 : 1));
      expect(result.ready.slice().sort((a, b) => a - b), where).toEqual(line.slice(0, slots).sort((a, b) => a - b));
    }

    // What the caller would store for next time.
    for (const s of sims) {
      const p = place(s.number);
      s.firstEligibleAt = p.firstEligibleAt;
      s.wasReady = p.state === 'ready';
    }
  }
}

describe('the queue, over random histories', () => {
  test('every rule holds after every step, in 300 histories of 40 steps', () => {
    for (let seed = 1; seed <= 300; seed++) check(seed);
  });
});
