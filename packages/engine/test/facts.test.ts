import { expect, test } from 'vitest';
import { known, unknownFact } from '../src/facts.ts';

test('a known fact carries its value', () => {
  expect(known(['a.ts'])).toEqual({ known: true, value: ['a.ts'] });
});

test('an unknown fact carries the reason it is unknown', () => {
  expect(unknownFact('GitHub did not return the changed files.')).toEqual({
    known: false,
    why: 'GitHub did not return the changed files.',
  });
});

test('an unknown fact without a reason is a mistake in our own code', () => {
  expect(() => unknownFact('')).toThrow('reason');
  expect(() => unknownFact('   ')).toThrow('reason');
});

test('a known value may be falsy: zero, empty text and false are still known', () => {
  expect(known(0).known).toBe(true);
  expect(known('').known).toBe(true);
  expect(known(false).known).toBe(true);
});
