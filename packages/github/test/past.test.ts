import { parseContract, type Contract } from '@stackkora/engine';
import { describe, expect, it } from 'vitest';
import {
  buildFacts,
  checkPublic,
  excludeReason,
  listPastPrs,
  ONE_PR_QUERY,
  rebuildPr,
  tallyExclusions,
  type RawIssue,
  type RawPr,
  type Rebuilt,
} from '../src/past.ts';

const END = '2026-06-01T12:00:00Z';
const BEFORE = '2026-05-01T12:00:00Z';
const AFTER = '2026-07-01T12:00:00Z';
const SHA = 'a'.repeat(40);

const contractOf = (rules: Record<string, unknown> = {}, exempt: Record<string, unknown> = {}): Contract => {
  const parsed = parseContract({ version: 1, rules, exempt });
  if (!parsed.ok) throw new Error(parsed.errors.join('; '));
  return parsed.contract;
};
const ctx = (contract = contractOf()) => ({ owner: 'fastify', repo: 'fastify', defaultBranch: 'main', contract });

const issue = (overrides: Partial<RawIssue> = {}): RawIssue => ({
  number: 1,
  createdAt: '2026-01-01T00:00:00Z',
  repository: { nameWithOwner: 'fastify/fastify' },
  timelineItems: { totalCount: 0, nodes: [] },
  ...overrides,
});
const events = (...nodes: RawIssue['timelineItems']['nodes']): RawIssue['timelineItems'] => ({ totalCount: nodes.length, nodes });
const label = (name: string, at: string) => ({ __typename: 'LabeledEvent' as const, createdAt: at, label: { name } });
const unlabel = (name: string, at: string) => ({ __typename: 'UnlabeledEvent' as const, createdAt: at, label: { name } });
const closed = (at: string) => ({ __typename: 'ClosedEvent' as const, createdAt: at });
const reopened = (at: string) => ({ __typename: 'ReopenedEvent' as const, createdAt: at });

const pr = (overrides: Partial<RawPr> = {}): RawPr => ({
  number: 10,
  title: 'A title',
  body: 'AI use: none',
  mergedAt: END,
  closedAt: END,
  isDraft: false,
  lastEditedAt: null,
  baseRefName: 'main',
  headRefOid: SHA,
  additions: 30,
  deletions: 5,
  changedFiles: 2,
  authorAssociation: 'NONE',
  author: { login: 'user-1', __typename: 'User' },
  files: { nodes: [{ path: 'src/a.ts', additions: 1, deletions: 0 }, { path: 'src/a.test.ts', additions: 1, deletions: 0 }], pageInfo: { hasNextPage: false, endCursor: null } },
  closingIssuesReferences: { totalCount: 0, nodes: [] },
  titleEvents: { filteredCount: 0, nodes: [] },
  ...overrides,
});

const linked = (raw: RawPr, extras = {}) => {
  const facts = buildFacts(raw, ctx(), extras).facts.linkedIssues;
  return facts;
};

describe('who is excluded, and why', () => {
  it.each([
    ['OWNER', 'owner'],
    ['MEMBER', 'member'],
    ['COLLABORATOR', 'collaborator'],
  ] as const)('%s is excluded as %s', (association, reason) => {
    expect(excludeReason(pr({ authorAssociation: association }))).toBe(reason);
  });

  it('excludes a Bot account, and a missing (deleted) author', () => {
    expect(excludeReason(pr({ author: { login: 'dependabot', __typename: 'Bot' } }))).toBe('bot');
    expect(excludeReason(pr({ author: null }))).toBe('deleted author');
  });

  it('picks one reason, in a fixed order: deleted author, then bot, then role', () => {
    expect(excludeReason(pr({ author: null, authorAssociation: 'OWNER' }))).toBe('deleted author');
    expect(excludeReason(pr({ author: { login: 'x', __typename: 'Bot' }, authorAssociation: 'MEMBER' }))).toBe('bot');
  });

  it.each(['NONE', 'CONTRIBUTOR', 'FIRST_TIME_CONTRIBUTOR', 'FIRST_TIMER', 'MANNEQUIN'])('%s is judged like an outsider', (association) => {
    expect(excludeReason(pr({ authorAssociation: association }))).toBeNull();
  });

  it('counts every exclusion by reason', () => {
    const excluded = (reason: 'bot' | 'owner' | 'member' | 'collaborator' | 'deleted author'): Rebuilt => ({ kind: 'excluded', number: 1, reason });
    const kept = { kind: 'rebuilt' } as Rebuilt;
    expect(tallyExclusions([excluded('bot'), excluded('bot'), excluded('member'), kept, excluded('deleted author')])).toEqual({
      included: 1,
      excluded: { bot: 2, owner: 0, member: 1, collaborator: 0, 'deleted author': 1 },
    });
  });
});

