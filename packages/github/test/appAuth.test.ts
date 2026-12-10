import { createVerify, generateKeyPairSync, type KeyObject } from 'node:crypto';
import { inspect } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppAuthError, GitHubAppAuth, PERMISSIONS, signAppJwt } from '../src/appAuth.ts';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const KEY_BODY = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().split('\n').filter((l) => l !== '' && !l.startsWith('-----'));

const T0 = Date.parse('2026-12-10T12:00:00Z');
const MIN = 60_000;
const target = { installationId: 55, repositoryId: 9 };
const iso = (ms: number) => new Date(ms).toISOString();

type Call = { url: string; init: RequestInit };
type Reply = { status?: number; body?: unknown; text?: string; throws?: unknown };

/** A pretend GitHub. `reply` answers each call; every call is recorded. */
function fakeGitHub(reply: (call: Call, n: number) => Reply) {
  const calls: Call[] = [];
  const fetch = async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const r = reply({ url, init }, calls.length);
    if (r.throws !== undefined) throw r.throws;
    return new Response(r.text ?? JSON.stringify(r.body ?? {}), { status: r.status ?? 200 });
  };
  return { calls, fetch };
}
const tokenCalls = (calls: Call[]) => calls.filter((c) => c.url.includes('/access_tokens'));
const header = (call: Call, name: string) => new Headers(call.init.headers).get(name);

/** Every token request gets the next numbered token, valid for `lifeMs` from the fake clock. */
function tokenIssuer(clock: { now: number }, lifeMs = 60 * MIN) {
  let issued = 0;
  return (call: Call): Reply => {
    if (call.url.includes('/access_tokens')) return { status: 201, body: { token: `tok-${++issued}`, expires_at: iso(clock.now + lifeMs) } };
    return { status: 200, body: { used: header(call, 'authorization') } };
  };
}

function make(reply: (call: Call, n: number) => Reply, clock = { now: T0 }) {
  const gh = fakeGitHub(reply);
  const auth = new GitHubAppAuth({ appId: '123', privateKey, fetch: gh.fetch, now: () => clock.now });
  return { auth, clock, ...gh };
}

function decode(jwt: string) {
  const [h, p, s] = jwt.split('.');
  const verified = createVerify('RSA-SHA256').update(`${h}.${p}`).verify(publicKey, Buffer.from(s!, 'base64url'));
  return { header: JSON.parse(Buffer.from(h!, 'base64url').toString()), claims: JSON.parse(Buffer.from(p!, 'base64url').toString()), verified, parts: jwt.split('.').length };
}

describe('signAppJwt', () => {
  it('is RS256, signed by the key, with iat 60 s in the past and a life of at most 10 minutes', () => {
    const { header: h, claims, verified, parts } = decode(signAppJwt('123', privateKey, T0));
    expect(parts).toBe(3);
    expect(verified).toBe(true);
    expect(h).toEqual({ alg: 'RS256', typ: 'JWT' });
    const seconds = T0 / 1000;
    expect(claims).toEqual({ iat: seconds - 60, exp: seconds + 480, iss: '123' });
    expect(claims.exp - claims.iat).toBeLessThanOrEqual(600);
  });

  it('follows the clock, and uses whole seconds', () => {
    const a = decode(signAppJwt('1', privateKey, T0 + 1999)).claims;
    const b = decode(signAppJwt('1', privateKey, T0 + 5000)).claims;
    expect(a.iat).toBe(T0 / 1000 - 60 + 1);
    expect(b.iat - a.iat).toBe(4);
  });

  it('is not verified by another key', () => {
    const other = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
    const [h, p, s] = signAppJwt('1', other, T0).split('.');
    expect(createVerify('RSA-SHA256').update(`${h}.${p}`).verify(publicKey, Buffer.from(s!, 'base64url'))).toBe(false);
  });
});

