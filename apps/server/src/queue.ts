import { PgBoss } from 'pg-boss';

export const EVALUATE_QUEUE = 'evaluate';

/** Evaluate one pull request. Only ids and numbers: the worker reads everything else from GitHub. */
export type EvaluationJob = { repositoryId: number; prNumber: number };

/**
 * Starts pg-boss (its tables live in its own `pgboss` schema, made by pg-boss itself). The queue is
 * `key_strict_fifo` on the repository id: jobs of one repository run one at a time, in order, so two events
 * can never take the last review slot together; jobs of other repositories are not held back.
 */
export async function startQueue(connectionString: string): Promise<PgBoss> {
  const boss = new PgBoss(connectionString);
  await boss.start();
  await boss.createQueue(EVALUATE_QUEUE, { policy: 'key_strict_fifo' });
  return boss;
}

export async function enqueueEvaluation(boss: PgBoss, job: EvaluationJob): Promise<void> {
  if (!Number.isSafeInteger(job.repositoryId)) throw new Error('an evaluation job needs a repositoryId');
  await boss.send(EVALUATE_QUEUE, job, { singletonKey: String(job.repositoryId) });
}

/** One handler call per job. A handler that throws fails the job, and pg-boss retries it. */
export async function workEvaluations(boss: PgBoss, handler: (job: EvaluationJob) => Promise<void>, localConcurrency = 4): Promise<void> {
  await boss.work<EvaluationJob>(EVALUATE_QUEUE, { localConcurrency, batchSize: 1, pollingIntervalSeconds: 0.5 }, async (jobs) => {
    // One job per batch (batchSize 1); a loop, so a changed batch size can never drop a job unhandled.
    for (const job of jobs) await handler(job.data);
  });
}
