import { applicableChecks, known, unknownFact, usesWhenPaths, type CheckRun, type CommitStatus, type Contract, type Fact, type LinkedIssue, type PullRequestFacts, type WorkflowRun } from '@stackkora/engine';
import type { Client } from './client.ts';

/** What the backtest needs from the client. */
export type Reader = Pick<Client, 'get' | 'graphql'>;

// ---------- what GitHub sends (only the fields read) ----------

export type RawEvent = { __typename: 'LabeledEvent' | 'UnlabeledEvent' | 'ClosedEvent' | 'ReopenedEvent'; createdAt: string; label?: { name: string } };
export type RawIssue = {
  number: number;
  createdAt: string;
  repository: { nameWithOwner: string };
  timelineItems: { totalCount: number; nodes: RawEvent[] };
};
export type RawFile = { path: string; additions: number; deletions: number };
export type RawPr = {
  number: number;
  title: string;
  body: string;
  mergedAt: string | null;
  closedAt: string | null;
  isDraft: boolean;
  lastEditedAt: string | null;
  baseRefName: string;
  headRefOid: string;
  additions: number;
  deletions: number;
  changedFiles: number;
  authorAssociation: string;
  author: { login: string; __typename: string } | null;
  files: { nodes: RawFile[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } };
  closingIssuesReferences: { totalCount: number; nodes: RawIssue[] };
  /** Renames of the PR's title, to find the title it had when it ended. Missing: not read. */
  titleEvents?: { filteredCount: number; nodes: { createdAt: string; previousTitle: string }[] };
};
export type RawCheckRun = { id: number; name: string; head_sha: string; status: string; conclusion: string | null; started_at: string | null; completed_at: string | null; app: { id: number } | null };
export type RawWorkflowRun = { name: string; head_sha: string; status: string; conclusion: string | null; created_at: string; updated_at: string };
export type RawStatus = { id: number; context: string; state: string; created_at: string; creator: { login: string; type: string } | null };
export type RawCi = { checkRuns: RawCheckRun[]; workflowRuns: RawWorkflowRun[]; statuses?: RawStatus[] };

// ---------- who is left out ----------

export const EXCLUDE_REASONS = ['bot', 'owner', 'member', 'collaborator', 'deleted author'] as const;
export type ExcludeReason = (typeof EXCLUDE_REASONS)[number];

/**
 * The PR's author is a bot, a deleted account, or shows as owner, member or collaborator.
 * GitHub's label reflects today, not the PR's day, so this is an approximation.
 */
export function excludeReason(pr: Pick<RawPr, 'author' | 'authorAssociation'>): ExcludeReason | null {
  if (pr.author === null) return 'deleted author';
  if (pr.author.__typename === 'Bot') return 'bot';
  switch (pr.authorAssociation) {
    case 'OWNER': return 'owner';
    case 'MEMBER': return 'member';
    case 'COLLABORATOR': return 'collaborator';
    default: return null;
  }
}

export type Rebuilt =
  | { kind: 'excluded'; number: number; reason: ExcludeReason }
  | { kind: 'rebuilt'; number: number; title: string; ended: 'merged' | 'closed'; endedAt: string; baseIsDefault: boolean; facts: PullRequestFacts };

export function tallyExclusions(list: readonly Rebuilt[]) {
  const excluded = Object.fromEntries(EXCLUDE_REASONS.map((r) => [r, 0])) as Record<ExcludeReason, number>;
  let included = 0;
  for (const item of list) {
    if (item.kind === 'excluded') excluded[item.reason]++;
    else included++;
  }
  return { included, excluded };
}

// ---------- building facts as of the moment just before the end ----------

export type Context = { owner: string; repo: string; defaultBranch: string; contract: Contract };
export type Extras = {
  ci?: RawCi | { unknown: string };
  moreFiles?: RawFile[];
  mergedBefore?: number;
};

