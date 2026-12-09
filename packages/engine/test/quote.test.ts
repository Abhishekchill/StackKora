import { expect, test } from 'vitest';
import { quote } from '../src/quote.ts';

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
