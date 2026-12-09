import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { GitHubError, costBetween, createClient } from '../src/client.ts';

const CANARY = 'ghp_CANARYCANARYCANARYCANARYCANARY123456';
const NOW = 1_700_000_000_000;

type Call = { url: string; init: RequestInit };
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });

let dir: string;
let calls: Call[];
let sleeps: number[];
let clock: number;

beforeEach(() => {
  dir = join(mkdtempSync(join(tmpdir(), 'stackkora-test-')), 'cache');
  calls = [];
  sleeps = [];
  clock = NOW;
});

function make(handler: (call: Call, n: number) => Response, extra: Record<string, unknown> = {}) {
  return createClient({
    token: CANARY,
    cacheDir: dir,
    fetch: async (url, init) => {
      const call = { url, init };
      calls.push(call);
      return handler(call, calls.length);
    },
    sleep: async (ms) => {
      sleeps.push(ms);
      clock += ms;
    },
    now: () => clock,
    ...extra,
  });
}

const header = (call: Call | undefined, name: string) => (call?.init.headers as Record<string, string>)[name];

describe('what a request looks like', () => {
  it('sends the token only to api.github.com, with GET, and never follows redirects', async () => {
    const client = make(() => json({ ok: 1 }));
    await client.get('/repos/fastify/fastify');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('https://api.github.com/repos/fastify/fastify');
    expect(calls[0]?.init.method).toBe('GET');
    expect(calls[0]?.init.redirect).toBe('manual');
    expect(header(calls[0], 'Authorization')).toBe(`Bearer ${CANARY}`);
    expect(header(calls[0], 'User-Agent')).toBe('stackkora-backtest');
  });

  it('refuses anything that is not a plain API path, before any request', async () => {
    const client = make(() => json({}));
    for (const bad of ['https://evil.example/x', '//evil.example/x', 'repos/x', '/a b', '/a\\b', '/a\nb', '/x#frag', '/a/../b', '/@evil.example', '']) {
      await expect(client.get(bad)).rejects.toThrow(/path/i);
    }
    expect(calls).toHaveLength(0);
  });

  it('treats a redirect as an error and does not follow it', async () => {
    const client = make(() => new Response(null, { status: 301, headers: { location: 'https://evil.example/' } }));
    const error = await client.get('/repos/a/b').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(GitHubError);
    expect((error as Error).message).toMatch(/moved|renamed/);
    expect(calls).toHaveLength(1);
  });
});

describe('read-only', () => {
  it('every request the client can make is a GET, or a POST to /graphql', async () => {
    const client = make((call) => json(call.url.endsWith('rate_limit') ? { resources: { core: {}, graphql: {}, search: {} } } : { data: {} }, 200, { etag: '"e"' }));
    await client.get('/x');
    await client.get('/x');
    await client.graphql('{ a }');
    await client.rateLimit();
    const seen = new Set(calls.map((c) => `${String(c.init.method)} ${c.url.replace('https://api.github.com', '')}`));
    expect([...seen].sort()).toEqual(['GET /rate_limit', 'GET /x', 'POST /graphql']);
  });
});

describe('errors', () => {
  it('reports a 404 at once, with the status, and no retry', async () => {
    const client = make(() => json({ message: 'Not Found' }, 404));
    const error = (await client.get('/repos/a/b').catch((e: unknown) => e)) as GitHubError;
    expect(error.status).toBe(404);
    expect(error.message).toContain('404');
    expect(calls).toHaveLength(1);
  });

  it('never repeats the token, even when the server echoes it', async () => {
    const client = make(() => json({ message: `Bad credentials ${CANARY}` }, 401));
    const error = (await client.get('/user').catch((e: unknown) => e)) as Error;
    expect(error.message).not.toContain('CANARY');
    expect(JSON.stringify(error)).not.toContain('CANARY');
    expect(String(error.stack)).not.toContain('CANARY');
  });

  it('retries server errors with a growing wait, then gives up', async () => {
    const client = make(() => json({}, 502), { maxRetries: 2 });
    await expect(client.get('/x')).rejects.toThrow(/502/);
    expect(calls).toHaveLength(3);
    expect(sleeps).toEqual([1000, 2000]);
  });

  it('recovers when a retry works', async () => {
    const client = make((_c, n) => (n === 1 ? json({}, 503) : json({ ok: true })));
    expect(await client.get('/x')).toEqual({ ok: true });
  });

  it('rejects a body that is not JSON', async () => {
    const client = make(() => new Response('<html>', { status: 200 }));
    await expect(client.get('/x')).rejects.toThrow(/JSON/);
  });
});