describe('what is asked for', () => {
  it('has exactly the read and write permission sets, and write is read plus checks and pull requests', () => {
    expect(PERMISSIONS.read).toEqual({ metadata: 'read', contents: 'read', issues: 'read', actions: 'read', statuses: 'read', pull_requests: 'read', checks: 'read' });
    expect(PERMISSIONS.write).toEqual({ ...PERMISSIONS.read, checks: 'write', pull_requests: 'write' });
  });

  it('asks for one repository and the named permissions only, signed with a fresh app JWT', async () => {
    const t = make(tokenIssuer({ now: T0 }));
    await t.auth.token(target, 'read');
    const [call] = t.calls;
    expect(call!.url).toBe('https://api.github.com/app/installations/55/access_tokens');
    expect(call!.init.method).toBe('POST');
    expect(JSON.parse(String(call!.init.body))).toEqual({ repository_ids: [9], permissions: PERMISSIONS.read });
    const bearer = header(call!, 'authorization')!;
    expect(bearer.startsWith('Bearer ')).toBe(true);
    const jwt = decode(bearer.slice(7));
    expect(jwt.verified).toBe(true);
    expect(jwt.claims.iat).toBe(T0 / 1000 - 60);
    expect(jwt.claims.iss).toBe('123');
    expect(header(call!, 'accept')).toBe('application/vnd.github+json');
    expect(header(call!, 'x-github-api-version')).toBe('2022-11-28');
    expect(header(call!, 'user-agent')).toBe('stackkora');
    expect(header(call!, 'content-type')).toBe('application/json');
  });

  it('asks for the write set when asked', async () => {
    const t = make(tokenIssuer({ now: T0 }));
    await t.auth.token(target, 'write');
    expect(JSON.parse(String(t.calls[0]!.init.body)).permissions).toEqual(PERMISSIONS.write);
  });

  it('signs a new JWT for every token request', async () => {
    const clock = { now: T0 };
    const t = make(tokenIssuer(clock, 2 * MIN), clock);
    await t.auth.token(target, 'read');
    clock.now += 30_000;
    await t.auth.token(target, 'read');
    const iats = tokenCalls(t.calls).map((c) => decode(header(c, 'authorization')!.slice(7)).claims.iat);
    expect(iats[1]! - iats[0]!).toBe(30);
  });
});

