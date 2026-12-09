import { expect, test } from 'vitest';
import { count, quote, quoteSome } from '../src/quote.ts';

test('wraps plain text in quotes', () => {
  expect(quote('main')).toBe('"main"');
});

test('shows newlines and control characters as escapes, never as real ones', () => {
  expect(quote('a\nb\u0000c')).toBe('"a\\nb\\u0000c"');
});

test('clips long text, as titles and branch names are written by outsiders', () => {
  expect(quote('x'.repeat(41))).toBe(`"${'x'.repeat(40)}…"`);
  expect(quote('x'.repeat(40))).toBe(`"${'x'.repeat(40)}"`);
});

test('quoteSome shows the first few items and counts the rest', () => {
  expect(quoteSome(['a'])).toBe('"a"');
  expect(quoteSome(['a', 'b', 'c'])).toBe('"a", "b", "c"');
  expect(quoteSome(['a', 'b', 'c', 'd', 'e'])).toBe('"a", "b", "c" and 2 more');
});

test('count puts the right form of the word after the number', () => {
  expect(count(1, 'file')).toBe('1 file');
  expect(count(0, 'file')).toBe('0 files');
  expect(count(2, 'line')).toBe('2 lines');
});
