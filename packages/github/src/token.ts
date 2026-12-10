import { execFileSync } from 'node:child_process';
import { isAbsolute, join } from 'node:path';

export class TokenError extends Error {}

/** Runs `gh auth token` directly (no shell). Returns null when gh is missing or not signed in. */
export function ghAuthToken(): string | null {
  try {
    return execFileSync('gh', ['auth', 'token'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000 });
  } catch {
    return null;
  }
}

/**
 * GITHUB_TOKEN first, then `gh auth token`. Messages never contain the token.
 * A token with spaces or line breaks is refused so it cannot add headers to a request. No length is assumed:
 * GitHub is moving to longer tokens.
 */
export function resolveToken(env: Record<string, string | undefined>, runGh: () => string | null = ghAuthToken): string {
  const token = (env['GITHUB_TOKEN']?.trim() || runGh()?.trim()) ?? '';
  if (token === '') throw new TokenError('No GitHub token found. Set GITHUB_TOKEN, or sign in with `gh auth login`.');
  if (!/^[\x21-\x7e]+$/.test(token)) {
    throw new TokenError('The GitHub token looks malformed (it contains spaces or other unusual characters).');
  }
  return token;
}

/** Outside the project: $XDG_CACHE_HOME/stackkora or ~/.cache/stackkora. */
export function defaultCacheDir(env: Record<string, string | undefined>, home: string): string {
  const base = env['XDG_CACHE_HOME'];
  return join(base && isAbsolute(base) ? base : join(home, '.cache'), 'stackkora');
}