describe('the cache follows expires_at, not an assumed hour', () => {
  it('reuses a token until fewer than 5 minutes remain: a one-hour token', async () => {
    const clock = { now: T0 };
    const t = make(tokenIssuer(clock, 60 * MIN), clock);
    expect(await t.auth.token(target, 'read')).toBe('tok-1');
    clock.now = T0 + 55 * MIN; // exactly 5 minutes left
    expect(await t.auth.token(target, 'read')).toBe('tok-1');
    clock.now = T0 + 55 * MIN + 1000; // 4 min 59 s left
    expect(await t.auth.token(target, 'read')).toBe('tok-2');
    expect(tokenCalls(t.calls)).toHaveLength(2);
  });

  it('a token that lives only 10 minutes is refreshed after 5, not after an hour', async () => {
    const clock = { now: T0 };
    const t = make(tokenIssuer(clock, 10 * MIN), clock);
    await t.auth.token(target, 'read');
    clock.now = T0 + 4 * MIN;
    expect(await t.auth.token(target, 'read')).toBe('tok-1');
    clock.now = T0 + 5 * MIN;
    expect(await t.auth.token(target, 'read')).toBe('tok-1');
    clock.now = T0 + 5 * MIN + 1000;
    expect(await t.auth.token(target, 'read')).toBe('tok-2');
  });

  it('never reuses a token that lives less than 5 minutes', async () => {
    const clock = { now: T0 };
    const t = make(tokenIssuer(clock, 2 * MIN), clock);
    expect(await t.auth.token(target, 'read')).toBe('tok-1');
    expect(await t.auth.token(target, 'read')).toBe('tok-2');
    expect(t.auth.size).toBe(0);
  });

  it('keeps separate tokens for each installation, repository and permission set', async () => {
    const t = make(tokenIssuer({ now: T0 }));
    const a = await t.auth.token(target, 'read');
    const b = await t.auth.token({ ...target, repositoryId: 10 }, 'read');
    const c = await t.auth.token({ ...target, installationId: 56 }, 'read');
    const d = await t.auth.token(target, 'write');
    expect(new Set([a, b, c, d]).size).toBe(4);
    expect(await t.auth.token(target, 'read')).toBe(a);
    expect(await t.auth.token(target, 'write')).toBe(d);
  });

  it('shares one request between callers that ask at the same time', async () => {
    const t = make(tokenIssuer({ now: T0 }));
    const tokens = await Promise.all(Array.from({ length: 10 }, () => t.auth.token(target, 'read')));
    expect(new Set(tokens)).toEqual(new Set(['tok-1']));
    expect(tokenCalls(t.calls)).toHaveLength(1);
  });

  it('does not remember a failure: concurrent callers all fail, the next one tries again', async () => {
    let fail = true;
    const issue = tokenIssuer({ now: T0 });
    const t = make((call) => (fail ? { status: 500, body: { message: 'boom' } } : issue(call)));
    const results = await Promise.allSettled(Array.from({ length: 5 }, () => t.auth.token(target, 'read')));
    expect(results.every((r) => r.status === 'rejected')).toBe(true);
    expect(tokenCalls(t.calls)).toHaveLength(1);
    fail = false;
    expect(await t.auth.token(target, 'read')).toBe('tok-1');
  });

  it('invalidate drops one token; forget drops every token of one installation', async () => {
    const t = make(tokenIssuer({ now: T0 }));
    await t.auth.token(target, 'read');
    await t.auth.token(target, 'write');
    const other = { installationId: 77, repositoryId: 9 };
    await t.auth.token(other, 'read');
    t.auth.invalidate(target, 'read');
    expect(await t.auth.token(target, 'write')).toBe('tok-2');
    expect(await t.auth.token(target, 'read')).toBe('tok-4');
    t.auth.forget(55);
    expect(await t.auth.token(other, 'read')).toBe('tok-3');
    expect(await t.auth.token(target, 'write')).toBe('tok-5');
    expect(await t.auth.token(target, 'read')).toBe('tok-6');
  });

  it('forget does not touch an installation whose number only starts the same way', async () => {
    const t = make(tokenIssuer({ now: T0 }));
    const a = await t.auth.token({ installationId: 55, repositoryId: 1 }, 'read');
    t.auth.forget(5);
    expect(await t.auth.token({ installationId: 55, repositoryId: 1 }, 'read')).toBe(a);
  });

  it('holds at most 1000 tokens, dropping the oldest', async () => {
    const t = make(tokenIssuer({ now: T0 }));
    for (let i = 1; i <= 1001; i++) await t.auth.token({ installationId: 1, repositoryId: i }, 'read');
    expect(tokenCalls(t.calls)).toHaveLength(1001);
    await t.auth.token({ installationId: 1, repositoryId: 1001 }, 'read');
    expect(tokenCalls(t.calls)).toHaveLength(1001);
    await t.auth.token({ installationId: 1, repositoryId: 1 }, 'read');
    expect(tokenCalls(t.calls)).toHaveLength(1002);
  }, 20_000);

  it('drops expired tokens when it makes room', async () => {
    const clock = { now: T0 };
    const t = make(tokenIssuer(clock, 10 * MIN), clock);
    await t.auth.token(target, 'read');
    clock.now = T0 + 30 * MIN;
    await t.auth.token({ ...target, repositoryId: 10 }, 'read');
    expect(t.auth.size).toBe(1);
  });
});