const ms = (iso: string) => Date.parse(iso);
const MAX_FILES = 3000;
const NO_STATUS = 'GitHub returned no commit statuses for the final commit. Either none were set, or GitHub no longer keeps them (they disappear after about 90 days), and the two cannot be told apart.';
const STATUS_STATES = new Set(['success', 'pending', 'failure', 'error']);
const NO_CI = 'GitHub returned no CI results for the final commit. Either no CI ran, or GitHub no longer keeps results this old, and the two cannot be told apart.';

const needsFiles = (c: Contract) =>
  c.rules.protected_paths !== null ||
  c.rules.tests_changed !== null ||
  (c.rules.accepted_issue !== null && c.rules.accepted_issue.required_when?.paths != null) ||
  (c.rules.size !== null && c.rules.size.ignore.length > 0) ||
  (c.rules.required_checks !== null && usesWhenPaths(c.rules.required_checks));

/** All the PR's files with their sizes, if GitHub gave every one of them. */
function allFiles(raw: RawPr, extras: Extras): RawFile[] | null {
  const files = [...raw.files.nodes, ...(extras.moreFiles ?? [])];
  return raw.changedFiles <= MAX_FILES && files.length >= raw.changedFiles ? files : null;
}

/** Which CI results are needed: check runs and workflow runs, commit statuses, or both, for the required checks that apply to this PR's files. */
function ciWants(c: Contract, files: RawFile[] | null): { runs: boolean; statuses: boolean } {
  const rc = c.rules.required_checks;
  const applicable = rc === null ? [] : applicableChecks(rc, files && files.map((f) => f.path));
  return { runs: applicable.some((k) => !k.status), statuses: applicable.some((k) => k.status) };
}

/** State and labels of an issue just before `t`, by replaying its events. The merge's own close is at `t`, so it is not replayed. */
function issueAt(issue: RawIssue, t: number, repoFull: string): Fact<LinkedIssue> {
  if (ms(issue.createdAt) >= t) return unknownFact(`Issue #${issue.number} was created after the pull request ended.`);
  if (issue.timelineItems.totalCount > issue.timelineItems.nodes.length) {
    return unknownFact(`Issue #${issue.number} has more than ${issue.timelineItems.nodes.length} label and state events, so its history was not read in full.`);
  }
  let state: 'open' | 'closed' = 'open';
  const labels = new Set<string>();
  const ordered = issue.timelineItems.nodes.map((e, i) => ({ e, i })).sort((a, b) => ms(a.e.createdAt) - ms(b.e.createdAt) || a.i - b.i);
  for (const { e } of ordered) {
    if (ms(e.createdAt) >= t) continue;
    if (e.__typename === 'ClosedEvent') state = 'closed';
    else if (e.__typename === 'ReopenedEvent') state = 'open';
    else if (e.label) {
      if (e.__typename === 'LabeledEvent') labels.add(e.label.name);
      else labels.delete(e.label.name);
    }
  }
  return known({ number: issue.number, state, labels: [...labels], sameRepository: issue.repository.nameWithOwner.toLowerCase() === repoFull.toLowerCase() });
}

const STATUSES = new Set(['queued', 'in_progress', 'completed']);
const CONCLUSIONS = new Set(['success', 'failure', 'neutral', 'cancelled', 'skipped', 'timed_out', 'action_required', 'stale']);

/** One CI result as of `t`; null if it did not exist yet; a string if GitHub sent something we do not recognise. */
function resultAt(status: string, rawConclusion: string | null, startedAt: string | null, changedAt: string | null, t: number): { status: CheckRun['status']; conclusion: CheckRun['conclusion'] } | null | string {
  if (startedAt && ms(startedAt) > t) return null;
  // GitHub's workflow runs can end in `startup_failure` (the workflow could not start): a failure.
  const conclusion = rawConclusion === 'startup_failure' ? 'failure' : rawConclusion;
  if (conclusion !== null && !CONCLUSIONS.has(conclusion)) return `GitHub reported a CI result this tool does not recognise ("${conclusion.slice(0, 40).replace(/[^\w-]/g, '?')}").`;
  if (changedAt && ms(changedAt) > t) return { status: 'in_progress', conclusion: null };
  const s = STATUSES.has(status) ? (status as CheckRun['status']) : ['waiting', 'requested', 'pending'].includes(status) ? 'queued' : 'in_progress';
  return { status: s, conclusion: s === 'completed' ? (conclusion as CheckRun['conclusion']) : null };
}

