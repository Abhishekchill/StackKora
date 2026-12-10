import { createSign, type KeyObject } from 'node:crypto';
import { checkPath, type FetchLike } from './client.ts';

/**
 * How the GitHub App proves who it is, and gets a short-lived token for ONE repository.
 *
 * - The app JWT is signed (RS256) with the app's private key, backdated 60 s for clock drift, and lives
 *   9 minutes (GitHub allows 10). A new one is signed for every token request; none is kept.
 * - An installation token is requested for one repository and a fixed set of permissions, never the app's
 *   full set. Tokens are kept in memory only, until 5 minutes before the `expires_at` GitHub sent.
 * - Nothing here logs. Errors say what failed (a status and GitHub's own message), never a header, a token
 *   or the key. A token is "any text without whitespace or control characters": GitHub is changing the
 *   format, so no length and no prefix is assumed.
 */
export class AppAuthError extends Error {}

export type PermissionSet = 'read' | 'write';
type Level = 'read' | 'write';

/**
 * `read` is what evaluating needs: the contract and files (contents), pull requests and their reviews, linked
 * issues, check runs, commit statuses and workflow runs. `write` raises two of them for step 8: the gate's
 * check (checks) and its comment and labels (pull requests).
 */
const READ: Record<string, Level> = { metadata: 'read', contents: 'read', issues: 'read', actions: 'read', statuses: 'read', pull_requests: 'read', checks: 'read' };
export const PERMISSIONS: Record<PermissionSet, Record<string, Level>> = {
  read: READ,
  write: { ...READ, checks: 'write', pull_requests: 'write' },
};

export type Target = { installationId: number; repositoryId: number };

const JWT_BACKDATE_SECONDS = 60;
const JWT_LIFE_SECONDS = 480;

export function signAppJwt(appId: string, privateKey: KeyObject, nowMs: number): string {
  const seconds = Math.floor(nowMs / 1000);
  const part = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const unsigned = `${part({ alg: 'RS256', typ: 'JWT' })}.${part({ iat: seconds - JWT_BACKDATE_SECONDS, exp: seconds + JWT_LIFE_SECONDS, iss: appId })}`;
  return `${unsigned}.${createSign('RSA-SHA256').update(unsigned).sign(privateKey, 'base64url')}`;
}

const API = 'https://api.github.com';
const REFRESH_BEFORE_MS = 5 * 60 * 1000;
const MAX_TOKENS = 1000;
/** A token reply is tiny. This only stops a runaway reply from being read into memory in full. */
const MAX_REPLY_CHARS = 64 * 1024;
const TOKEN_SHAPE = /^[\x21-\x7e]+$/;

export type AppAuthOptions = { appId: string; privateKey: KeyObject; fetch?: FetchLike; now?: () => number };

export class GitHubAppAuth {
  // Private fields, so printing or serialising this object shows nothing.
  readonly #appId: string;
  readonly #key: KeyObject;
  readonly #fetch: FetchLike;
  readonly #now: () => number;
  readonly #tokens = new Map<string, { token: string; expiresAt: number }>();
  readonly #pending = new Map<string, Promise<string>>();

  constructor(options: AppAuthOptions) {
    this.#appId = options.appId;
    this.#key = options.privateKey;
    this.#fetch = options.fetch ?? ((url, init) => fetch(url, init));
    this.#now = options.now ?? (() => Date.now());
  }

  /** How many tokens are held (for tests). */
  get size(): number {
    return this.#tokens.size;
  }