describe('the moment judged', () => {
  it('is just before the end: state open, merged or closed', () => {
    expect(buildFacts(pr(), ctx()).facts.state).toBe('open');
    const closedPr = buildFacts(pr({ mergedAt: null, closedAt: END }), ctx());
    expect(closedPr.ended).toBe('closed');
    expect(closedPr.endedAt).toBe(END);
    expect(buildFacts(pr(), ctx()).ended).toBe('merged');
  });

  it('refuses a PR that has not ended', () => {
    expect(() => buildFacts(pr({ mergedAt: null, closedAt: null }), ctx())).toThrow(/ended/);
  });

  it('passes the plain fields through, and records the base branch', () => {
    const { facts, baseIsDefault } = buildFacts(pr({ isDraft: true, number: 42, baseRefName: 'main' }), ctx());
    expect(facts).toMatchObject({ number: 42, draft: true, headSha: SHA, baseBranch: 'main', defaultBranch: 'main', author: { login: 'user-1', isBot: false } });
    expect(baseIsDefault).toBe(true);
    expect(buildFacts(pr({ baseRefName: 'master' }), ctx()).baseIsDefault).toBe(false);
  });

  it('sizes by files, additions and deletions, and has no labels or write access', () => {
    const { facts } = buildFacts(pr(), ctx());
    expect(facts.size).toEqual({ known: true, value: { files: 2, additions: 30, deletions: 5, changes: [{ path: 'src/a.ts', additions: 1, deletions: 0 }, { path: 'src/a.test.ts', additions: 1, deletions: 0 }] } });
    expect(facts.labels).toEqual([]);
    expect(facts.authorHasWriteAccess).toEqual({ known: true, value: false });
  });

  it('never claims to know the competing PRs', () => {
    const { facts } = buildFacts(pr(), ctx());
    expect(facts.otherPrs.known).toBe(false);
  });
});

describe('the description', () => {
  it('is the current text when it was never edited, or edited before the end', () => {
    expect(buildFacts(pr({ body: 'hello' }), ctx()).facts.body).toEqual({ known: true, value: 'hello' });
    expect(buildFacts(pr({ body: 'hello', lastEditedAt: BEFORE }), ctx()).facts.body).toEqual({ known: true, value: 'hello' });
    expect(buildFacts(pr({ body: 'hello', lastEditedAt: END }), ctx()).facts.body.known).toBe(true);
  });

  it('is unknown only when edited after the end', () => {
    const body = buildFacts(pr({ lastEditedAt: AFTER }), ctx()).facts.body;
    expect(body.known).toBe(false);
    expect(body.known === false && body.why).toMatch(/edited after/);
  });

  it('turns a missing body into empty text', () => {
    expect(buildFacts(pr({ body: null as unknown as string }), ctx()).facts.body).toEqual({ known: true, value: '' });
  });
});

describe('linked issues as they were', () => {
  const one = (i: RawIssue) => pr({ closingIssuesReferences: { totalCount: 1, nodes: [i] } });
  const value = (raw: RawPr) => {
    const fact = linked(raw);
    if (!fact.known) throw new Error(fact.why);
    return fact.value;
  };

  it('replays labels and state strictly before the end', () => {
    expect(value(one(issue({ timelineItems: events(label('accepted', BEFORE)) })))).toEqual([
      { number: 1, state: 'open', labels: ['accepted'], sameRepository: true },
    ]);
  });

  it('ignores the close caused by the merge itself (same moment)', () => {
    expect(value(one(issue({ timelineItems: events(label('accepted', BEFORE), closed(END)) })))[0]?.state).toBe('open');
  });

  it('sees an issue closed earlier by someone else', () => {
    expect(value(one(issue({ timelineItems: events(closed(BEFORE)) })))[0]?.state).toBe('closed');
  });

  it('follows close, reopen, close (the fastify #1107 case)', () => {
    const history = events(label('stale', '2018-01-01T00:00:00Z'), closed('2018-02-01T00:00:00Z'), reopened('2026-01-01T00:00:00Z'), unlabel('stale', '2026-01-01T00:00:01Z'), label('plugin suggestion', '2026-01-01T00:01:00Z'), closed(END));
    expect(value(one(issue({ timelineItems: history })))).toEqual([{ number: 1, state: 'open', labels: ['plugin suggestion'], sameRepository: true }]);
  });

  it('ignores a label added, or removed, after the end', () => {
    expect(value(one(issue({ timelineItems: events(label('bug', BEFORE), label('semver-minor', AFTER)) })))[0]?.labels).toEqual(['bug']);
    expect(value(one(issue({ timelineItems: events(label('bug', BEFORE), unlabel('bug', AFTER)) })))[0]?.labels).toEqual(['bug']);
  });

  it('removes a label that was removed before the end', () => {
    expect(value(one(issue({ timelineItems: events(label('bug', '2026-01-02T00:00:00Z'), unlabel('bug', BEFORE)) })))[0]?.labels).toEqual([]);
  });

  it('applies events in time order even if they arrive out of order', () => {
    expect(value(one(issue({ timelineItems: events(unlabel('bug', BEFORE), label('bug', '2026-01-02T00:00:00Z')) })))[0]?.labels).toEqual([]);
  });

  it('is unknown when the issue did not exist yet, or its history is cut off', () => {
    expect(linked(one(issue({ createdAt: AFTER }))).known).toBe(false);
    expect(linked(one(issue({ timelineItems: { totalCount: 150, nodes: [] } }))).known).toBe(false);
  });

  it('is unknown when there are more links than were read', () => {
    expect(linked(pr({ closingIssuesReferences: { totalCount: 11, nodes: [issue()] } })).known).toBe(false);
  });

  it('is unknown when the description was edited after the end (the links may have changed)', () => {
    const fact = linked(pr({ lastEditedAt: AFTER, closingIssuesReferences: { totalCount: 1, nodes: [issue()] } }));
    expect(fact.known === false && fact.why).toMatch(/edited after/);
  });

  it('marks another repository, ignoring capitals', () => {
    expect(value(one(issue({ repository: { nameWithOwner: 'other/repo' } })))[0]?.sameRepository).toBe(false);
    expect(value(one(issue({ repository: { nameWithOwner: 'Fastify/FASTIFY' } })))[0]?.sameRepository).toBe(true);
  });

  it('is a known empty list when nothing is linked', () => {
    expect(value(pr())).toEqual([]);
  });
});