function ciAt(raw: RawCi, t: number, sha: string, wants: { runs: boolean; statuses: boolean }): Fact<{ checkRuns: CheckRun[]; workflowRuns: WorkflowRun[]; statuses?: CommitStatus[] }> {
  const checkRuns: CheckRun[] = [];
  const workflowRuns: WorkflowRun[] = [];
  for (const r of raw.checkRuns) {
    const at = resultAt(r.status, r.conclusion, r.started_at, r.completed_at, t);
    if (typeof at === 'string') return unknownFact(at);
    if (at) checkRuns.push({ id: r.id, name: r.name, appId: r.app?.id ?? 0, headSha: r.head_sha, ...at });
  }
  for (const r of raw.workflowRuns) {
    const at = resultAt(r.status, r.conclusion, r.created_at, r.updated_at, t);
    if (typeof at === 'string') return unknownFact(at);
    if (at) workflowRuns.push({ name: r.name, headSha: r.head_sha, ...at });
  }
  if (wants.runs && checkRuns.length === 0 && workflowRuns.length === 0) return unknownFact(NO_CI);
  if (raw.statuses === undefined) return wants.statuses ? unknownFact('The commit statuses could not be read.') : known({ checkRuns, workflowRuns });
  const statuses: CommitStatus[] = [];
  for (const s of raw.statuses) {
    if (!STATUS_STATES.has(s.state)) return unknownFact(`GitHub reported a commit status state this tool does not recognise ("${s.state.slice(0, 40).replace(/[^\w-]/g, '?')}").`);
    if (ms(s.created_at) > t) continue;
    statuses.push({ id: s.id, context: s.context, state: s.state as CommitStatus['state'], headSha: sha, creator: s.creator && { login: s.creator.login, isBot: s.creator.type === 'Bot' } });
  }
  // Nothing at all may mean they expired; statuses that only came after the end do not.
  if (wants.statuses && raw.statuses.length === 0) return unknownFact(NO_STATUS);
  return known({ checkRuns, workflowRuns, statuses });
}

/** The title just before the PR ended: before the first rename at or after the end. */
function titleAt(raw: RawPr, t: number): Fact<string> {
  const events = raw.titleEvents;
  if (events === undefined) return unknownFact('The history of the title was not read, so the title at the end is not known.');
  if (events.filteredCount > events.nodes.length) return unknownFact(`The title was renamed ${events.filteredCount} times and only ${events.nodes.length} renames were read.`);
  const after = events.nodes.filter((e) => ms(e.createdAt) >= t).sort((a, b) => ms(a.createdAt) - ms(b.createdAt))[0];
  return known(after ? after.previousTitle : raw.title);
}

