import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';

const API = 'https://api.github.com';

export class GitHubError extends Error {
  readonly status: number | undefined;
  // No parameter properties: Node runs this file with type stripping only.
  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }
}

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export type ClientOptions = {
  token: string;
  /** Absolute folder for cached answers. Never inside the project. */
  cacheDir: string;
  fetch?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /** How long a GraphQL answer is reused. GraphQL has no ETag, so it needs a time limit. */
  graphqlTtlMs?: number;
  /** Wait for the reset when this few requests are left. */
  reserve?: number;
  /** Stop instead of waiting longer than this. */
  maxWaitMs?: number;
  maxRetries?: number;
};

export type Usage = { requests: number; notModified: number; cacheHits: number; waitedMs: number };
export type Window = { limit: number; used: number; remaining: number; reset: number };
export type RateLimits = Record<'core' | 'graphql' | 'search', Window>;
export type GraphqlResult = { data: Record<string, unknown>; errors?: { type?: string; message?: string }[] };

type CacheEntry = { etag?: string; fetchedAt: number; body: unknown };

/** Points spent between two snapshots, per resource; null if the window reset in between. */
export function costBetween(before: RateLimits, after: RateLimits): Record<keyof RateLimits, number | null> {
  const one = (k: keyof RateLimits) => (before[k].reset === after[k].reset ? after[k].used - before[k].used : null);
  return { core: one('core'), graphql: one('graphql'), search: one('search') };
}

export function checkPath(path: string): void {
  const [pathOnly = ''] = path.split('?');
  if (!/^\/[A-Za-z0-9._~\-/?=&%,:+]+$/.test(path) || path.includes('//') || pathOnly.includes('..')) {
    throw new GitHubError('Refusing a request: the path is not a plain GitHub API path.');
  }
}

const resourceOf = (path: string) => (path === '/graphql' ? 'graphql' : path.startsWith('/search') ? 'search' : 'core');