describe('changed files', () => {
  it('uses the extra pages when the first page was full', () => {
    const raw = pr({ changedFiles: 3, files: { nodes: [{ path: 'a', additions: 1, deletions: 0 }, { path: 'b', additions: 1, deletions: 0 }], pageInfo: { hasNextPage: true, endCursor: 'c' } } });
    expect(buildFacts(raw, ctx(), { moreFiles: [{ path: 'c', additions: 1, deletions: 0 }] }).facts.changedFiles).toEqual({ known: true, value: ['a', 'b', 'c'] });
  });

  it('is unknown beyond GitHub\'s limit of 3000 files', () => {
    const fact = buildFacts(pr({ changedFiles: 3001 }), ctx()).facts.changedFiles;
    expect(fact.known === false && fact.why).toMatch(/at most 3000/);
  });

  it('is unknown when pages are missing', () => {
    const raw = pr({ changedFiles: 3, files: { nodes: [{ path: 'a', additions: 1, deletions: 0 }], pageInfo: { hasNextPage: true, endCursor: 'c' } } });
    expect(buildFacts(raw, ctx()).facts.changedFiles.known).toBe(false);
  });
});

describe('per-file sizes, and which paths need reading', () => {
  it('keeps the size of every file, for the size rule\'s ignore list', () => {
    const raw = pr({ changedFiles: 2, files: { nodes: [{ path: 'a.ts', additions: 5, deletions: 1 }, { path: 'yarn.lock', additions: 900, deletions: 0 }], pageInfo: { hasNextPage: false, endCursor: null } } });
    const size = buildFacts(raw, ctx()).facts.size;
    expect(size.known && size.value.changes).toEqual([{ path: 'a.ts', additions: 5, deletions: 1 }, { path: 'yarn.lock', additions: 900, deletions: 0 }]);
  });

  const allOff = { accepted_issue: 'off', ai_disclosure: 'off', size: 'off', protected_paths: 'off', tests_changed: 'off', required_checks: 'off', competing_pr: 'off' };
  it('the query asks for the renames of the title, counted with filteredCount (totalCount counts every event of a PR), and has no // comment (GraphQL comments start with #)', () => {
    expect(ONE_PR_QUERY).toContain('titleEvents: timelineItems(first: 50, itemTypes: [RENAMED_TITLE_EVENT]) { filteredCount');
    expect(ONE_PR_QUERY).not.toContain('//');
  });

  it('title: is the title when nobody renamed the PR', () => {
    expect(buildFacts(pr({ title: 'feat: x' }), ctx()).facts.title).toEqual({ known: true, value: 'feat: x' });
  });

  it('title: is the title before the first rename after the end (maintainers fix titles later)', () => {
    const raw = pr({
      title: 'feat: final',
      titleEvents: { filteredCount: 3, nodes: [
        { createdAt: '2026-01-01T00:00:00Z', previousTitle: 'a' },
        { createdAt: '2026-03-01T00:00:00Z', previousTitle: 'b' },
        { createdAt: '2026-04-01T00:00:00Z', previousTitle: 'fix: at the end' },
      ] },
    });
    expect(buildFacts({ ...raw, mergedAt: '2026-03-15T00:00:00Z', closedAt: '2026-03-15T00:00:00Z' }, ctx()).facts.title).toEqual({ known: true, value: 'fix: at the end' });
  });

  it('title: a rename exactly at the end counts as after it, and the order of the events does not matter', () => {
    const raw = pr({ titleEvents: { filteredCount: 2, nodes: [
      { createdAt: '2026-07-01T00:00:00Z', previousTitle: 'second' },
      { createdAt: END, previousTitle: 'first' },
    ] } });
    expect(buildFacts(raw, ctx()).facts.title).toEqual({ known: true, value: 'first' });
  });

  it('title: unknown when only some rename events were read', () => {
    const fact = buildFacts(pr({ titleEvents: { filteredCount: 60, nodes: [{ createdAt: '2026-01-01T00:00:00Z', previousTitle: 'a' }] } }), ctx()).facts.title;
    expect(fact.known === false && fact.why).toMatch(/rename/i);
  });

  it('title: unknown when the rename history was not read at all', () => {
    const raw = pr();
    delete raw.titleEvents;
    const withPrefixes = contractOf({ accepted_issue: { required_when: { title_prefixes: ['feat'] } } });
    expect(buildFacts(raw, ctx(withPrefixes)).facts.title.known).toBe(false);
  });

  it('reads the file list when only protected_paths needs it', () => {
    expect(buildFacts(pr(), ctx(contractOf({ ...allOff, protected_paths: ['.github/**'] }))).facts.changedFiles.known).toBe(true);
    expect(buildFacts(pr(), ctx(contractOf(allOff))).facts.changedFiles.known).toBe(false);
  });

  it('reads the file list when only accepted_issue.required_when.paths needs it', () => {
    const ai = (rw: unknown) => contractOf({ ...allOff, accepted_issue: { required_when: rw } });
    expect(buildFacts(pr(), ctx(ai({ paths: ['lib/**'] }))).facts.changedFiles.known).toBe(true);
    expect(buildFacts(pr(), ctx(ai({ min_changed_lines: 30 }))).facts.changedFiles.known).toBe(false);
  });

  it('reads the file list when only required_checks.when_paths needs it', () => {
    const rc = (when: unknown) => contractOf({ ...allOff, required_checks: [{ name: 't', app_id: 15368, ...(when ? { when_paths: when } : {}) }] });
    expect(buildFacts(pr(), ctx(rc(['lib/**']))).facts.changedFiles.known).toBe(true);
    expect(buildFacts(pr(), ctx(rc(null))).facts.changedFiles.known).toBe(false);
  });

  it('reads the file list when only size.ignore needs it', () => {
    const only = contractOf({ protected_paths: 'off' });
    expect(buildFacts(pr(), ctx(only)).facts.changedFiles.known).toBe(true);
    expect(buildFacts(pr(), ctx(contractOf({ protected_paths: 'off', size: { ignore: [] } }))).facts.changedFiles.known).toBe(false);
  });

  const filtered = contractOf({ required_checks: [{ name: 'test-unit', app_id: 15368, when_paths: ['lib/**'] }], protected_paths: 'off' });
  const docsOnly = pr({ changedFiles: 1, files: { nodes: [{ path: 'docs/a.md', additions: 1, deletions: 0 }], pageInfo: { hasNextPage: false, endCursor: null } } });
  const code = pr({ changedFiles: 1, files: { nodes: [{ path: 'lib/a.js', additions: 1, deletions: 0 }], pageInfo: { hasNextPage: false, endCursor: null } } });

  it('does not read CI for a PR that touches none of a check\'s when_paths (CI is known to be empty)', async () => {
    const { client, calls } = fake(() => ({}));
    const result = await rebuildPr(client, docsOnly, ctx(filtered));
    expect(calls).toHaveLength(0);
    expect(result.kind === 'rebuilt' && result.facts.ci).toEqual({ known: true, value: { checkRuns: [], workflowRuns: [] } });
  });

  it('reads CI for a PR that does touch them', async () => {
    const { client, calls } = fake((call) => (call.arg.includes('/check-runs') ? { total_count: 0, check_runs: [] } : { total_count: 0, workflow_runs: [] }));
    await rebuildPr(client, code, ctx(filtered));
    expect(calls).toHaveLength(2);
  });

  it('reads the later file pages first, so it can tell which checks apply', async () => {
    const raw = pr({ changedFiles: 2, files: { nodes: [{ path: 'docs/a.md', additions: 1, deletions: 0 }], pageInfo: { hasNextPage: true, endCursor: 'c1' } } });
    const { client, calls } = fake((call) => (call.kind === 'graphql' ? { repository: { pullRequest: { files: { nodes: [{ path: 'lib/b.js', additions: 1, deletions: 0 }], pageInfo: { hasNextPage: false, endCursor: null } } } } } : call.arg.includes('/check-runs') ? { total_count: 0, check_runs: [] } : { total_count: 0, workflow_runs: [] }));
    await rebuildPr(client, raw, ctx(filtered));
    expect(calls.map((c) => c.kind)).toEqual(['graphql', 'get', 'get']);
  });
});

