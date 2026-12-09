import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { evaluate, parseContract, type Contract } from '@stackkora/engine';
import { describe, expect, it } from 'vitest';
import { buildFacts, excludeReason, rebuildPr, type RawCi, type RawPr } from '../src/past.ts';

const dir = join(import.meta.dirname, 'fixtures');
const load = <T>(name: string) => JSON.parse(readFileSync(join(dir, `${name}.json`), 'utf8')) as T;
const files = readdirSync(dir).filter((f) => f.endsWith('.json'));

const contractOf = (rules: Record<string, unknown> = {}): Contract => {
  const parsed = parseContract({ version: 1, rules });
  if (!parsed.ok) throw new Error(parsed.errors.join('; '));
  return parsed.contract;
};
const ctx = (contract = contractOf()) => ({ owner: 'fastify', repo: 'fastify', defaultBranch: 'main', contract });
const issuesOf = (raw: RawPr) => {
  const fact = buildFacts(raw, ctx()).facts.linkedIssues;
  if (!fact.known) throw new Error(fact.why);
  return fact.value;
};

// Every field the code reads, and no others.
const ALLOWED = new Set([
  'number', 'title', 'body', 'mergedAt', 'closedAt', 'isDraft', 'lastEditedAt', 'baseRefName', 'headRefOid', 'additions', 'deletions', 'changedFiles',
  'authorAssociation', 'author', 'login', '__typename', 'files', 'nodes', 'path', 'pageInfo', 'hasNextPage', 'endCursor', 'closingIssuesReferences',
  'totalCount', 'createdAt', 'repository', 'nameWithOwner', 'timelineItems', 'label', 'name',
  'checkRuns', 'workflowRuns', 'id', 'head_sha', 'status', 'conclusion', 'started_at', 'completed_at', 'app', 'created_at', 'updated_at',
]);
const keysOf = (value: unknown): string[] =>
  Array.isArray(value) ? value.flatMap(keysOf) : value && typeof value === 'object' ? Object.entries(value).flatMap(([k, v]) => [k, ...keysOf(v)]) : [];

describe('the recorded fixtures are safe', () => {
  it('has fixtures', () => expect(files.length).toBeGreaterThanOrEqual(12));

  it.each(files)('%s holds no token, cookie or email address', (file) => {
    const text = readFileSync(join(dir, file), 'utf8');
    expect(text).not.toMatch(/gh[pousr]_[A-Za-z0-9]{10,}|github_pat_|Bearer\s|set-cookie|cookie/i);
    expect(text).not.toMatch(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}/);
  });

  it.each(files)('%s keeps only fields the code reads', (file) => {
    const unexpected = keysOf(JSON.parse(readFileSync(join(dir, file), 'utf8'))).filter((k) => !ALLOWED.has(k));
    expect(unexpected).toEqual([]);
  });

  it.each(files)('%s has made-up names for people', (file) => {
    const raw = JSON.parse(readFileSync(join(dir, file), 'utf8')) as { author?: { login: string } | null };
    if (raw.author) expect(raw.author.login).toMatch(/^(user|bot)-\d+$/);
  });
});

describe('issue history on real answers', () => {
  it('#2806: closed, reopened, relabelled, closed by the merge: open, with the new label', () => {
    expect(issuesOf(load('pr-2806'))).toEqual([{ number: 1107, state: 'open', labels: ['plugin suggestion'], sameRepository: true }]);
  });

  it('#2778: a label added two years after the merge is not counted', () => {
    expect(issuesOf(load('pr-2778'))[0]?.labels).toEqual(['enhancement', 'feature request']);
  });

  it.each(['pr-2745', 'pr-2790', 'pr-6990'])('%s: the issue its merge closed was still open just before', (name) => {
    expect(issuesOf(load(name))[0]?.state).toBe('open');
  });

  it('#2790 had the labels it was given', () => {
    expect([...(issuesOf(load('pr-2790'))[0]?.labels ?? [])].sort()).toEqual(['bug', 'good first issue']);
  });

  it('#7256 closed without merging: the same rebuild, as of the close', () => {
    const raw = load<RawPr>('pr-7256');
    const built = buildFacts(raw, ctx());
    expect(built.ended).toBe('closed');
    expect(built.endedAt).toBe(raw.closedAt);
    expect(built.facts.linkedIssues).toEqual({ known: true, value: [{ number: 7246, state: 'open', labels: [], sameRepository: true }] });
  });
});