export function createClient(options: ClientOptions) {
  const { token, cacheDir } = options;
  if (!isAbsolute(cacheDir)) throw new Error('The cache folder must be an absolute path.');
  const doFetch: FetchLike = options.fetch ?? ((url, init) => fetch(url, init));
  const sleep = options.sleep ?? ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = options.now ?? (() => Date.now());
  const graphqlTtlMs = options.graphqlTtlMs ?? 60 * 60 * 1000;
  const reserve = options.reserve ?? 10;
  const maxWaitMs = options.maxWaitMs ?? 65 * 60 * 1000;
  const maxRetries = options.maxRetries ?? 3;

  const usage: Usage = { requests: 0, notModified: 0, cacheHits: 0, waitedMs: 0 };
  const lastSeen = new Map<string, { remaining: number; reset: number }>();

  const redact = (text: string) => text.split(token).join('[token]');
  const fail = (message: string, status?: number) => new GitHubError(redact(message), status);

  // ponytail: no size limit on the cache folder, add pruning if it grows.
  function readCache(key: string): CacheEntry | null {
    try {
      const entry = JSON.parse(readFileSync(join(cacheDir, `${key}.json`), 'utf8')) as CacheEntry;
      return typeof entry.fetchedAt === 'number' && 'body' in entry ? entry : null;
    } catch {
      return null;
    }
  }

  function writeCache(key: string, entry: CacheEntry): void {
    // A cache is an optimisation: if it cannot be written, carry on without it.
    try {
      mkdirSync(cacheDir, { recursive: true, mode: 0o700 });
      chmodSync(cacheDir, 0o700);
      const temp = join(cacheDir, `${key}.${process.pid}.tmp`);
      writeFileSync(temp, JSON.stringify(entry), { mode: 0o600 });
      renameSync(temp, join(cacheDir, `${key}.json`));
    } catch {
      /* ignored on purpose */
    }
  }

  const keyOf = (text: string) => createHash('sha256').update(text).digest('hex');

  async function wait(ms: number, what: string): Promise<void> {
    if (ms > maxWaitMs) throw fail(`GitHub rate limit reached (${what}); it resets in about ${Math.ceil(ms / 60_000)} minutes. Try again later.`);
    usage.waitedMs += ms;
    await sleep(ms);
  }

  /** The only place that talks to the network. Callers: get (GET), rateLimit (GET) and graphql (POST /graphql). */
  async function send(path: string, init: { method: 'GET' | 'POST'; headers?: Record<string, string>; body?: string }): Promise<Response> {
    const resource = resourceOf(path);
    for (let attempt = 0; ; attempt++) {
      const seen = lastSeen.get(resource);
      if (seen && seen.remaining <= reserve && seen.reset * 1000 > now()) await wait(seen.reset * 1000 - now() + 1000, resource);

      const response = await doFetch(API + path, {
        method: init.method,
        redirect: 'manual',
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'stackkora-backtest', ...init.headers },
        ...(init.body === undefined ? {} : { body: init.body }),
      });
      usage.requests++;

      const remaining = response.headers.get('x-ratelimit-remaining');
      const reset = response.headers.get('x-ratelimit-reset');
      const seenResource = response.headers.get('x-ratelimit-resource') ?? resource;
      if (remaining !== null && reset !== null) lastSeen.set(seenResource, { remaining: Number(remaining), reset: Number(reset) });

      const status = response.status;
      if (status === 304) return response;
      if (status >= 300 && status < 400) throw fail(`GitHub redirected ${path} (status ${status}): the repository may have been moved or renamed.`, status);

      if (status === 403 || status === 429) {
        const retryAfter = response.headers.get('retry-after');
        let ms: number | null = null;
        if (retryAfter !== null && Number(retryAfter) >= 0) ms = Number(retryAfter) * 1000;
        else if (remaining === '0' && reset !== null) ms = Number(reset) * 1000 - now() + 1000;
        if (ms === null) throw fail(`GitHub answered ${status} for ${path}${await detail(response)}`, status);
        if (attempt >= maxRetries) throw fail(`GitHub rate limit still reached after ${attempt + 1} tries for ${path}.`, status);
        await wait(Math.max(ms, 0), resource);
        continue;
      }
      if (status >= 500 && attempt < maxRetries) {
        await wait(1000 * 2 ** attempt, 'server error');
        continue;
      }
      if (status >= 400) throw fail(`GitHub answered ${status} for ${path}${await detail(response)}`, status);
      return response;
    }
  }

  async function detail(response: Response): Promise<string> {
    try {
      const message = ((await response.json()) as { message?: unknown }).message;
      return typeof message === 'string' ? `: ${message.slice(0, 200)}` : '.';
    } catch {
      return '.';
    }
  }

  async function parse(response: Response, path: string): Promise<unknown> {
    try {
      return await response.json();
    } catch {
      throw fail(`GitHub sent something that is not JSON for ${path}.`);
    }
  }

  return {
    usage: (): Usage => ({ ...usage }),

    /** GET with an ETag cache on disk. */
    async get(path: string): Promise<unknown> {
      checkPath(path);
      const key = keyOf(`GET ${path}`);
      const cached = readCache(key);
      const response = await send(path, { method: 'GET', headers: cached?.etag ? { 'If-None-Match': cached.etag } : {} });
      if (response.status === 304) {
        if (!cached) throw fail(`GitHub answered 304 for ${path} but nothing is stored for it.`, 304);
        usage.notModified++;
        return cached.body;
      }
      const body = await parse(response, path);
      const etag = response.headers.get('etag');
      if (etag) writeCache(key, { etag, fetchedAt: now(), body });
      return body;
    },

    /** Read-only GraphQL. Answers are reused for graphqlTtlMs. */
    async graphql(query: string, variables: Record<string, unknown> = {}): Promise<GraphqlResult> {
      // ponytail: crude on purpose. A query that merely contains the word "mutation" is refused too.
      if (/\b(mutation|subscription)\b/i.test(query)) throw fail('Refusing a GraphQL request: only read-only queries are allowed.');
      const key = keyOf(`POST /graphql ${query} ${JSON.stringify(variables)}`);
      const cached = readCache(key);
      if (cached && now() - cached.fetchedAt < graphqlTtlMs) {
        usage.cacheHits++;
        return cached.body as GraphqlResult;
      }
      const response = await send('/graphql', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query, variables }) });
      const result = (await parse(response, '/graphql')) as Partial<GraphqlResult>;
      const errors = result.errors ?? [];
      if (errors.some((e) => e.type === 'RATE_LIMITED')) throw fail('GitHub rate limit reached (GraphQL).');
      if (!result.data) throw fail(`GraphQL error: ${errors.map((e) => String(e.message ?? e.type ?? 'unknown')).join('; ').slice(0, 300)}`);
      const full: GraphqlResult = errors.length > 0 ? { data: result.data, errors } : { data: result.data };
      if (errors.length === 0) writeCache(key, { fetchedAt: now(), body: full });
      return full;
    },

    /** Current limits. Free for GitHub, never cached. */
    async rateLimit(): Promise<RateLimits> {
      const body = (await parse(await send('/rate_limit', { method: 'GET' }), '/rate_limit')) as { resources: RateLimits };
      const { core, graphql, search } = body.resources;
      return { core, graphql, search };
    },
  };
}

export type Client = ReturnType<typeof createClient>;