/** Pure: the facts as of just before the PR was merged or closed. Anything that cannot be proved is unknown, with a reason. */
export function buildFacts(raw: RawPr, ctx: Context, extras: Extras = {}) {
  const endedAt = raw.mergedAt ?? raw.closedAt;
  if (endedAt === null) throw new Error(`Pull request #${raw.number} has not ended.`);
  const t = ms(endedAt);
  const { contract } = ctx;
  const repoFull = `${ctx.owner}/${ctx.repo}`;

  const editedAfter = raw.lastEditedAt !== null && ms(raw.lastEditedAt) > t;
  const EDITED = 'The description was edited after the pull request ended, so what it said then cannot be known.';

  let linkedIssues: Fact<readonly LinkedIssue[]>;
  const refs = raw.closingIssuesReferences;
  if (editedAfter) linkedIssues = unknownFact(`${EDITED} The issues it linked may have changed.`);
  else if (refs.totalCount > refs.nodes.length) linkedIssues = unknownFact(`The pull request links ${refs.totalCount} issues; only ${refs.nodes.length} were read.`);
  else {
    const issues = refs.nodes.map((i) => issueAt(i, t, repoFull));
    const bad = issues.flatMap((f) => (f.known ? [] : [f.why]));
    linkedIssues = bad.length > 0 ? unknownFact(bad.join(' ')) : known(issues.flatMap((f) => (f.known ? [f.value] : [])));
  }

  let changedFiles: Fact<readonly string[]>;
  if (!needsFiles(contract)) changedFiles = unknownFact('Not read: no rule in the contract uses the list of changed files.');
  else if (raw.changedFiles > MAX_FILES) changedFiles = unknownFact(`GitHub lists at most ${MAX_FILES} changed files, and this pull request changed ${raw.changedFiles}.`);
  else {
    const files = allFiles(raw, extras);
    changedFiles = files === null ? unknownFact('The full list of changed files could not be read.') : known(files.map((f) => f.path));
  }

  let ci: Fact<{ checkRuns: readonly CheckRun[]; workflowRuns: readonly WorkflowRun[]; statuses?: readonly CommitStatus[] }>;
  // A rule with no applicable check passes without CI, so its fact is a known empty set.
  if (contract.rules.required_checks === null) ci = unknownFact('Not read: the contract has no required checks.');
  else {
    const wants = ciWants(contract, allFiles(raw, extras));
    if (!wants.runs && !wants.statuses) ci = known({ checkRuns: [], workflowRuns: [] });
    else if (!extras.ci) ci = unknownFact('The CI results could not be read.');
    else ci = 'unknown' in extras.ci ? unknownFact(extras.ci.unknown) : ciAt(extras.ci, t, raw.headRefOid, wants);
  }

  const mergedNeeded = contract.exempt.merged_prs !== null;
  const facts: PullRequestFacts = {
    number: raw.number,
    state: 'open',
    draft: raw.isDraft,
    author: { login: raw.author?.login ?? '', isBot: raw.author?.__typename === 'Bot' },
    // Owners, members and collaborators were left out before this point, so what remains has no write access.
    authorHasWriteAccess: known(false),
    labels: [],
    authorMergedPrs: !mergedNeeded ? known(0) : extras.mergedBefore === undefined ? unknownFact("The author's earlier merged pull requests could not be counted.") : known(extras.mergedBefore),
    vouchedLogins: contract.exempt.vouched_file === null ? known([]) : unknownFact('The vouched file is not rebuilt for past dates.'),
    headSha: raw.headRefOid,
    baseBranch: raw.baseRefName,
    defaultBranch: ctx.defaultBranch,
    title: titleAt(raw, t),
    body: editedAfter ? unknownFact(EDITED) : known(raw.body ?? ''),
    size: known({ files: raw.changedFiles, additions: raw.additions, deletions: raw.deletions, changes: [...raw.files.nodes, ...(extras.moreFiles ?? [])].map((f) => ({ path: f.path, additions: f.additions, deletions: f.deletions })) }),
    changedFiles,
    linkedIssues,
    ci,
    otherPrs: unknownFact('Competing pull requests are not rebuilt in a backtest: that needs every PR that was open at the time.'),
  };
  return { facts, ended: raw.mergedAt !== null ? ('merged' as const) : ('closed' as const), endedAt, baseIsDefault: raw.baseRefName === ctx.defaultBranch };
}

// ---------- reading from GitHub ----------

const NAME = /^[A-Za-z0-9._-]+$/;
const SHA = /^[0-9a-f]{40}$/;
const LOGIN = /^[A-Za-z0-9-]+$/;
const checkNames = (owner: string, repo: string) => {
  if (!NAME.test(owner) || !NAME.test(repo)) throw new Error('The owner or repository name has characters GitHub does not allow.');
};