describe('exemption facts', () => {
  it('knows the merged count only when the contract uses it', () => {
    expect(buildFacts(pr(), ctx()).facts.authorMergedPrs).toEqual({ known: true, value: 0 });
    const withExempt = ctx(contractOf({}, { merged_prs: 2 }));
    expect(buildFacts(pr(), withExempt, { mergedBefore: 3 }).facts.authorMergedPrs).toEqual({ known: true, value: 3 });
    expect(buildFacts(pr(), withExempt).facts.authorMergedPrs.known).toBe(false);
  });

  it('does not rebuild the vouched file for a past date', () => {
    expect(buildFacts(pr(), ctx()).facts.vouchedLogins).toEqual({ known: true, value: [] });
    expect(buildFacts(pr(), ctx(contractOf({}, { vouched_file: 'VOUCHED' }))).facts.vouchedLogins.known).toBe(false);
  });
});

describe('commit statuses as they were', () => {
  const st = (overrides = {}) => ({ id: 1, context: 'ci/x', state: 'success', created_at: BEFORE, creator: { login: 'maint', type: 'User' }, ...overrides });
  const need = contractOf({ required_checks: [{ name: 'ci/x', status: true }] });
  const ciOf = (statuses: unknown[], contract = need, checkRuns: unknown[] = [], workflowRuns: unknown[] = []) =>
    buildFacts(pr(), ctx(contract), { ci: { checkRuns, workflowRuns, statuses } as never }).facts.ci;

  it('keeps the context, state, id and creator, and says whether the creator is a Bot', () => {
    const fact = ciOf([st(), st({ id: 2, creator: { login: 'argos-ci[bot]', type: 'Bot' } }), st({ id: 3, creator: null })]);
    expect(fact).toEqual({
      known: true,
      value: {
        checkRuns: [],
        workflowRuns: [],
        statuses: [
          { id: 1, context: 'ci/x', state: 'success', headSha: SHA, creator: { login: 'maint', isBot: false } },
          { id: 2, context: 'ci/x', state: 'success', headSha: SHA, creator: { login: 'argos-ci[bot]', isBot: true } },
          { id: 3, context: 'ci/x', state: 'success', headSha: SHA, creator: null },
        ],
      },
    });
  });

  it('drops a status created after the end (one at the very second of the end is kept, like a check run)', () => {
    const fact = ciOf([st({ id: 1, state: 'pending' }), st({ id: 2, created_at: AFTER }), st({ id: 3, created_at: END })]);
    expect(fact.known && fact.value.statuses?.map((s) => s.id)).toEqual([1, 3]);
  });

  it('is unknown when GitHub returned no status at all: they may have expired (about 90 days)', () => {
    const fact = ciOf([]);
    expect(fact.known === false && fact.why).toMatch(/no commit statuses/i);
    expect(fact.known === false && fact.why).toMatch(/90 days/);
  });

  it('is known, with nothing yet, when statuses exist but all came after the end', () => {
    expect(ciOf([st({ created_at: AFTER })])).toEqual({ known: true, value: { checkRuns: [], workflowRuns: [], statuses: [] } });
  });

  it('is unknown for a state this tool does not recognise', () => {
    const fact = ciOf([st({ state: 'exploded' })]);
    expect(fact.known === false && fact.why).toMatch(/does not recognise/i);
  });

  it('does not need check runs when only statuses are required', () => {
    expect(ciOf([st()]).known).toBe(true);
  });

  it('still needs check runs when a check run is required too (no results at all is unknown)', () => {
    const both = contractOf({ required_checks: [{ name: 'ci/x', status: true }, { name: 'test', app_id: 15368 }] });
    const fact = ciOf([st()], both);
    expect(fact.known === false && fact.why).toMatch(/no CI results/i);
  });

  it('is unknown when the statuses could not be read at all', () => {
    const fact = buildFacts(pr(), ctx(need), { ci: { checkRuns: [], workflowRuns: [] } as never }).facts.ci;
    expect(fact.known === false && fact.why).toMatch(/statuses/i);
  });

  it('carries what could not be read', () => {
    const fact = buildFacts(pr(), ctx(need), { ci: { unknown: 'Too many statuses.' } }).facts.ci;
    expect(fact).toEqual({ known: false, why: 'Too many statuses.' });
  });

  it('is not read for a status check that no changed path makes necessary', () => {
    const filtered = contractOf({ required_checks: [{ name: 'ci/x', status: true, when_paths: ['lib/**'] }], protected_paths: 'off' });
    const docs = pr({ changedFiles: 1, files: { nodes: [{ path: 'docs/a.md', additions: 1, deletions: 0 }], pageInfo: { hasNextPage: false, endCursor: null } } });
    expect(buildFacts(docs, ctx(filtered)).facts.ci).toEqual({ known: true, value: { checkRuns: [], workflowRuns: [] } });
  });
});