describe('the token is whatever GitHub sends, with no whitespace', () => {
  for (const length of [20, 40, 255, 520, 4000]) {
    it(`accepts a token of ${length} characters`, async () => {
      const token = `ghs_${'A1b2'.repeat(length).slice(0, length - 4)}`;
      const t = make(() => ({ status: 201, body: { token, expires_at: iso(T0 + 60 * MIN) } }));
      expect(await t.auth.token(target, 'read')).toBe(token);
    });
  }

  it('accepts a token with another prefix or none', async () => {
    const t = make(() => ({ status: 201, body: { token: 'v2.new-format_0123456789', expires_at: iso(T0 + 60 * MIN) } }));
    expect(await t.auth.token(target, 'read')).toBe('v2.new-format_0123456789');
  });

  for (const bad of ['has space', 'new\nline', 'tab\there', 'carriage\r', ' lead', 'trail ', '', 'nul\u0000', 'café', 42, null, undefined, ['a']]) {
    it(`refuses ${JSON.stringify(bad)}`, async () => {
      const t = make(() => ({ status: 201, body: { token: bad, expires_at: iso(T0 + 60 * MIN) } }));
      await expect(t.auth.token(target, 'read')).rejects.toThrow(AppAuthError);
    });
  }

  for (const bad of [undefined, null, 'tomorrow', '', 12345, {}]) {
    it(`refuses an expires_at of ${JSON.stringify(bad)}`, async () => {
      const t = make(() => ({ status: 201, body: { token: 'abc', expires_at: bad } }));
      await expect(t.auth.token(target, 'read')).rejects.toThrow(AppAuthError);
    });
  }

  it('refuses a reply that is not JSON, or not an object, or far too big', async () => {
    for (const text of ['<html>', 'null', '[]', '"x"']) {
      const t = make(() => ({ status: 201, text }));
      await expect(t.auth.token(target, 'read')).rejects.toThrow(AppAuthError);
    }
    const big = make(() => ({ status: 201, text: JSON.stringify({ token: 'abc', expires_at: iso(T0 + 60 * MIN), pad: 'x'.repeat(70_000) }) }));
    await expect(big.auth.token(target, 'read')).rejects.toThrow(/too big/);
    const ok = make(() => ({ status: 201, text: JSON.stringify({ token: 'abc', expires_at: iso(T0 + 60 * MIN), pad: 'x'.repeat(60_000) }) }));
    expect(await ok.auth.token(target, 'read')).toBe('abc');
  });
});

describe('when GitHub refuses', () => {
  for (const status of [401, 403, 404, 422, 500, 503]) {
    it(`reports HTTP ${status} with GitHub's message, and tries once`, async () => {
      const t = make(() => ({ status, body: { message: 'GitHub says no' } }));
      await expect(t.auth.token(target, 'read')).rejects.toThrow(new RegExp(`HTTP ${status}.*GitHub says no`));
      expect(t.calls).toHaveLength(1);
    });
  }

  it('says so when the message is missing, and cuts a long one', async () => {
    const none = make(() => ({ status: 500, text: 'oops' }));
    await expect(none.auth.token(target, 'read')).rejects.toThrow(/HTTP 500/);
    const long = make(() => ({ status: 500, body: { message: 'm'.repeat(1000) } }));
    const error = await long.auth.token(target, 'read').catch((e: Error) => e);
    expect((error as Error).message.length).toBeLessThan(300);
  });

  it('reports a network error without the original message', async () => {
    const t = make(() => ({ throws: new Error('connect ECONNREFUSED') }));
    const error = await t.auth.token(target, 'read').catch((e: Error) => e);
    expect(error).toBeInstanceOf(AppAuthError);
    expect((error as Error).message).toMatch(/could not reach GitHub/);
    expect((error as Error).message).not.toContain('ECONNREFUSED');
  });
});