// For a pull request, timelineItems.totalCount counts every event; filteredCount counts only the renames asked for.
const PR_FIELDS = `
  number title body mergedAt closedAt isDraft lastEditedAt baseRefName headRefOid additions deletions changedFiles authorAssociation
  author { login __typename }
  files(first: 100) { nodes { path additions deletions } pageInfo { hasNextPage endCursor } }
  titleEvents: timelineItems(first: 50, itemTypes: [RENAMED_TITLE_EVENT]) { filteredCount nodes { ... on RenamedTitleEvent { createdAt previousTitle } } }
  closingIssuesReferences(first: 10) { totalCount nodes { number createdAt repository { nameWithOwner }
    timelineItems(first: 100, itemTypes: [LABELED_EVENT, UNLABELED_EVENT, CLOSED_EVENT, REOPENED_EVENT]) { totalCount nodes {
      __typename
      ... on LabeledEvent { createdAt label { name } }
      ... on UnlabeledEvent { createdAt label { name } }
      ... on ClosedEvent { createdAt }
      ... on ReopenedEvent { createdAt } } } } }`;

export const SEARCH_QUERY = `query($q: String!, $first: Int!, $after: String) {
  search(query: $q, type: ISSUE, first: $first, after: $after) { issueCount pageInfo { hasNextPage endCursor } nodes { ... on PullRequest { ${PR_FIELDS} } } } }`;

export const ONE_PR_QUERY = `query($owner: String!, $repo: String!, $number: Int!) {
  repository(owner: $owner, name: $repo) { pullRequest(number: $number) { ${PR_FIELDS} } } }`;

/** Refuses a private repository. */
export async function checkPublic(client: Reader, owner: string, repo: string): Promise<{ defaultBranch: string }> {
  checkNames(owner, repo);
  const info = (await client.get(`/repos/${owner}/${repo}`)) as { private?: boolean; default_branch?: string };
  if (info.private !== false || typeof info.default_branch !== 'string') throw new Error('The backtest only reads repositories that are clearly public.');
  return { defaultBranch: info.default_branch };
}

export type ListOptions = { owner: string; repo: string; kind: 'merged' | 'closed'; since: string; limit: number };

/** The most recently updated PRs merged (or closed without merging) since a date. */
export async function listPastPrs(client: Reader, { owner, repo, kind, since, limit }: ListOptions): Promise<{ total: number; prs: RawPr[] }> {
  checkNames(owner, repo);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(since)) throw new Error('The date must look like 2026-06-09.');
  const when = kind === 'merged' ? `is:merged merged:>=${since}` : `is:closed is:unmerged closed:>=${since}`;
  const q = `repo:${owner}/${repo} is:pr ${when} sort:updated-desc`;
  const prs: RawPr[] = [];
  let total = 0;
  let after: string | null = null;
  while (prs.length < limit) {
    const { data } = await client.graphql(SEARCH_QUERY, { q, first: Math.min(25, limit - prs.length), after });
    const search = data['search'] as { issueCount: number; pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: Partial<RawPr>[] };
    total = search.issueCount;
    prs.push(...search.nodes.filter((n): n is RawPr => typeof n.number === 'number'));
    if (!search.pageInfo.hasNextPage) break;
    after = search.pageInfo.endCursor;
  }
  return { total, prs: prs.slice(0, limit) };
}

const MAX_STATUS_PAGES = 5;

