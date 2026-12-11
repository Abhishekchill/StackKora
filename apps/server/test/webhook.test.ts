import { createHmac, randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import type { Kysely } from 'kysely';
import { sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { BODY_LIMIT, buildApp } from '../src/app.ts';
import { createDb, createPool, migrate, type Database } from '../src/db.ts';
import { EVALUATE_QUEUE, enqueueEvaluation, startQueue } from '../src/queue.ts';
import { createTestDatabase, dbDescribe, terminateUnnoticed, type TestDatabase } from './testdb.ts';

const SECRET = 'webhook-secret-canary-0123456789abcdef';
const sign = (body: Buffer | string, secret = SECRET) => `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
const SHA = 'b'.repeat(40);

const prPayload = (extra: object = {}) => ({ action: 'opened', repository: { id: 7, private: false, default_branch: 'main' }, pull_request: { number: 12 }, installation: { id: 5 }, ...extra });

dbDescribe('the webhook receiver', () => {
  let testDb: TestDatabase;
  let db: Kysely<Database>;
  let boss: Awaited<ReturnType<typeof startQueue>>;
  let logs: string[];
  let app: ReturnType<typeof buildApp>;

  const logStream = new Writable({
    write(chunk, _encoding, done) {
      logs.push(String(chunk));
      done();
    },
  });
  const newApp = (overrides: Partial<Parameters<typeof buildApp>[0]> = {}) => buildApp({ secret: SECRET, db, boss, logStream, ...overrides });

  beforeAll(async () => {
    testDb = await createTestDatabase();
    db = createDb(createPool(testDb.url));
    await migrate(db);
    boss = await startQueue(testDb.url);
  });
  afterAll(async () => {
    await boss.stop({ graceful: false });
    await db.destroy();
    await testDb.drop();
  });
  beforeEach(async () => {
    logs = [];
    app = newApp();
    await sql`delete from webhook_deliveries`.execute(db);
    await boss.deleteAllJobs(EVALUATE_QUEUE);
  });

  type Send = { event?: string; delivery?: string; body?: string | Buffer; signature?: string | null; headers?: Record<string, string>; target?: ReturnType<typeof buildApp> };
  const send = (payload: unknown, o: Send = {}) => {
    const body = o.body ?? JSON.stringify(payload);
    const headers: Record<string, string> = { 'content-type': 'application/json', 'x-github-event': o.event ?? 'pull_request', 'x-github-delivery': o.delivery ?? randomUUID(), ...o.headers };
    if (o.signature !== null) headers['x-hub-signature-256'] = o.signature ?? sign(body);
    return (o.target ?? app).inject({ method: 'POST', url: '/webhooks/github', headers, payload: body });
  };
  const jobs = async () => (await boss.findJobs(EVALUATE_QUEUE)).map((j) => j.data);
  const deliveries = async () => (await sql<{ delivery_id: string }>`select delivery_id from webhook_deliveries`.execute(db)).rows.map((r) => r.delivery_id);

  describe('the signature', () => {
    it('refuses a bad signature with 401 before it parses: a body that is not JSON gives 401, not 400', async () => {
      const res = await send(null, { body: 'this is { not json', signature: `sha256=${'0'.repeat(64)}` });
      expect(res.statusCode).toBe(401);
      expect(await jobs()).toEqual([]);
      expect(await deliveries()).toEqual([]);
    });

    it('refuses a missing, malformed or wrong-secret signature, with a good body', async () => {
      expect((await send(prPayload(), { signature: null })).statusCode).toBe(401);
      expect((await send(prPayload(), { signature: 'sha256=abc' })).statusCode).toBe(401);
      expect((await send(prPayload(), { signature: sign(JSON.stringify(prPayload()), 'another-secret-another-secret-123456') })).statusCode).toBe(401);
      expect(await jobs()).toEqual([]);
    });

    it('refuses an empty body and a request with no content type', async () => {
      expect((await send(null, { body: '', signature: null })).statusCode).toBe(401);
      const res = await app.inject({ method: 'POST', url: '/webhooks/github', headers: { 'x-github-event': 'ping' } });
      expect(res.statusCode).toBe(401);
    });

    it('refuses a request that has a signature header but no body', async () => {
      const res = await app.inject({ method: 'POST', url: '/webhooks/github', headers: { 'x-hub-signature-256': sign(''), 'x-github-event': 'ping', 'x-github-delivery': randomUUID() } });
      expect(res.statusCode).toBe(401);
    });

    it('checks the signature even for events we ignore', async () => {
      expect((await send({ zen: 'x' }, { event: 'ping', signature: null })).statusCode).toBe(401);
      expect((await send({ zen: 'x' }, { event: 'ping' })).statusCode).toBe(200);
    });

    it('verifies the raw bytes: odd spacing and unicode are accepted, a re-serialised signature is not', async () => {
      const odd = `{ "action" : "opened",\n "repository":{"id":7,"private":false},"installation":{"id":5},"pull_request":{"number":12,"title":"café \u{1F600}"} }`;
      expect((await send(null, { body: odd })).statusCode).toBe(202);
      const tidy = JSON.stringify(JSON.parse(odd));
      expect((await send(null, { body: odd, signature: sign(tidy) })).statusCode).toBe(401);
    });
  });

  describe('what is accepted', () => {
    it('refuses a content type other than JSON with 415', async () => {
      const body = 'payload=%7B%7D';
      for (const type of ['application/x-www-form-urlencoded', 'text/plain']) {
        const res = await send(null, { body, headers: { 'content-type': type } });
        expect(res.statusCode, type).toBe(415);
      }
    });

    it('accepts a JSON content type with a charset', async () => {
      const res = await send(prPayload(), { headers: { 'content-type': 'application/json; charset=utf-8' } });
      expect(res.statusCode).toBe(202);
    });

    it('refuses a body over the limit with 413 and accepts one exactly at the limit', async () => {
      expect(BODY_LIMIT).toBe(5 * 1024 * 1024);
      const prefix = '{"zen":"';
      const make = (size: number) => prefix + 'a'.repeat(size - prefix.length - 2) + '"}';
      const atLimit = make(BODY_LIMIT);
      expect(Buffer.byteLength(atLimit)).toBe(BODY_LIMIT);
      expect((await send(null, { event: 'ping', body: atLimit })).statusCode).toBe(200);
      const tooBig = make(BODY_LIMIT + 1);
      expect((await send(null, { event: 'ping', body: tooBig })).statusCode).toBe(413);
    });

    it('refuses a bad delivery id or event name with 400 (after the signature)', async () => {
      for (const delivery of ['', 'x', 'abcdef', 'a'.repeat(35), 'a'.repeat(37), 'not a guid', `${randomUUID()}x`, "1'; drop table"]) {
        expect((await send(prPayload(), { delivery })).statusCode, delivery).toBe(400);
      }
      for (const event of ['', 'Pull_Request', 'pull request', 'x'.repeat(41)]) {
        expect((await send(prPayload(), { event })).statusCode, event).toBe(400);
      }
      expect((await send(prPayload(), { headers: { 'x-github-delivery': '' } })).statusCode).toBe(400);
      expect(await jobs()).toEqual([]);
    });

    it('refuses signed text that is not JSON with 400', async () => {
      expect((await send(null, { body: 'not json' })).statusCode).toBe(400);
    });

    it('refuses a signed payload of the wrong shape with 400', async () => {
      expect((await send({ action: 'opened', repository: { id: 7, private: false } })).statusCode).toBe(400);
    });
  });

  describe('events we ignore', () => {
    it('answers 200 at once, saving nothing: other events, other actions, private repositories', async () => {
      const cases: [string, unknown][] = [
        ['ping', { zen: 'hello' }],
        ['star', prPayload()],
        ['pull_request', prPayload({ action: 'assigned' })],
        ['pull_request', prPayload({ repository: { id: 7, private: true } })],
        ['pull_request', prPayload({ repository: { id: 7 } })],
        ['push', { ref: 'refs/heads/feature', repository: { id: 7, private: false, default_branch: 'main' } }],
      ];
      for (const [event, payload] of cases) {
        const res = await send(payload, { event });
        expect(res.statusCode, event).toBe(200);
        expect(res.json()).toEqual({ status: 'ignored' });
      }
      expect(await jobs()).toEqual([]);
      expect(await deliveries()).toEqual([]);
    });
  });

  describe('a valid event', () => {
    it('is saved as a job holding only ids, and the delivery id is recorded', async () => {
      const delivery = randomUUID();
      const res = await send(prPayload({ pull_request: { number: 12, title: 'TITLE-CANARY', body: 'BODY-CANARY' } }), { delivery });
      expect(res.statusCode).toBe(202);
      expect(res.json()).toEqual({ status: 'queued' });
      expect(await jobs()).toEqual([{ kind: 'pr', installationId: 5, repositoryId: 7, prNumber: 12 }]);
      expect(await deliveries()).toEqual([delivery]);
      expect((await sql<{ event: string }>`select event from webhook_deliveries`.execute(db)).rows).toEqual([{ event: 'pull_request' }]);
    });

    it('turns each event we use into its job', async () => {
      const repository = { id: 7, private: false, default_branch: 'main' };
      const cases: [string, unknown, unknown][] = [
        ['pull_request_review', { action: 'submitted', installation: { id: 5 }, repository, pull_request: { number: 3 } }, { kind: 'pr', installationId: 5, repositoryId: 7, prNumber: 3 }],
        ['pull_request', prPayload({ action: 'review_requested' }), { kind: 'pr', installationId: 5, repositoryId: 7, prNumber: 12 }],
        ['check_run', { action: 'completed', installation: { id: 5 }, repository, check_run: { head_sha: SHA } }, { kind: 'commit', installationId: 5, repositoryId: 7, sha: SHA }],
        ['status', { installation: { id: 5 }, repository, sha: SHA }, { kind: 'commit', installationId: 5, repositoryId: 7, sha: SHA }],
        ['issues', { action: 'closed', installation: { id: 5 }, repository, issue: { number: 4 } }, { kind: 'issue', installationId: 5, repositoryId: 7, issueNumber: 4 }],
        ['push', { ref: 'refs/heads/main', installation: { id: 5 }, repository }, { kind: 'contract', installationId: 5, repositoryId: 7 }],
        ['installation', { action: 'created', installation: { id: 5 }, repositories: [{ id: 7, private: false }] }, { kind: 'installation', installationId: 5, action: 'created', repositoryIds: [7] }],
      ];
      for (const [event, payload, expected] of cases) {
        await boss.deleteAllJobs(EVALUATE_QUEUE);
        expect((await send(payload, { event })).statusCode, event).toBe(202);
        expect(await jobs(), event).toEqual([expected]);
      }
    });

    it('answers in well under 10 seconds: 50 deliveries, none slower than a second', async () => {
      let slowest = 0;
      for (let i = 0; i < 50; i++) {
        const start = performance.now();
        const res = await send(prPayload({ pull_request: { number: i + 1 } }));
        slowest = Math.max(slowest, performance.now() - start);
        expect(res.statusCode).toBe(202);
      }
      expect(slowest).toBeLessThan(1000);
      expect((await jobs()).length).toBe(50);
    }, 30_000);
  });

  describe('repeated deliveries', () => {
    it('ignores a repeated delivery id: one job, and the second answer says so', async () => {
      const delivery = randomUUID();
      expect((await send(prPayload(), { delivery })).statusCode).toBe(202);
      const again = await send(prPayload(), { delivery });
      expect(again.statusCode).toBe(200);
      expect(again.json()).toEqual({ status: 'duplicate' });
      expect(await jobs()).toHaveLength(1);
      expect(await deliveries()).toEqual([delivery]);
    });

    it('queues one job when the same delivery arrives many times at once', async () => {
      const delivery = randomUUID();
      const results = await Promise.all(Array.from({ length: 10 }, () => send(prPayload(), { delivery })));
      expect(results.filter((r) => r.statusCode === 202)).toHaveLength(1);
      expect(results.filter((r) => r.statusCode === 200)).toHaveLength(9);
      expect(await jobs()).toHaveLength(1);
    });

    it('does not stop two different events from being queued (they have different delivery ids)', async () => {
      await send(prPayload({ pull_request: { number: 1 } }));
      await send(prPayload({ pull_request: { number: 2 } }));
      expect(await jobs()).toHaveLength(2);
    });

    it('a captured body replayed under a new delivery id is queued again: the signature does not cover the id, so every job must be safe to run twice', async () => {
      const body = JSON.stringify(prPayload());
      expect((await send(null, { body })).statusCode).toBe(202);
      expect((await send(null, { body })).statusCode).toBe(202);
      const queued = await jobs();
      expect(queued).toHaveLength(2);
      expect(queued[1]).toEqual(queued[0]); // the same job twice: the worker must give the same result both times
    });
  });

  describe('when saving fails', () => {
    it('answers 500 and remembers nothing, so GitHub can deliver again', async () => {
      const delivery = randomUUID();
      const failing = newApp({ enqueue: async () => { throw new Error('queue is down'); } });
      expect((await send(prPayload(), { delivery, target: failing })).statusCode).toBe(500);
      expect(await deliveries()).toEqual([]);
      expect(await jobs()).toEqual([]);
      expect((await send(prPayload(), { delivery })).statusCode).toBe(202);
      expect(await jobs()).toHaveLength(1);
    });

    it('is one transaction: a job saved before the failure is rolled back with the delivery id', async () => {
      const failing = newApp({
        enqueue: async (b, job, tx) => {
          await enqueueEvaluation(b, job, tx);
          throw new Error('fails after the job was saved');
        },
      });
      expect((await send(prPayload(), { target: failing })).statusCode).toBe(500);
      expect(await jobs()).toEqual([]);
      expect(await deliveries()).toEqual([]);
    });

    it('answers 5xx at once, not after a hang, when the database is down', async () => {
      const dead = createDb(createPool('postgres://localhost:1/none'));
      const down = newApp({ db: dead });
      const start = performance.now();
      const res = await send(prPayload(), { target: down });
      expect(res.statusCode).toBe(500);
      expect(performance.now() - start).toBeLessThan(5000);
      const ready = await down.inject({ method: 'GET', url: '/readyz' });
      expect(ready.statusCode).toBe(503);
      await dead.destroy();
    });

    it('retries once when the connection was lost, and queues the job once', async () => {
      let tries = 0;
      const flaky = newApp({
        enqueue: async (b, job, tx) => {
          if (++tries === 1) throw Object.assign(new Error('terminating connection'), { code: '57P01' });
          await enqueueEvaluation(b, job, tx);
        },
      });
      expect((await send(prPayload(), { target: flaky })).statusCode).toBe(202);
      expect(tries).toBe(2);
      expect(await jobs()).toHaveLength(1);
      expect(await deliveries()).toHaveLength(1);
    });

    it('does not retry any other failure', async () => {
      let tries = 0;
      const failing = newApp({
        enqueue: async () => {
          tries++;
          throw Object.assign(new Error('duplicate key'), { code: '23505' });
        },
      });
      expect((await send(prPayload(), { target: failing })).statusCode).toBe(500);
      expect(tries).toBe(1);
    });

    it('still saves the event right after the database closed every connection', async () => {
      await send(prPayload({ pull_request: { number: 1 } })); // the pool now holds a connection
      terminateUnnoticed(testDb.url);
      const res = await send(prPayload({ pull_request: { number: 2 } }));
      expect(res.statusCode).toBe(202);
      expect(await jobs()).toHaveLength(2);
    });

    it('gives the database 3 seconds to connect and 5 to answer a query', () => {
      const pool = createPool('postgres://localhost:1/none');
      expect(pool.options.connectionTimeoutMillis).toBe(3000);
      expect(pool.options.statement_timeout).toBe(5000);
      void pool.end();
    });
  });

  describe('health', () => {
    it('/healthz says ok and /readyz checks the database', async () => {
      const health = await app.inject({ method: 'GET', url: '/healthz' });
      expect(health.statusCode).toBe(200);
      expect(health.json()).toEqual({ status: 'ok' });
      const ready = await app.inject({ method: 'GET', url: '/readyz' });
      expect(ready.statusCode).toBe(200);
      expect(ready.json()).toEqual({ status: 'ready' });
    });
  });

  describe('the log', () => {
    it('never holds a payload, a header, the signature or the secret, on any path', async () => {
      const delivery = randomUUID();
      const hostile = { title: 'TITLE-CANARY', body: 'BODY-CANARY', head: { ref: 'BRANCH-CANARY' } };
      const okBody = JSON.stringify(prPayload({ pull_request: { number: 12, ...hostile } }));
      await send(null, { body: okBody, delivery }); // queued
      await send(null, { body: okBody, delivery }); // duplicate
      await send(null, { body: okBody, signature: `sha256=${'1'.repeat(64)}` }); // bad signature
      await send(null, { body: `not json BODY-CANARY`, headers: { authorization: 'Bearer AUTH-CANARY' } }); // bad json
      await send({ zen: 'BODY-CANARY' }, { event: 'ping' }); // ignored
      await send(null, { body: okBody, event: 'bad event' }); // bad header
      await send(null, { body: JSON.stringify({ action: 'opened', title: 'BODY-CANARY' }) }); // malformed
      await send(null, { body: 'BODY-CANARY', headers: { 'content-type': 'text/plain' } }); // 415
      await send(null, { body: okBody, target: newApp({ enqueue: async () => { throw new Error('boom'); } }) }); // 500
      await app.inject({ method: 'POST', url: '/webhooks/github?token=QUERY-CANARY', headers: { 'content-type': 'application/json' }, payload: '{}' });
      const all = logs.join('');
      expect(all.length).toBeGreaterThan(0);
      for (const secret of [SECRET, sign(okBody), '1'.repeat(64), 'CANARY']) expect(all, secret).not.toContain(secret);
      expect(all).not.toMatch(/canary/i);
    });

    it('records what happened: delivery id, event, repository, outcome', async () => {
      const delivery = randomUUID();
      await send(prPayload(), { delivery });
      const line = logs.map((l) => JSON.parse(l)).find((l) => l.delivery === delivery);
      expect(line).toMatchObject({ delivery, event: 'pull_request', action: 'opened', repositoryId: 7, outcome: 'queued' });
    });
  });
});