describe('who is excluded, on real answers', () => {
  it.each([
    ['pr-149', 'deleted author'],
    ['pr-7171-bot', 'bot'],
    ['pr-7302', 'member'],
    ['pr-2806', 'member'],
  ] as const)('%s is excluded as %s', (name, reason) => {
    expect(excludeReason(load(name))).toBe(reason);
  });

  it('a non-default base is flagged, not guessed about', () => {
    expect(buildFacts(load('pr-7302'), ctx()).baseIsDefault).toBe(false);
    expect(buildFacts(load('pr-2806'), ctx()).baseIsDefault).toBe(false);
    expect(buildFacts(load('pr-2790'), ctx()).baseIsDefault).toBe(false);
    expect(buildFacts(load('pr-6990'), ctx()).baseIsDefault).toBe(true);
  });
});

describe('CI on real answers', () => {
  const need = contractOf({ required_checks: [{ name: 'run', app_id: 15368 }] });
  const at = (iso: string, sha: string) => ({ ...load<RawPr>('pr-7256'), mergedAt: iso, closedAt: iso, headRefOid: sha });

  it('keeps results that existed before the merge, and drops the run the merge itself started', () => {
    const ci = load<RawCi>('ci-7302');
    const fact = buildFacts(at('2026-12-07T10:36:34Z', ci.checkRuns[0]?.head_sha ?? ''), ctx(need), { ci }).facts.ci;
    expect(fact.known && fact.value.checkRuns.length).toBe(9); // create_issue started 13 seconds after the merge
    expect(fact.known && fact.value.checkRuns.some((r) => r.name === 'create_issue')).toBe(false);
    expect(fact.known && new Set(fact.value.checkRuns.map((r) => r.appId))).toEqual(new Set([15368, 156372]));
  });

  it('treats the same results as not existing when judged long before they ran', () => {
    const ci = load<RawCi>('ci-6881');
    expect(buildFacts(at('2026-07-01T00:00:00Z', ci.checkRuns[0]?.head_sha ?? ''), ctx(need), { ci }).facts.ci.known).toBe(false);
  });

  it('is unknown, with the reason, when GitHub has nothing (an old PR)', () => {
    const fact = buildFacts(load('pr-2806'), ctx(need), { ci: load<RawCi>('ci-2806-expired') }).facts.ci;
    expect(fact.known === false && fact.why).toMatch(/no longer keeps/);
  });
});

describe('end to end with the engine', () => {
  const lenient = contractOf({ accepted_issue: { label: 'bug' }, protected_paths: 'off', required_checks: 'off', competing_pr: 'off' });

  it('#2790 judged as it was: eligible (its issue was open and labelled `bug`)', async () => {
    const raw = { ...load<RawPr>('pr-2790'), baseRefName: 'main', authorAssociation: 'CONTRIBUTOR' };
    const rebuilt = await rebuildPr({ get: async () => ({}), graphql: async () => ({ data: {} }) }, raw, ctx(lenient));
    expect(rebuilt.kind).toBe('rebuilt');
    if (rebuilt.kind === 'rebuilt') expect(evaluate(lenient, rebuilt.facts).status).toBe('eligible');
  });

  it('with today\'s labels it would be judged differently: #2778 has no `bug` label at its merge', async () => {
    const raw = { ...load<RawPr>('pr-2778'), baseRefName: 'main', authorAssociation: 'NONE' };
    const rebuilt = await rebuildPr({ get: async () => ({}), graphql: async () => ({ data: {} }) }, raw, ctx(lenient));
    if (rebuilt.kind === 'rebuilt') {
      const decision = evaluate(lenient, rebuilt.facts);
      expect(decision.status).toBe('needs-work');
      expect(decision.reasons.join(' ')).toMatch(/does not have the label/);
    }
  });

  it('the competing PR check cannot be rebuilt, and only warns (it never holds a PR back)', async () => {
    const on = contractOf({ accepted_issue: { label: 'bug' }, protected_paths: 'off', required_checks: 'off' });
    const raw = { ...load<RawPr>('pr-2790'), baseRefName: 'main' };
    const rebuilt = await rebuildPr({ get: async () => ({}), graphql: async () => ({ data: {} }) }, raw, ctx(on));
    if (rebuilt.kind !== 'rebuilt') throw new Error('expected a rebuilt PR');
    const decision = evaluate(on, rebuilt.facts);
    expect(decision.status).toBe('eligible');
    expect(decision.warnings.join(' ')).toMatch(/not checked/);
  });
});