describe('CI as it was', () => {
  const run = (overrides = {}) => ({ id: 1, name: 'test', head_sha: SHA, status: 'completed', conclusion: 'success', started_at: BEFORE, completed_at: BEFORE, app: { id: 15368 }, ...overrides });
  const wf = (overrides = {}) => ({ name: 'ci', head_sha: SHA, status: 'completed', conclusion: 'action_required', created_at: BEFORE, updated_at: BEFORE, ...overrides });
  const ci = (checkRuns: unknown[], workflowRuns: unknown[] = []) => buildFacts(pr(), ctx(), { ci: { checkRuns, workflowRuns } as never }).facts.ci;
  const need = contractOf({ required_checks: [{ name: 'test', app_id: 15368 }] });
  const withCi = (checkRuns: unknown[], workflowRuns: unknown[] = []) => buildFacts(pr(), ctx(need), { ci: { checkRuns, workflowRuns } as never }).facts.ci;

  it('is unknown when there are no results at all (never ran, or expired)', () => {
    const fact = withCi([], []);
    expect(fact.known === false && fact.why).toMatch(/no CI results/i);
    expect(fact.known === false && fact.why).toMatch(/no longer keeps/i);
  });

  it('is a known empty set when the rule is on but lists no checks (the rule then passes without CI)', () => {
    expect(ci([])).toEqual({ known: true, value: { checkRuns: [], workflowRuns: [] } });
  });

  it('is not read when the required_checks rule is off', () => {
    const off = buildFacts(pr(), ctx(contractOf({ required_checks: 'off' })), { ci: { checkRuns: [run()], workflowRuns: [] } as never }).facts.ci;
    expect(off.known === false && off.why).toMatch(/not read/i);
  });

  it('keeps finished results from before the end, with the app id', () => {
    expect(withCi([run({ id: 7 })])).toEqual({ known: true, value: { checkRuns: [{ id: 7, name: 'test', appId: 15368, headSha: SHA, status: 'completed', conclusion: 'success' }], workflowRuns: [] } });
  });

  it('drops results that started after the end', () => {
    const fact = withCi([run({ id: 1 }), run({ id: 2, started_at: AFTER, completed_at: AFTER, conclusion: 'failure' })]);
    expect(fact.known && fact.value.checkRuns.map((r) => r.id)).toEqual([1]);
  });

  it('is unknown when every result came after the end', () => {
    expect(withCi([run({ started_at: AFTER, completed_at: AFTER })]).known).toBe(false);
  });

  it('shows a run that finished after the end as still running', () => {
    const fact = withCi([run({ completed_at: AFTER, conclusion: 'failure' })]);
    expect(fact.known && fact.value.checkRuns[0]).toMatchObject({ status: 'in_progress', conclusion: null });
  });

  it('keeps a held workflow run, and treats a later change as unfinished', () => {
    expect(withCi([], [wf()])).toMatchObject({ known: true, value: { workflowRuns: [{ name: 'ci', status: 'completed', conclusion: 'action_required' }] } });
    const changed = withCi([], [wf({ updated_at: AFTER, conclusion: 'success' })]);
    expect(changed.known && changed.value.workflowRuns[0]).toMatchObject({ status: 'in_progress', conclusion: null });
    expect(withCi([], [wf({ created_at: AFTER, updated_at: AFTER })]).known).toBe(false);
  });

  it('maps the waiting statuses, and a missing app to id 0', () => {
    const fact = withCi([run({ status: 'queued', conclusion: null, started_at: null, completed_at: null, app: null }), run({ id: 2, status: 'waiting', conclusion: null })]);
    expect(fact.known && fact.value.checkRuns.map((r) => [r.status, r.appId])).toEqual([['queued', 0], ['queued', 15368]]);
  });

  it('reads a workflow run that could not start (startup_failure) as a failure', () => {
    const fact = withCi([], [wf({ conclusion: 'startup_failure' })]);
    expect(fact.known && fact.value.workflowRuns[0]?.conclusion).toBe('failure');
  });

  it('is unknown for a result it does not recognise, never a guess', () => {
    const fact = withCi([run({ conclusion: 'mystery_state' })]);
    expect(fact.known).toBe(false);
  });
});

