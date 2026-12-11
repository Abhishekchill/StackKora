import Fastify from 'fastify';
import type { Kysely } from 'kysely';
import { sql } from 'kysely';
import { fromKysely, type PgBoss } from 'pg-boss';
import type { Writable } from 'node:stream';
import { retryLostConnection, type Database } from './db.ts';
import { routeEvent } from './events.ts';
import { enqueueEvaluation } from './queue.ts';
import { verifySignature } from './signature.ts';

/** GitHub's own limit is 25 MB, but real events are far smaller. A refused real event is lost (GitHub does not resend), so this is generous. */
export const BODY_LIMIT = 5 * 1024 * 1024;

const DELIVERY_ID = /^[0-9a-f-]{36}$/i;
const EVENT_NAME = /^[a-z_]{1,40}$/;

export type AppDeps = {
  secret: string;
  db: Kysely<Database>;
  boss: PgBoss;
  /** Replaceable so a test can make saving the job fail. */
  enqueue?: typeof enqueueEvaluation;
  /** Where the log lines go (default: standard output). */
  logStream?: Writable;
};

/**
 * The webhook receiver. For each delivery, in this order, and each step before the next:
 * 1. only `application/json` (415), and a body of at most BODY_LIMIT (413, refused before it is all read);
 * 2. the signature, over the raw bytes, before any parsing (401 for a missing, malformed or wrong one);
 * 3. the delivery and event headers (400), then the JSON (400);
 * 4. an event or action we do not use, or a private repository: `200 ignored`, nothing saved;
 * 5. in ONE transaction: remember the delivery id and queue the job. A repeated id: `200 duplicate`. If the
 *    job cannot be saved, nothing is remembered and the answer is 500, so a redelivery still works. `202 queued`.
 *
 * The log has the delivery id, event, action, repository id, outcome and status code. Never a body, a header
 * or the secret.
 */
export function buildApp({ secret, db, boss, enqueue = enqueueEvaluation, logStream }: AppDeps) {
  const app = Fastify({
    bodyLimit: BODY_LIMIT,
    logger: {
      level: 'info',
      ...(logStream ? { stream: logStream } : {}),
      // Method and path only: no headers, no query string, no client address.
      serializers: {
        req: (req) => ({ method: req.method, url: req.url.replace(/\?.*$/s, '') }),
        res: (res) => ({ statusCode: res.statusCode }),
      },
    },
  });

  // Fastify also reads text/plain by default; we take JSON only (anything else is 415).
  app.removeAllContentTypeParsers();
  // Keep the raw bytes: the signature is over them, and the JSON is parsed by hand after the check.
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_request, body, done) => done(null, body));

  app.get('/healthz', async () => ({ status: 'ok' }));
  app.get('/readyz', async (_request, reply) => {
    try {
      await sql`select 1`.execute(db);
      return { status: 'ready' };
    } catch {
      return reply.code(503).send({ status: 'database unavailable' });
    }
  });

  app.post('/webhooks/github', async (request, reply) => {
    const raw = request.body;
    if (!Buffer.isBuffer(raw) || !verifySignature(secret, raw, request.headers['x-hub-signature-256'])) {
      request.log.warn({ outcome: 'bad-signature' }, 'webhook refused');
      return reply.code(401).send({ error: 'bad signature' });
    }

    const delivery = request.headers['x-github-delivery'];
    const event = request.headers['x-github-event'];
    if (typeof delivery !== 'string' || !DELIVERY_ID.test(delivery) || typeof event !== 'string' || !EVENT_NAME.test(event)) {
      request.log.warn({ outcome: 'bad-headers' }, 'webhook refused');
      return reply.code(400).send({ error: 'bad headers' });
    }

    let payload: unknown;
    try {
      payload = JSON.parse(raw.toString('utf8'));
    } catch {
      request.log.warn({ delivery, event, outcome: 'bad-json' }, 'webhook refused');
      return reply.code(400).send({ error: 'bad json' });
    }

    const routed = routeEvent(event, payload);
    if (routed.outcome === 'ignored') {
      request.log.info({ delivery, event, outcome: 'ignored', reason: routed.reason }, 'webhook ignored');
      return reply.code(200).send({ status: 'ignored' });
    }
    if (routed.outcome === 'malformed') {
      request.log.warn({ delivery, event, outcome: 'malformed' }, 'webhook refused');
      return reply.code(400).send({ error: 'malformed payload' });
    }

    const { job, action, repositoryId } = routed;
    try {
      // Retried once if the connection was lost: GitHub does not send a delivery again. If the first try had
      // committed after all, the second finds the delivery id and answers "duplicate": the job was saved.
      const queued = await retryLostConnection(() => db.transaction().execute(async (trx) => {
        const saved = await trx
          .insertInto('webhook_deliveries')
          .values({ delivery_id: delivery, event })
          .onConflict((oc) => oc.column('delivery_id').doNothing())
          .returning('delivery_id')
          .executeTakeFirst();
        if (saved === undefined) return false;
        await enqueue(boss, job, fromKysely(trx));
        return true;
      }), (line) => request.log.warn(line));
      request.log.info({ delivery, event, action, repositoryId, outcome: queued ? 'queued' : 'duplicate' }, 'webhook handled');
      return reply.code(queued ? 202 : 200).send({ status: queued ? 'queued' : 'duplicate' });
    } catch (error) {
      request.log.error({ delivery, event, outcome: 'error', error: error instanceof Error ? error.message.slice(0, 200) : 'unknown' }, 'webhook failed');
      return reply.code(500).send({ error: 'could not save the job' });
    }
  });

  return app;
}
