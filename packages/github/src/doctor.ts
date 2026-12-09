import type { DoctorPr, DoctorRun, DoctorStatus } from '@stackkora/engine';
import { checkPublic, type Reader } from './past.ts';

/**
 * What `stackkora doctor` reads: the most recently updated PRs of any state, with their files, check
 * runs and commit statuses, plus the repository's labels and file list. Read-only; plain GETs.
 * Anything that cannot be read in full is null (or set aside), never guessed.
 */

const SHA = /^[0-9a-f]{40}$/;
const PAGE = 100;
const MAX_RUN_PAGES = 5;
const MAX_STATUS_PAGES = 5;
const MAX_LABEL_PAGES = 5;

export type Sample = {
  defaultBranch: string;
  prs: DoctorPr[];
  /** PRs whose CI could not be read in full, with the reason. They are left out of `prs`. */
  skipped: { number: number; why: string }[];
  labels: string[] | null;
  repoFiles: string[] | null;
};

type Raw = Record<string, unknown>;
const isObject = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown) => (typeof v === 'string' ? v : '');

async function readRuns(client: Reader, base: string, sha: string): Promise<DoctorRun[] | string> {
  const runs: DoctorRun[] = [];
  for (let page = 1; page <= MAX_RUN_PAGES; page++) {
    const body = (await client.get(`${base}/commits/${sha}/check-runs?filter=all&per_page=${PAGE}&page=${page}`)) as { total_count?: number; check_runs?: unknown[] };
    const total = typeof body.total_count === 'number' ? body.total_count : 0;
    if (total > MAX_RUN_PAGES * PAGE) return `The final commit has ${total} check runs; only up to ${MAX_RUN_PAGES * PAGE} are read.`;
    const rows = Array.isArray(body.check_runs) ? body.check_runs : [];
    for (const r of rows) {
      if (!isObject(r) || typeof r['id'] !== 'number') continue;
      const app = isObject(r['app']) && typeof r['app']['id'] === 'number' ? r['app']['id'] : 0;
      const conclusion = typeof r['conclusion'] === 'string' ? r['conclusion'] : null;
      runs.push({ id: r['id'], name: text(r['name']), appId: app, completed: r['status'] === 'completed', conclusion });
    }
    if (runs.length >= total || rows.length === 0) break;
  }
  return runs;
}

async function readStatuses(client: Reader, base: string, sha: string): Promise<DoctorStatus[] | string> {
  const statuses: DoctorStatus[] = [];
  for (let page = 1; ; page++) {
    const rows = (await client.get(`${base}/commits/${sha}/statuses?per_page=${PAGE}&page=${page}`)) as unknown[];
    if (!Array.isArray(rows)) return 'GitHub sent commit statuses in a form that was not understood.';
    for (const r of rows) {
      if (!isObject(r)) continue;
      const c = isObject(r['creator']) && typeof r['creator']['login'] === 'string' ? { login: r['creator']['login'], isBot: r['creator']['type'] === 'Bot' } : null;
      statuses.push({ context: text(r['context']), creator: c });
    }
    if (rows.length < PAGE) return statuses;
    if (page === MAX_STATUS_PAGES) return `The final commit has at least ${MAX_STATUS_PAGES * PAGE} commit statuses, which are not read in full.`;
  }
}

async function readLabels(client: Reader, base: string): Promise<string[] | null> {
  const labels: string[] = [];
  for (let page = 1; page <= MAX_LABEL_PAGES; page++) {
    const rows = (await client.get(`${base}/labels?per_page=${PAGE}&page=${page}`)) as unknown[];
    if (!Array.isArray(rows)) return null;
    for (const r of rows) if (isObject(r) && typeof r['name'] === 'string') labels.push(r['name']);
    if (rows.length < PAGE) return labels;
  }
  return null;
}

async function readTree(client: Reader, base: string, branch: string): Promise<string[] | null> {
  const body = (await client.get(`${base}/git/trees/${encodeURIComponent(branch)}?recursive=1`)) as { truncated?: boolean; tree?: unknown[] };
  if (body.truncated !== false || !Array.isArray(body.tree)) return null;
  return body.tree.flatMap((e) => (isObject(e) && e['type'] === 'blob' && typeof e['path'] === 'string' ? [e['path']] : []));
}

export async function readSample(client: Reader, owner: string, repo: string, count = 20): Promise<Sample> {
  const { defaultBranch } = await checkPublic(client, owner, repo);
  const base = `/repos/${owner}/${repo}`;

  const list = (await client.get(`${base}/pulls?state=all&sort=updated&direction=desc&per_page=${count}`)) as unknown;
  if (!Array.isArray(list)) throw new Error('GitHub did not answer with a list of pull requests.');

  const prs: DoctorPr[] = [];
  const skipped: Sample['skipped'] = [];
  for (const item of list) {
    if (!isObject(item) || typeof item['number'] !== 'number' || !Number.isInteger(item['number'])) continue;
    const number = item['number'];
    const sha = isObject(item['head']) ? text(item['head']['sha']) : '';
    if (!SHA.test(sha)) {
      skipped.push({ number, why: 'The final commit id looks wrong, so its CI results were not read.' });
      continue;
    }
    const fileRows = (await client.get(`${base}/pulls/${number}/files?per_page=${PAGE}`)) as unknown[];
    const files = Array.isArray(fileRows) && fileRows.length < PAGE ? fileRows.flatMap((f) => (isObject(f) && typeof f['filename'] === 'string' ? [f['filename']] : [])) : null;
    const runs = await readRuns(client, base, sha);
    if (typeof runs === 'string') {
      skipped.push({ number, why: runs });
      continue;
    }
    const statuses = await readStatuses(client, base, sha);
    if (typeof statuses === 'string') {
      skipped.push({ number, why: statuses });
      continue;
    }
    prs.push({ number, files, runs, statuses });
  }

  return { defaultBranch, prs, skipped, labels: await readLabels(client, base), repoFiles: await readTree(client, base, defaultBranch) };
}
