import { describe, expect, it } from 'vitest';
import { defaultCacheDir, resolveToken } from '../src/token.ts';

const CANARY = 'ghp_CANARYCANARYCANARYCANARYCANARY123456';

describe('resolveToken', () => {
  it('uses GITHUB_TOKEN first and does not run gh', () => {
    let ran = false;
    const token = resolveToken({ GITHUB_TOKEN: CANARY }, () => {
      ran = true;
      return 'other';
    });
    expect(token).toBe(CANARY);
    expect(ran).toBe(false);
  });

  it('falls back to gh auth token', () => {
    expect(resolveToken({}, () => `${CANARY}\n`)).toBe(CANARY);
    expect(resolveToken({ GITHUB_TOKEN: '   ' }, () => CANARY)).toBe(CANARY);
  });

  it('fails with a helpful message when there is no token', () => {
    expect(() => resolveToken({}, () => null)).toThrow(/GITHUB_TOKEN/);
    expect(() => resolveToken({}, () => '')).toThrow(/GITHUB_TOKEN/);
  });

  it('refuses a malformed token without repeating it', () => {
    for (const bad of [`${CANARY} extra`, `${CANARY}\nX-Evil: 1`, 'tok\u0000en']) {
      let message = '';
      try {
        resolveToken({ GITHUB_TOKEN: bad }, () => null);
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).toMatch(/malformed/);
      expect(message).not.toContain('CANARY');
      expect(message).not.toContain('Evil');
    }
  });
});

describe('token length', () => {
  it('assumes no length: GitHub is moving to longer tokens (about 520 characters)', () => {
    for (const length of [20, 255, 256, 520, 4000]) expect(resolveToken({ GITHUB_TOKEN: 'a'.repeat(length) }, () => null)).toBe('a'.repeat(length));
  });
});

describe('defaultCacheDir', () => {
  it('uses XDG_CACHE_HOME, else ~/.cache, and is always absolute', () => {
    expect(defaultCacheDir({ XDG_CACHE_HOME: '/x/cache' }, '/home/a')).toBe('/x/cache/stackkora');
    expect(defaultCacheDir({}, '/home/a')).toBe('/home/a/.cache/stackkora');
    expect(defaultCacheDir({ XDG_CACHE_HOME: 'relative' }, '/home/a')).toBe('/home/a/.cache/stackkora');
  });
});