describe('request: calls the API as the app, for one repository', () => {
  it('sends the token, and cannot be told to send another', async () => {
    const t = make(tokenIssuer({ now: T0 }));
    const res = await t.auth.request(target, 'read', '/repos/o/r/pulls/1', { headers: { Authorization: 'Bearer evil', 'X-Extra': '1' } });
    expect(res.status).toBe(200);
    const api = t.calls.find((c) => !c.url.includes('/access_tokens'))!;
    expect(api.url).toBe('https://api.github.com/repos/o/r/pulls/1');
    expect(header(api, 'authorization')).toBe('Bearer tok-1');
    expect(header(api, 'x-extra')).toBe('1');
    expect(header(api, 'accept')).toBe('application/vnd.github+json');
    expect(header(api, 'x-github-api-version')).toBe('2022-11-28');
    expect(header(api, 'user-agent')).toBe('stackkora');
  });

  it('passes the method and body through', async () => {
    const t = make(tokenIssuer({ now: T0 }));
    await t.auth.request(target, 'write', '/repos/o/r/check-runs', { method: 'POST', body: '{"a":1}' });
    const api = t.calls.find((c) => !c.url.includes('/access_tokens'))!;
    expect(api.init.method).toBe('POST');
    expect(api.init.body).toBe('{"a":1}');
  });

  it('refuses a path that is not a plain GitHub API path', async () => {
    const t = make(tokenIssuer({ now: T0 }));
    for (const path of ['repos/o/r', '//evil.example/x', '/repos/../x', '/repos/o r', 'https://evil.example/', '/a\nb']) {
      await expect(t.auth.request(target, 'read', path), path).rejects.toThrow();
    }
    expect(t.calls).toHaveLength(0);
  });

  it('on a 401 with a cached token: drops it, gets a fresh token, and retries once', async () => {
    const issue = tokenIssuer({ now: T0 });
    let apiCalls = 0;
    const t = make((call) => {
      if (call.url.includes('/access_tokens')) return issue(call);
      return ++apiCalls === 1 ? { status: 401, body: { message: 'Bad credentials' } } : { status: 200, body: { ok: true } };
    });
    await t.auth.token(target, 'read'); // now cached
    const res = await t.auth.request(target, 'read', '/repos/o/r');
    expect(res.status).toBe(200);
    const api = t.calls.filter((c) => !c.url.includes('/access_tokens'));
    expect(api.map((c) => header(c, 'authorization'))).toEqual(['Bearer tok-1', 'Bearer tok-2']);
    expect(tokenCalls(t.calls)).toHaveLength(2);
    expect(await t.auth.token(target, 'read')).toBe('tok-2'); // the fresh token is cached
  });

  it('a second 401 is reported, not retried again, and the new token is dropped too', async () => {
    const issue = tokenIssuer({ now: T0 });
    const t = make((call) => (call.url.includes('/access_tokens') ? issue(call) : { status: 401, body: { message: 'Bad credentials' } }));
    await t.auth.token(target, 'read'); // cached
    const res = await t.auth.request(target, 'read', '/repos/o/r');
    expect(res.status).toBe(401);
    expect(t.calls.filter((c) => !c.url.includes('/access_tokens'))).toHaveLength(2);
    expect(tokenCalls(t.calls)).toHaveLength(2);
    expect(await t.auth.token(target, 'read')).toBe('tok-3');
  });

  it('a 401 on a token fetched just for this request is reported at once: a new token would not help', async () => {
    const issue = tokenIssuer({ now: T0 });
    const t = make((call) => (call.url.includes('/access_tokens') ? issue(call) : { status: 401, body: {} }));
    expect((await t.auth.request(target, 'read', '/repos/o/r')).status).toBe(401);
    expect(t.calls).toHaveLength(2);
  });

  it('does not retry any other status', async () => {
    for (const status of [403, 404, 422, 500]) {
      const issue = tokenIssuer({ now: T0 });
      const t = make((call) => (call.url.includes('/access_tokens') ? issue(call) : { status, body: {} }));
      await t.auth.token(target, 'read'); // cached, so only a 401 could cause a retry
      expect((await t.auth.request(target, 'read', '/repos/o/r')).status).toBe(status);
      expect(t.calls).toHaveLength(2);
    }
  });

  it('if the fresh token cannot be fetched for the retry, that failure is reported', async () => {
    const issue = tokenIssuer({ now: T0 });
    let tokens = 0;
    const t = make((call) => {
      if (!call.url.includes('/access_tokens')) return { status: 401, body: {} };
      return ++tokens === 1 ? issue(call) : { status: 500, body: { message: 'down' } };
    });
    await t.auth.token(target, 'read'); // cached
    await expect(t.auth.request(target, 'read', '/repos/o/r')).rejects.toThrow(/HTTP 500/);
    expect(t.calls.filter((c) => !c.url.includes('/access_tokens'))).toHaveLength(1);
  });
});

