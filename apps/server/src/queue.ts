import { PgBoss, type Db, type JobWithMetadata } from 'pg-boss';
import { describeError, logToConsole, type ErrorLog } from './db.ts';

export const EVALUATE_QUEUE = 'evaluate';
export const FAILED_QUEUE = 'evaluate_failed';

/**
 * What the webhook receiver queues: one tiny job per event. Only ids, numbers, a commit sha and an action word
 * from a fixed list: never a title, body, branch or file name. The worker reads everything else from GitHub.
 * Every job must be safe to run twice: a captured delivery can be replayed (see docs/FOUNDATION.md).
 */
export type Job =
  | { kind: 'pr'; installationId: number; repositoryId: number; prNumber: number }
  | { kind: 'commit'; installationId: number; repositoryId: number; sha: string }
  | { kind: 'issue'; installationId: number; repositoryId: number; issueNumber: number }
  | { kind: 'contract'; installationId: number; repositoryId: number }
  | { kind: 'installation'; installationId: number; action: string; repositoryIds: number[] };

/** Jobs with the same key run one at a time, in order: the repository, or the installation for its own events. */
export const jobKey = (job: Job): string => (job.kind === 'installation' ? `installation-${job.installationId}` : String(job.repositoryId));

/** A job that failed every time. Kept 30 days so the repair job (or a person) can see why and queue it again. */
export type FailedEvaluation = { id: string; job: Job; reason: string; attempts: number };

type Retry = { retryLimit: number; retryDelay: number; retryBackoff: boolean; retryDelayMax: number };
/** 6 tries: now, then after about 30 s, 1 min, 2 min, 4 min and 8 min (never more than 15 min between tries). */
const RETRY: Retry = { retryLimit: 5, retryDelay: 30, retryBackoff: true, retryDelayMax: 900 };
const FAILED_KEPT_SECONDS = 30 * 24 * 60 * 60;
const REASON_MAX = 500;

/**
 * Starts pg-boss (its tables live in its own `pgboss` schema, made by pg-boss itself). The queue is
 * `key_strict_fifo` on the repository id: jobs of one repository run one at a time, in order, so two events
 * can never take the last review slot together; jobs of other repositories are not held back.
 *
 * Strict order has a price: a job that has failed for good would hold back its repository for ever. So a
 * job that fails every time is retried with backoff, then moved aside (see `workEvaluations`).
 */
export async function startQueue(connectionString: string, retry: Partial<Retry> = {}, log: ErrorLog = logToConsole): Promise<PgBoss> {
  const boss = new PgBoss(connectionString);
  // pg-boss emits 'error' when one of its connections fails (the database restarted, a connection was
  // terminated). With no listener that would crash the process; it reconnects by itself.
  boss.on('error', (error) => log(describeError('the job queue lost a database connection; it will reconnect', error)));
  await boss.start();
  await boss.createQueue(FAILED_QUEUE, { retentionSeconds: FAILED_KEPT_SECONDS });
  await boss.createQueue(EVALUATE_QUEUE, { policy: 'key_strict_fifo', ...RETRY, ...retry });
  return boss;
}

/** `db` makes the job part of a database transaction (the webhook receiver saves the delivery id in the same one). */
export async function enqueueEvaluation(boss: PgBoss, job: Job, db?: Db): Promise<void> {
  const id = job.kind === 'installation' ? job.installationId : job.repositoryId;
  if (!Number.isSafeInteger(id)) throw new Error('a job needs a repositoryId (or an installationId)');
  await boss.send(EVALUATE_QUEUE, job, { singletonKey: jobKey(job), ...(db ? { db } : {}) });
}

/** The error's message only: never its stack (file paths) and never more than REASON_MAX characters. */
const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error)).slice(0, REASON_MAX);

const setAside = (boss: PgBoss, job: Job, reason: string, attempts: number) => boss.send(FAILED_QUEUE, { job, reason, attempts });

/**
 * One handler call per job. A handler that throws fails the attempt and pg-boss tries again later. On the
 * last try the failure is recorded in the failed queue and the job ends normally, which releases its
 * repository: the next job of that repository runs.
 */
export async function workEvaluations(boss: PgBoss, handler: (job: Job) => Promise<void>, localConcurrency = 4): Promise<void> {
  await boss.work(EVALUATE_QUEUE, { localConcurrency, batchSize: 1, pollingIntervalSeconds: 0.5, includeMetadata: true }, async (jobs: JobWithMetadata<Job>[]) => {
    // One job per batch (batchSize 1); a loop, so a changed batch size can never drop a job unhandled.
    for (const job of jobs) {
      try {
        await handler(job.data);
      } catch (error) {
        if (job.retryCount < job.retryLimit) throw error;
        await setAside(boss, job.data, reasonOf(error), job.retryCount + 1);
      }
    }
  });
}

/**
 * A safety net for the hourly repair job: a job pg-boss itself marked failed (for example the process died on
 * its last try) would hold back its repository for ever. Move each one to the failed queue and delete it.
 * Returns how many were moved.
 */
export async function setAsideStuckEvaluations(boss: PgBoss): Promise<number> {
  const stuck = (await boss.findJobs<Job>(EVALUATE_QUEUE)).filter((j) => j.state === 'failed');
  for (const job of stuck) {
    const message = (job.output as { message?: unknown } | null)?.message;
    await setAside(boss, job.data, typeof message === 'string' ? message.slice(0, REASON_MAX) : 'the job failed', job.retryCount + 1);
    await boss.deleteJob(EVALUATE_QUEUE, job.id);
  }
  return stuck.length;
}

export async function listFailedEvaluations(boss: PgBoss): Promise<FailedEvaluation[]> {
  const jobs = await boss.findJobs<{ job: Job; reason: string; attempts: number }>(FAILED_QUEUE);
  return jobs.map((j) => ({ id: j.id, job: j.data.job, reason: j.data.reason, attempts: j.data.attempts }));
}

/** Queue every moved-aside job again and forget its failure record. Returns how many. */
export async function requeueFailedEvaluations(boss: PgBoss): Promise<number> {
  const failed = await listFailedEvaluations(boss);
  for (const f of failed) {
    await enqueueEvaluation(boss, f.job);
    await boss.deleteJob(FAILED_QUEUE, f.id);
  }
  return failed.length;
}
