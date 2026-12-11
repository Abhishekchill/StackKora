import { z } from 'zod';
import type { Job } from './queue.ts';

/**
 * Which webhook events we use, and what each becomes. Pure: no network, no database. The payload is hostile
 * input, so only ids, numbers, a sha and an action word from our own list are read from it. A title, body,
 * branch name or file name is never read, so it can never reach a job or a log.
 */
export type Routed =
  | { outcome: 'ignored'; reason: 'event' | 'action' | 'private' | 'branch' }
  | { outcome: 'malformed' }
  | { outcome: 'job'; job: Job; action: string | null; repositoryId: number | null };

const id = z.int().positive();
const sha = z.string().regex(/^[0-9a-f]{40,64}$/);
/** `private` is optional here on purpose: a missing value is "unknown", and unknown is dropped, never treated as public. */
const repository = z.object({ id, private: z.boolean().optional(), default_branch: z.string().optional() });
type Repository = z.infer<typeof repository>;
const listed = z.array(z.object({ id, private: z.boolean().optional() }));
const publicIds = (repos: z.infer<typeof listed> | undefined): number[] => (repos ?? []).filter((r) => r.private === false).map((r) => r.id);

type Spec = { actions: ReadonlySet<string> | null; route: (payload: unknown, action: string | null) => Routed };

/** The installation an App's event came through: a token cannot be asked for without it. */
const installationOf = z.object({ installation: z.object({ id }) });

/** A job before the installation is added to it. */
type Unplaced = { [K in Job['kind']]: Omit<Extract<Job, { kind: K }>, 'installationId'> }[Exclude<Job['kind'], 'installation'>];

/** An event of one repository. Only a repository that says `private: false` is used (decision 29). */
function repoEvent<S extends z.ZodType<{ repository: Repository }>>(actions: string[] | null, schema: S, toJob: (data: z.infer<S>, repo: Repository) => Unplaced | null): Spec {
  return {
    actions: actions && new Set(actions),
    route(payload, action) {
      const parsed = schema.safeParse(payload);
      if (!parsed.success) return { outcome: 'malformed' };
      const repo = parsed.data.repository;
      if (repo.private !== false) return { outcome: 'ignored', reason: 'private' };
      const job = toJob(parsed.data, repo);
      if (job === null) return { outcome: 'ignored', reason: 'branch' };
      const placed = installationOf.safeParse(payload);
      if (!placed.success) return { outcome: 'malformed' };
      return { outcome: 'job', job: { ...job, installationId: placed.data.installation.id }, action, repositoryId: repo.id };
    },
  };
}

/** An event of one installation; it carries the ids of the public repositories it names. */
function installationEvent<S extends z.ZodType<{ installation: { id: number } }>>(actions: string[], schema: S, repositories: (data: z.infer<S>, action: string) => z.infer<typeof listed> | undefined): Spec {
  return {
    actions: new Set(actions),
    route(payload, action) {
      const parsed = schema.safeParse(payload);
      if (!parsed.success || action === null) return { outcome: 'malformed' };
      const job: Job = { kind: 'installation', installationId: parsed.data.installation.id, action, repositoryIds: publicIds(repositories(parsed.data, action)) };
      return { outcome: 'job', job, action, repositoryId: null };
    },
  };
}

const pr = z.object({ repository, pull_request: z.object({ number: id }) });
const prJob = (d: z.infer<typeof pr>, repo: Repository): Unplaced => ({ kind: 'pr', repositoryId: repo.id, prNumber: d.pull_request.number });

/** event name -> what we do with it. Any event or action not listed here is ignored. */
const SPECS = new Map<string, Spec>([
  ['pull_request', repoEvent(['opened', 'reopened', 'synchronize', 'edited', 'ready_for_review', 'converted_to_draft', 'closed', 'labeled', 'unlabeled', 'review_requested', 'review_request_removed'], pr, prJob)],
  ['pull_request_review', repoEvent(['submitted', 'dismissed'], pr, prJob)],
  ['check_run', repoEvent(['completed'], z.object({ repository, check_run: z.object({ head_sha: sha }) }), (d, repo) => ({ kind: 'commit', repositoryId: repo.id, sha: d.check_run.head_sha }))],
  ['workflow_run', repoEvent(['requested', 'completed'], z.object({ repository, workflow_run: z.object({ head_sha: sha }) }), (d, repo) => ({ kind: 'commit', repositoryId: repo.id, sha: d.workflow_run.head_sha }))],
  ['status', repoEvent(null, z.object({ repository, sha }), (d, repo) => ({ kind: 'commit', repositoryId: repo.id, sha: d.sha }))],
  ['issues', repoEvent(['labeled', 'unlabeled', 'closed', 'reopened', 'deleted', 'transferred'], z.object({ repository, issue: z.object({ number: id }) }), (d, repo) => ({ kind: 'issue', repositoryId: repo.id, issueNumber: d.issue.number }))],
  // A push to the default branch is only a trigger to read the contract again. Evaluation always reads it fresh, so a missed push is harmless.
  ['push', repoEvent(null, z.object({ repository, ref: z.string() }), (d, repo) => (d.ref === `refs/heads/${repo.default_branch}` ? { kind: 'contract', repositoryId: repo.id } : null))],
  ['installation', installationEvent(['created', 'deleted', 'suspend', 'unsuspend'], z.object({ installation: z.object({ id }), repositories: listed.optional() }), (d) => d.repositories)],
  ['installation_repositories', installationEvent(['added', 'removed'], z.object({ installation: z.object({ id }), repositories_added: listed.optional(), repositories_removed: listed.optional() }), (d, action) => (action === 'added' ? d.repositories_added : d.repositories_removed))],
]);

export function routeEvent(event: string, payload: unknown): Routed {
  const spec = SPECS.get(event);
  if (spec === undefined) return { outcome: 'ignored', reason: 'event' };
  let action: string | null = null;
  if (spec.actions !== null) {
    const given = typeof payload === 'object' && payload !== null ? (payload as { action?: unknown }).action : undefined;
    if (typeof given !== 'string' || !spec.actions.has(given)) return { outcome: 'ignored', reason: 'action' };
    action = given;
  }
  return spec.route(payload, action);
}