  async token(target: Target, set: PermissionSet): Promise<string> {
    return (await this.#obtain(target, set)).token;
  }

  /** Drops one token, for example after GitHub said it is no longer valid. */
  invalidate(target: Target, set: PermissionSet): void {
    this.#tokens.delete(keyOf(target, set));
  }

  /** Drops every token of an installation (it was suspended or removed). */
  forget(installationId: number): void {
    for (const key of this.#tokens.keys()) if (key.startsWith(`${installationId}:`)) this.#tokens.delete(key);
  }

  /**
   * Calls the GitHub API as the app. A 401 on a token that came from the cache means it was revoked or
   * expired early: drop it, fetch a fresh one and send the request once more. A second 401 is returned to
   * the caller, never retried again. Any other answer is returned as it is.
   */
  async request(target: Target, set: PermissionSet, path: string, init: { method?: string; body?: string; headers?: HeadersInit } = {}): Promise<Response> {
    checkPath(path);
    const send = async () => {
      const { token, cached } = await this.#obtain(target, set);
      const headers = new Headers(init.headers);
      headers.set('accept', 'application/vnd.github+json');
      headers.set('x-github-api-version', '2022-11-28');
      headers.set('user-agent', 'stackkora');
      headers.set('authorization', `Bearer ${token}`);
      return { cached, response: await this.#fetch(`${API}${path}`, { ...init, headers }) };
    };
    const first = await send();
    if (first.response.status !== 401 || !first.cached) return first.response;
    this.invalidate(target, set);
    const second = await send();
    if (second.response.status === 401) this.invalidate(target, set);
    return second.response;
  }

  async #obtain(target: Target, set: PermissionSet): Promise<{ token: string; cached: boolean }> {
    const key = keyOf(target, set);
    const held = this.#tokens.get(key);
    if (held !== undefined && held.expiresAt - this.#now() >= REFRESH_BEFORE_MS) return { token: held.token, cached: true };
    let pending = this.#pending.get(key);
    if (pending === undefined) {
      pending = this.#fetchToken(target, set, key).finally(() => this.#pending.delete(key));
      this.#pending.set(key, pending);
    }
    return { token: await pending, cached: false };
  }

  async #fetchToken(target: Target, set: PermissionSet, key: string): Promise<string> {
    const headers = {
      authorization: `Bearer ${signAppJwt(this.#appId, this.#key, this.#now())}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'user-agent': 'stackkora',
      'content-type': 'application/json',
    };
    const body = JSON.stringify({ repository_ids: [target.repositoryId], permissions: PERMISSIONS[set] });
    let status: number;
    let text: string;
    try {
      const response = await this.#fetch(`${API}/app/installations/${target.installationId}/access_tokens`, { method: 'POST', headers, body });
      status = response.status;
      text = await response.text();
    } catch {
      // The original error is dropped on purpose: some fetch errors repeat the request, headers included.
      throw new AppAuthError('could not reach GitHub to get an installation token');
    }
    if (text.length > MAX_REPLY_CHARS) throw new AppAuthError('the reply from GitHub was too big');
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      data = undefined;
    }
    const fields = typeof data === 'object' && data !== null && !Array.isArray(data) ? (data as Record<string, unknown>) : {};
    if (status < 200 || status > 299) {
      const message = typeof fields.message === 'string' ? fields.message.slice(0, 200) : 'no message';
      throw new AppAuthError(`GitHub refused the installation token request (HTTP ${status}): ${message}`);
    }
    const { token, expires_at: expiresAt } = fields;
    if (typeof token !== 'string' || !TOKEN_SHAPE.test(token)) throw new AppAuthError('GitHub sent an installation token that is empty or contains spaces or other unusual characters');
    const expires = typeof expiresAt === 'string' ? Date.parse(expiresAt) : Number.NaN;
    if (Number.isNaN(expires)) throw new AppAuthError('GitHub sent an installation token without a usable expires_at');
    this.#keep(key, token, expires);
    return token;
  }

  #keep(key: string, token: string, expiresAt: number): void {
    const now = this.#now();
    for (const [k, v] of this.#tokens) if (v.expiresAt - now < REFRESH_BEFORE_MS) this.#tokens.delete(k);
    if (expiresAt - now < REFRESH_BEFORE_MS) return; // would never be reused
    if (this.#tokens.size >= MAX_TOKENS) this.#tokens.delete(this.#tokens.keys().next().value as string);
    this.#tokens.set(key, { token, expiresAt });
  }
}

const keyOf = (target: Target, set: PermissionSet) => `${target.installationId}:${target.repositoryId}:${set}`;