describe('the disk cache', () => {
  it('stores a 200 with its ETag and revalidates; a 304 serves the stored body', async () => {
    const client = make((call) => (header(call, 'If-None-Match') === '"v1"' ? new Response(null, { status: 304 }) : json({ n: 1 }, 200, { etag: '"v1"' })));
    expect(await client.get('/x')).toEqual({ n: 1 });
    expect(await client.get('/x')).toEqual({ n: 1 });
    expect(header(calls[0], 'If-None-Match')).toBeUndefined();
    expect(header(calls[1], 'If-None-Match')).toBe('"v1"');
    expect(client.usage()).toMatchObject({ requests: 2, notModified: 1 });
  });

  it('survives a new client (it is on disk)', async () => {
    await make(() => json({ n: 1 }, 200, { etag: '"v1"' })).get('/x');
    const second = make(() => new Response(null, { status: 304 }));
    expect(await second.get('/x')).toEqual({ n: 1 });
  });

  it('keeps no token, and uses private permissions', async () => {
    await make(() => json({ n: 1 }, 200, { etag: '"v1"' })).get('/x');
    expect(statSync(dir).mode & 0o777).toBe(0o700);
    const files = readdirSync(dir);
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      expect(statSync(join(dir, f)).mode & 0o777).toBe(0o600);
      expect(readFileSync(join(dir, f), 'utf8')).not.toContain('CANARY');
      expect(f).not.toContain('CANARY');
    }
  });

  it('tightens a cache folder that already exists with wider permissions', async () => {
    mkdirSync(dir, { mode: 0o755 });
    await make(() => json({ n: 1 }, 200, { etag: '"v1"' })).get('/x');
    expect(statSync(dir).mode & 0o777).toBe(0o700);
  });

  it('does not depend on the token, so a new token reuses the cache', async () => {
    await make(() => json({ n: 1 }, 200, { etag: '"v1"' })).get('/x');
    const other = make(() => new Response(null, { status: 304 }), { token: 'ghp_OTHER' });
    expect(await other.get('/x')).toEqual({ n: 1 });
  });

  it('ignores a damaged cache file', async () => {
    await make(() => json({ n: 1 }, 200, { etag: '"v1"' })).get('/x');
    for (const f of readdirSync(dir)) writeFileSync(join(dir, f), '{not json');
    const client = make(() => json({ n: 2 }, 200, { etag: '"v2"' }));
    expect(await client.get('/x')).toEqual({ n: 2 });
    expect(header(calls.at(-1), 'If-None-Match')).toBeUndefined();
  });

  it('does not store a response without an ETag', async () => {
    await make(() => json({ n: 1 })).get('/x');
    await make(() => json({ n: 2 })).get('/x');
    expect(header(calls[1], 'If-None-Match')).toBeUndefined();
  });

  it('fails clearly on a 304 it has nothing for', async () => {
    const client = make(() => new Response(null, { status: 304 }));
    await expect(client.get('/x')).rejects.toThrow(/304/);
  });

  it('still works when the cache folder cannot be written', async () => {
    writeFileSync(join(dir, '..', 'file'), 'x');
    const client = make(() => json({ n: 1 }, 200, { etag: '"v1"' }), { cacheDir: join(dir, '..', 'file', 'sub') });
    expect(await client.get('/x')).toEqual({ n: 1 });
  });

  it('refuses a relative cache folder', () => {
    expect(() => make(() => json({}), { cacheDir: 'cache' })).toThrow(/absolute/);
  });
});

describe('rate limits', () => {
  const limited = (resource: string, remaining: number, reset: number) => ({
    'x-ratelimit-resource': resource,
    'x-ratelimit-remaining': String(remaining),
    'x-ratelimit-reset': String(reset),
  });

  it('waits for the reset before the next request when the quota is nearly gone', async () => {
    const reset = NOW / 1000 + 30;
    const client = make(() => json({}, 200, limited('core', 3, reset)), { reserve: 10 });
    await client.get('/a');
    expect(sleeps).toEqual([]);
    await client.get('/b');
    expect(sleeps).toEqual([31_000]);
    expect(client.usage().waitedMs).toBe(31_000);
  });

  it('keeps each resource apart: a low core quota does not delay GraphQL', async () => {
    const client = make((call) => json({ data: {} }, 200, limited(call.url.endsWith('graphql') ? 'graphql' : 'core', call.url.endsWith('graphql') ? 4000 : 1, NOW / 1000 + 60)), { reserve: 10 });
    await client.get('/a');
    await client.graphql('{ viewer { login } }');
    expect(sleeps).toEqual([]);
  });

  it('honours Retry-After on 403 and 429, then continues', async () => {
    for (const status of [403, 429]) {
      sleeps = [];
      calls = [];
      const client = make((_c, n) => (n === 1 ? json({ message: 'slow down' }, status, { 'retry-after': '2' }) : json({ ok: 1 })));
      expect(await client.get('/x')).toEqual({ ok: 1 });
      expect(sleeps).toEqual([2000]);
    }
  });

  it('waits until the reset when a 403 says the quota is 0', async () => {
    const client = make((_c, n) => (n === 1 ? json({}, 403, limited('core', 0, NOW / 1000 + 10)) : json({ ok: 1 })));
    await client.get('/x');
    expect(sleeps).toEqual([11_000]);
  });

  it('does not retry an ordinary 403 (no permission)', async () => {
    const client = make(() => json({ message: 'Resource not accessible' }, 403));
    await expect(client.get('/x')).rejects.toThrow(/403/);
    expect(calls).toHaveLength(1);
    expect(sleeps).toEqual([]);
  });

  it('stops instead of waiting longer than the limit', async () => {
    const client = make(() => json({}, 403, limited('core', 0, NOW / 1000 + 7200)), { maxWaitMs: 60_000 });
    await expect(client.get('/x')).rejects.toThrow(/rate limit/i);
    expect(sleeps).toEqual([]);
  });

  it('gives up after repeated rate-limit answers', async () => {
    const client = make(() => json({}, 429, { 'retry-after': '1' }), { maxRetries: 2 });
    await expect(client.get('/x')).rejects.toThrow(/rate limit/i);
    expect(calls).toHaveLength(3);
  });
});