async function readCi(client: Reader, ctx: Context, sha: string, wants: { runs: boolean; statuses: boolean }): Promise<RawCi | { unknown: string }> {
  if (!SHA.test(sha)) return { unknown: 'The final commit id looks wrong, so its CI results were not read.' };
  const base = `/repos/${ctx.owner}/${ctx.repo}`;
  const checkRuns: RawCheckRun[] = [];
  let workflowRuns: RawWorkflowRun[] = [];
  if (wants.runs) {
    for (let page = 1; ; page++) {
      const body = (await client.get(`${base}/commits/${sha}/check-runs?filter=all&per_page=100&page=${page}`)) as { total_count: number; check_runs: RawCheckRun[] };
      if (body.total_count > 500) return { unknown: `The final commit has ${body.total_count} check runs; only up to 500 are read.` };
      checkRuns.push(...body.check_runs);
      if (checkRuns.length >= body.total_count || body.check_runs.length === 0) break;
    }
    const runs = (await client.get(`${base}/actions/runs?head_sha=${sha}&per_page=100`)) as { total_count: number; workflow_runs: RawWorkflowRun[] };
    if (runs.total_count > runs.workflow_runs.length) return { unknown: `The final commit has ${runs.total_count} workflow runs; only ${runs.workflow_runs.length} were read.` };
    workflowRuns = runs.workflow_runs;
  }
  if (!wants.statuses) return { checkRuns, workflowRuns };
  // Statuses are read from the base repository only: a status set on a fork's copy of the commit is not read.
  const statuses: RawStatus[] = [];
  for (let page = 1; ; page++) {
    const rows = (await client.get(`${base}/commits/${sha}/statuses?per_page=100&page=${page}`)) as RawStatus[];
    statuses.push(...rows);
    if (rows.length < 100) break;
    if (page === MAX_STATUS_PAGES) return { unknown: `The final commit has at least ${MAX_STATUS_PAGES * 100} commit statuses, which are not read in full.` };
  }
  return { checkRuns, workflowRuns, statuses };
}

async function readMoreFiles(client: Reader, ctx: Context, raw: RawPr): Promise<RawFile[]> {
  const more: RawFile[] = [];
  let { hasNextPage, endCursor } = raw.files.pageInfo;
  while (hasNextPage && endCursor && more.length + raw.files.nodes.length < MAX_FILES) {
    const { data } = await client.graphql(
      `query($owner: String!, $repo: String!, $number: Int!, $after: String) { repository(owner: $owner, name: $repo) { pullRequest(number: $number) { files(first: 100, after: $after) { nodes { path additions deletions } pageInfo { hasNextPage endCursor } } } } }`,
      { owner: ctx.owner, repo: ctx.repo, number: raw.number, after: endCursor },
    );
    const files = (data['repository'] as { pullRequest: { files: RawPr['files'] } }).pullRequest.files;
    more.push(...files.nodes);
    ({ hasNextPage, endCursor } = files.pageInfo);
  }
  return more;
}

/** Fetches only what the contract's rules need, then builds the facts. An excluded author costs no requests. */
export async function rebuildPr(client: Reader, raw: RawPr, ctx: Context): Promise<Rebuilt> {
  const reason = excludeReason(raw);
  if (reason) return { kind: 'excluded', number: raw.number, reason };

  const extras: Extras = {};
  if (needsFiles(ctx.contract) && raw.files.pageInfo.hasNextPage && raw.changedFiles <= MAX_FILES) extras.moreFiles = await readMoreFiles(client, ctx, raw);
  const wants = ciWants(ctx.contract, allFiles(raw, extras));
  if (wants.runs || wants.statuses) extras.ci = await readCi(client, ctx, raw.headRefOid, wants);
  if (ctx.contract.exempt.merged_prs !== null && raw.author && LOGIN.test(raw.author.login)) {
    const q = `repo:${ctx.owner}/${ctx.repo} is:pr is:merged author:${raw.author.login} merged:<${raw.mergedAt ?? raw.closedAt}`;
    const { data } = await client.graphql('query($q: String!) { search(query: $q, type: ISSUE, first: 1) { issueCount } }', { q });
    extras.mergedBefore = (data['search'] as { issueCount: number }).issueCount;
  }

  const built = buildFacts(raw, ctx, extras);
  return { kind: 'rebuilt', number: raw.number, title: raw.title, ended: built.ended, endedAt: built.endedAt, baseIsDefault: built.baseIsDefault, facts: built.facts };
}