type Call = { kind: 'get' | 'graphql'; arg: string; vars?: Record<string, unknown> };
function fake(answers: (call: Call) => unknown) {
  const calls: Call[] = [];
  const client = {
    get: async (path: string) => {
      calls.push({ kind: 'get', arg: path });
      return answers({ kind: 'get', arg: path });
    },
    graphql: async (query: string, vars: Record<string, unknown> = {}) => {
      calls.push({ kind: 'graphql', arg: query, vars });
      return { data: answers({ kind: 'graphql', arg: query, vars }) as Record<string, unknown> };
    },
  };
  return { client, calls };
}

describe('rebuildPr (what it asks GitHub for)', () => {
  it('asks nothing for an excluded author', async () => {
    const { client, calls } = fake(() => ({}));
    const result = await rebuildPr(client, pr({ authorAssociation: 'MEMBER' }), ctx(contractOf({ required_checks: [{ name: 'test', app_id: 15368 }] })));
    expect(result).toEqual({ kind: 'excluded', number: 10, reason: 'member' });
    expect(calls).toHaveLength(0);
  });

  it('asks nothing when no rule needs more than the PR itself', async () => {
    const { client, calls } = fake(() => ({}));
    const result = await rebuildPr(client, pr(), ctx());
    expect(result.kind).toBe('rebuilt');
    expect(calls).toHaveLength(0);
  });

  it('reads check runs (all attempts) and workflow runs for the final commit when checks are required', async () => {
    const { client, calls } = fake((call) => (call.arg.includes('/check-runs') ? { total_count: 1, check_runs: [{ id: 1, name: 'test', head_sha: SHA, status: 'completed', conclusion: 'success', started_at: BEFORE, completed_at: BEFORE, app: { id: 15368 } }] } : { total_count: 0, workflow_runs: [] }));
    const result = await rebuildPr(client, pr(), ctx(contractOf({ required_checks: [{ name: 'test', app_id: 15368 }] })));
    expect(calls.map((c) => c.arg)).toEqual([`/repos/fastify/fastify/commits/${SHA}/check-runs?filter=all&per_page=100&page=1`, `/repos/fastify/fastify/actions/runs?head_sha=${SHA}&per_page=100`]);
    expect(result.kind === 'rebuilt' && result.facts.ci.known).toBe(true);
  });

  it('reads more pages of check runs, and is unknown past 500', async () => {
    const page = (n: number) => Array.from({ length: 100 }, (_, i) => ({ id: n * 100 + i, name: 'test', head_sha: SHA, status: 'completed', conclusion: 'success', started_at: BEFORE, completed_at: BEFORE, app: { id: 15368 } }));
    const need = contractOf({ required_checks: [{ name: 'test', app_id: 15368 }] });
    const two = fake((call) => (call.arg.includes('/check-runs') ? { total_count: 150, check_runs: call.arg.endsWith('page=1') ? page(1) : page(2).slice(0, 50) } : { total_count: 0, workflow_runs: [] }));
    const result = await rebuildPr(two.client, pr(), ctx(need));
    expect(result.kind === 'rebuilt' && result.facts.ci.known && result.facts.ci.value.checkRuns).toHaveLength(150);
    const huge = fake((call) => (call.arg.includes('/check-runs') ? { total_count: 900, check_runs: page(1) } : { total_count: 0, workflow_runs: [] }));
    const big = await rebuildPr(huge.client, pr(), ctx(need));
    expect(big.kind === 'rebuilt' && big.facts.ci.known).toBe(false);
  });

  const statusRow = (n: number) => ({ id: n, context: 'ci/x', state: 'success', created_at: BEFORE, creator: { login: 'maint', type: 'User' } });
  const statusNeed = contractOf({ required_checks: [{ name: 'ci/x', status: true }] });

  it('reads only the base repository\'s statuses, and no check runs, when only a status is required', async () => {
    const { client, calls } = fake(() => [statusRow(1)]);
    const result = await rebuildPr(client, pr(), ctx(statusNeed));
    expect(calls.map((c) => c.arg)).toEqual([`/repos/fastify/fastify/commits/${SHA}/statuses?per_page=100&page=1`]);
    expect(result.kind === 'rebuilt' && result.facts.ci.known).toBe(true);
  });

  it('reads check runs, workflow runs and statuses when both kinds are required', async () => {
    const both = contractOf({ required_checks: [{ name: 'test', app_id: 15368 }, { name: 'ci/x', status: true }] });
    const { client, calls } = fake((call) => (call.arg.includes('/check-runs') ? { total_count: 0, check_runs: [] } : call.arg.includes('/actions/runs') ? { total_count: 0, workflow_runs: [] } : [statusRow(1)]));
    await rebuildPr(client, pr(), ctx(both));
    expect(calls.map((c) => c.arg)).toEqual([
      `/repos/fastify/fastify/commits/${SHA}/check-runs?filter=all&per_page=100&page=1`,
      `/repos/fastify/fastify/actions/runs?head_sha=${SHA}&per_page=100`,
      `/repos/fastify/fastify/commits/${SHA}/statuses?per_page=100&page=1`,
    ]);
  });

  it('reads more pages of statuses until a short page, and is unknown after five full ones', async () => {
    const full = (page: number) => Array.from({ length: 100 }, (_, i) => statusRow(page * 1000 + i));
    const two = fake((call) => (call.arg.endsWith('page=1') ? full(1) : [statusRow(9)]));
    const result = await rebuildPr(two.client, pr(), ctx(statusNeed));
    expect(two.calls).toHaveLength(2);
    expect(result.kind === 'rebuilt' && result.facts.ci.known && result.facts.ci.value.statuses).toHaveLength(101);
    const endless = fake((call) => full(Number(call.arg.split('page=')[1])));
    const big = await rebuildPr(endless.client, pr(), ctx(statusNeed));
    expect(endless.calls).toHaveLength(5);
    expect(big.kind === 'rebuilt' && big.facts.ci.known).toBe(false);
  });

  it('refuses to put a strange commit id in a URL', async () => {
    const { client, calls } = fake(() => ({}));
    const result = await rebuildPr(client, pr({ headRefOid: '../../x' }), ctx(contractOf({ required_checks: [{ name: 'test', app_id: 15368 }] })));
    expect(calls).toHaveLength(0);
    expect(result.kind === 'rebuilt' && result.facts.ci.known).toBe(false);
  });

  it('counts the author\'s earlier merged PRs with a search before the end, when the contract needs it', async () => {
    const { client, calls } = fake(() => ({ search: { issueCount: 4 } }));
    const result = await rebuildPr(client, pr(), ctx(contractOf({}, { merged_prs: 2 })));
    expect(calls).toHaveLength(1);
    expect(calls[0]?.vars).toEqual({ q: `repo:fastify/fastify is:pr is:merged author:user-1 merged:<${END}` });
    expect(result.kind === 'rebuilt' && result.facts.authorMergedPrs).toEqual({ known: true, value: 4 });
  });

  it('does not search for an author name that is not a plain login', async () => {
    const { client, calls } = fake(() => ({}));
    const result = await rebuildPr(client, pr({ author: { login: 'x merged:>2000', __typename: 'User' } }), ctx(contractOf({}, { merged_prs: 2 })));
    expect(calls).toHaveLength(0);
    expect(result.kind === 'rebuilt' && result.facts.authorMergedPrs.known).toBe(false);
  });

  it('reads the rest of a long file list, by cursor', async () => {
    const raw = pr({ changedFiles: 3, files: { nodes: [{ path: 'a', additions: 1, deletions: 0 }, { path: 'b', additions: 1, deletions: 0 }], pageInfo: { hasNextPage: true, endCursor: 'cur1' } } });
    const { client, calls } = fake(() => ({ repository: { pullRequest: { files: { nodes: [{ path: 'c', additions: 1, deletions: 0 }], pageInfo: { hasNextPage: false, endCursor: null } } } } }));
    const result = await rebuildPr(client, raw, ctx(contractOf({ protected_paths: ['.github/**'] })));
    expect(calls[0]?.vars).toEqual({ owner: 'fastify', repo: 'fastify', number: 10, after: 'cur1' });
    expect(result.kind === 'rebuilt' && result.facts.changedFiles).toEqual({ known: true, value: ['a', 'b', 'c'] });
  });
});