describe('GraphQL', () => {
  it('posts to /graphql only, with the query and variables', async () => {
    const client = make(() => json({ data: { a: 1 } }));
    const result = await client.graphql('query Q($n: Int!) { a(n: $n) }', { n: 3 });
    expect(result.data).toEqual({ a: 1 });
    expect(calls[0]?.url).toBe('https://api.github.com/graphql');
    expect(calls[0]?.init.method).toBe('POST');
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ query: 'query Q($n: Int!) { a(n: $n) }', variables: { n: 3 } });
  });

  it('refuses anything that could change data, before any request', async () => {
    const client = make(() => json({ data: {} }));
    for (const bad of ['mutation { addStar(input:{}) { clientMutationId } }', '  MUTATION M { x }', '# hi\nmutation { x }', 'subscription { x }', 'query { a }\nmutation { b }']) {
      await expect(client.graphql(bad)).rejects.toThrow(/read-only/i);
    }
    expect(calls).toHaveLength(0);
  });

  it('keeps an answer for the time limit, then asks again', async () => {
    const client = make(() => json({ data: { n: calls.length } }), { graphqlTtlMs: 1000 });
    const first = await client.graphql('{ a }');
    const second = await client.graphql('{ a }');
    expect(second.data).toEqual(first.data);
    expect(calls).toHaveLength(1);
    expect(client.usage().cacheHits).toBe(1);
    clock += 1001;
    await client.graphql('{ a }');
    expect(calls).toHaveLength(2);
  });

  it('caches per query and per variables', async () => {
    const client = make(() => json({ data: {} }));
    await client.graphql('{ a }', { n: 1 });
    await client.graphql('{ a }', { n: 2 });
    await client.graphql('{ b }', { n: 1 });
    expect(calls).toHaveLength(3);
  });

  it('throws when there is no data, but returns partial errors with the data', async () => {
    await expect(make(() => json({ errors: [{ type: 'X', message: 'bad field' }] })).graphql('{ a }')).rejects.toThrow(/bad field/);
    const partial = await make(() => json({ data: { a: null }, errors: [{ type: 'NOT_FOUND', message: 'gone' }] })).graphql('{ a }');
    expect(partial.errors).toHaveLength(1);
    expect(partial.data).toEqual({ a: null });
  });

  it('reports a GraphQL rate limit', async () => {
    await expect(make(() => json({ errors: [{ type: 'RATE_LIMITED', message: 'API rate limit exceeded' }] })).graphql('{ a }')).rejects.toThrow(/rate limit/i);
  });

  it('does not cache an answer that came with errors', async () => {
    const client = make(() => json({ data: { a: null }, errors: [{ type: 'NOT_FOUND', message: 'gone' }] }));
    await client.graphql('{ a }');
    await client.graphql('{ a }');
    expect(calls).toHaveLength(2);
  });

  it('does not cache failures', async () => {
    const client = make((_c, n) => (n === 1 ? json({ errors: [{ message: 'x' }] }) : json({ data: { ok: 1 } })));
    await expect(client.graphql('{ a }')).rejects.toThrow();
    expect((await client.graphql('{ a }')).data).toEqual({ ok: 1 });
  });
});

describe('measuring the cost of a run', () => {
  const snapshot = (used: number, reset: number) => ({ core: { limit: 5000, used, remaining: 5000 - used, reset }, graphql: { limit: 5000, used: 10, remaining: 4990, reset }, search: { limit: 30, used: 0, remaining: 30, reset } });

  it('reads /rate_limit without a cache and without sending an ETag', async () => {
    const client = make(() => json({ resources: snapshot(7, 100) }, 200, { etag: '"r"' }));
    await client.rateLimit();
    await client.rateLimit();
    expect(calls).toHaveLength(2);
    expect(header(calls[1], 'If-None-Match')).toBeUndefined();
    expect(existsSync(dir)).toBe(false);
  });

  it('subtracts before from after, per resource', () => {
    expect(costBetween(snapshot(7, 100), snapshot(57, 100))).toEqual({ core: 50, graphql: 0, search: 0 });
  });

  it('says unknown when a window reset during the run', () => {
    expect(costBetween(snapshot(7, 100), snapshot(3, 200)).core).toBeNull();
  });
});