describe('secrets stay out of errors, logs and printed objects', () => {
  const CANARY = 'ghs_CANARYTOKEN0123456789abcdef';
  afterEach(() => vi.restoreAllMocks());

  it('on every path', async () => {
    const output: string[] = [];
    for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) vi.spyOn(console, method).mockImplementation((...args) => void output.push(args.map(String).join(' ')));
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => (output.push(String(chunk)), true));
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => (output.push(String(chunk)), true));

    const seen: string[] = [];
    const attempt = async (reply: (call: Call, n: number) => Reply, run: (t: ReturnType<typeof make>) => Promise<unknown>) => {
      const t = make(reply);
      try {
        await run(t);
      } catch (error) {
        seen.push(inspect(error, { depth: 6 }), (error as Error).message, (error as Error).stack ?? '');
      }
      seen.push(inspect(t.auth, { depth: 6, showHidden: true }), JSON.stringify(t.auth));
      return t;
    };
    const ok = (call: Call): Reply => (call.url.includes('/access_tokens') ? { status: 201, body: { token: CANARY, expires_at: iso(T0 + 60 * MIN) } } : { status: 200, body: {} });

    await attempt(ok, (t) => t.auth.token(target, 'read'));
    await attempt(ok, (t) => t.auth.request(target, 'read', '/repos/o/r'));
    for (const status of [401, 403, 404, 500]) await attempt(() => ({ status, body: { message: 'nope' } }), (t) => t.auth.token(target, 'read'));
    await attempt(() => ({ status: 201, text: `not json ${CANARY}` }), (t) => t.auth.token(target, 'read'));
    await attempt(() => ({ status: 201, body: { token: `${CANARY} with space`, expires_at: iso(T0 + 60 * MIN) } }), (t) => t.auth.token(target, 'read'));
    await attempt((call) => (call.url.includes('/access_tokens') ? ok(call) : { status: 401, body: {} }), (t) => t.auth.request(target, 'read', '/repos/o/r'));
    // a fetch that puts the whole request into its own error
    const leaky = async (_url: string, init: RequestInit) => {
      throw new Error(`failed: ${JSON.stringify(init.headers)} ${String(init.body)}`);
    };
    try {
      await new GitHubAppAuth({ appId: '123', privateKey, fetch: leaky, now: () => T0 }).token(target, 'read');
    } catch (error) {
      seen.push(inspect(error, { depth: 6 }), (error as Error).message);
    }

    const everything = [...seen, ...output].join('\n');
    const jwtShape = /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/;
    expect(everything.length).toBeGreaterThan(0);
    // Booleans, so a failure never prints the secret into the test output.
    expect(everything.includes(CANARY)).toBe(false);
    expect(everything.includes('Bearer')).toBe(false);
    expect(jwtShape.test(everything)).toBe(false);
    expect(KEY_BODY.some((line) => everything.includes(line))).toBe(false);
    expect(everything.includes('PRIVATE KEY')).toBe(false);
  });

  it('a printed key object shows nothing of the key', () => {
    const printed = inspect(privateKey as KeyObject, { depth: 6, showHidden: true });
    expect(KEY_BODY.some((line) => printed.includes(line))).toBe(false);
  });
});