describe('listing past PRs', () => {
  const node = (n: number) => pr({ number: n });
  const page = (nodes: unknown[], hasNextPage: boolean, issueCount = 99) => ({ search: { issueCount, pageInfo: { hasNextPage, endCursor: 'next' }, nodes } });

  it('searches merged PRs since a date, newest first, with the text passed as a variable', async () => {
    const { client, calls } = fake(() => page([node(1)], false));
    const result = await listPastPrs(client, { owner: 'fastify', repo: 'fastify', kind: 'merged', since: '2026-06-09', limit: 5 });
    expect(calls[0]?.vars).toMatchObject({ q: 'repo:fastify/fastify is:pr is:merged merged:>=2026-06-09 sort:updated-desc' });
    expect(calls[0]?.arg).not.toContain('fastify');
    expect(result.prs.map((p) => p.number)).toEqual([1]);
    expect(result.total).toBe(99);
  });

  it('searches closed, unmerged PRs by their closing date', async () => {
    const { client, calls } = fake(() => page([], false));
    await listPastPrs(client, { owner: 'a', repo: 'b', kind: 'closed', since: '2026-06-09', limit: 5 });
    expect(calls[0]?.vars).toMatchObject({ q: 'repo:a/b is:pr is:closed is:unmerged closed:>=2026-06-09 sort:updated-desc' });
  });

  it('follows pages up to the limit and no further', async () => {
    const { client, calls } = fake((call) => (call.vars?.['after'] ? page([node(3), node(4), node(5)], true) : page([node(1), node(2)], true)));
    const result = await listPastPrs(client, { owner: 'a', repo: 'b', kind: 'merged', since: '2026-06-09', limit: 4 });
    expect(result.prs.map((p) => p.number)).toEqual([1, 2, 3, 4]);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.vars).toMatchObject({ after: 'next', first: 2 });
  });

  it('skips results that are not pull requests', async () => {
    const { client } = fake(() => page([{}, node(1)], false));
    expect((await listPastPrs(client, { owner: 'a', repo: 'b', kind: 'merged', since: '2026-06-09', limit: 5 })).prs).toHaveLength(1);
  });

  it('refuses names or dates that could add search qualifiers', async () => {
    const { client, calls } = fake(() => page([], false));
    for (const bad of [{ owner: 'a b', repo: 'c' }, { owner: 'a', repo: 'c is:private' }, { owner: 'a/b', repo: 'c' }, { owner: '', repo: 'c' }]) {
      await expect(listPastPrs(client, { ...bad, kind: 'merged', since: '2026-06-09', limit: 5 })).rejects.toThrow(/owner|repository/i);
    }
    await expect(listPastPrs(client, { owner: 'a', repo: 'b', kind: 'merged', since: '2026-06-09 is:open', limit: 5 })).rejects.toThrow(/date/i);
    expect(calls).toHaveLength(0);
  });
});

describe('checkPublic', () => {
  it('returns the default branch of a public repository', async () => {
    const { client } = fake(() => ({ private: false, default_branch: 'main', full_name: 'fastify/fastify' }));
    expect(await checkPublic(client, 'fastify', 'fastify')).toEqual({ defaultBranch: 'main' });
  });

  it('refuses a private repository, and anything that is not clearly public', async () => {
    await expect(checkPublic(fake(() => ({ private: true, default_branch: 'main' })).client, 'a', 'b')).rejects.toThrow(/public/);
    await expect(checkPublic(fake(() => ({ default_branch: 'main' })).client, 'a', 'b')).rejects.toThrow(/public/);
  });
});
