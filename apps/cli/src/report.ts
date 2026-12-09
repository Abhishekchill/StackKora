import { RULE_NAMES, type Contract } from '@stackkora/engine';
import { EXCLUDE_REASONS } from '@stackkora/github';
import type { Group, Judged, Kind, ReasonKey } from './classify.ts';

const GROUPS: Group[] = ['eligible', 'needs-work', 'approve-ci', 'checking', 'exempt', 'other-base', 'draft', 'excluded'];
const MAX_LIST = 50;
const MAX_REASONS = 8;

/** Text written by outsiders goes into the report only through this: one line, clipped, with every markdown, html and mention character escaped. */
export function md(text: string, max = 200): string {
  const clean = text.replace(/[\p{C}\s]+/gu, ' ').trim();
  const clipped = clean.length > max ? `${clean.slice(0, max)}…` : clean;
  const named: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '@': '&#64;' };
  return clipped.replace(/[&<>@\\`*_[\](){}#+!|~]/g, (c) => named[c] ?? `\\${c}`);
}

/** `escape` is `md` for the report; the terminal passes a function that leaves the text alone. */
export function describeRules(contract: Contract, escape: (text: string, max?: number) => string = md): string[] {
  const { rules, exempt } = contract;
  const lines: string[] = [];
  const line = (name: string, text: string | null) => lines.push(`- \`${name}\`: ${text === null ? 'off' : escape(text, 400)}`);
  line('accepted_issue', rules.accepted_issue && `every linked issue must be open and labelled "${rules.accepted_issue.label}"`);
  line('size', rules.size && `at most ${rules.size.max_files} files and ${rules.size.max_lines} changed lines`);
  line('protected_paths', rules.protected_paths && `no changes to ${rules.protected_paths.join(', ') || '(no paths listed)'}`);
  line(
    'required_checks',
    rules.required_checks &&
      `${rules.required_checks.checks.map((c) => `${c.name} (app ${c.app_id})`).join(', ') || 'none listed'}${rules.required_checks.allow_skipped ? '; skipped counts as passing' : ''}`,
  );
  line('tests_changed', rules.tests_changed && `code changes must come with test changes (test paths: ${rules.tests_changed.test_paths.join(', ')})`);
  line('ai_disclosure', rules.ai_disclosure && `the description needs a line starting "${rules.ai_disclosure.marker}"`);
  line('competing_pr', rules.competing_pr && 'warn when another PR closes the same issue');
  const skips = [exempt.merged_prs !== null && `authors with ${exempt.merged_prs} or more merged PRs`, exempt.users.length > 0 && `listed users (${exempt.users.length})`, exempt.vouched_file !== null && `vouched file ${exempt.vouched_file}`].filter(Boolean);
  lines.push(`- exemptions: ${skips.length > 0 ? escape(skips.join('; '), 400) : 'none'}`);
  return lines;
}

type Counted = { rule: string; text: string; count: number };
type CountedWithVerdict = Counted & { verdict: string };

export type KindSummary = {
  sampled: number;
  counts: Record<Group, number>;
  /** PRs the rules actually ran on. */
  judged: number;
  /** Checking because a fact was unknown. */
  missingData: number;
  held: Judged[];
  needsWorkReasons: CountedWithVerdict[];
  checkingReasons: CountedWithVerdict[];
  exemptReasons: Counted[];
  excluded: Record<string, number>;
};

function tally(items: Judged[], pick: (j: Judged) => boolean, verdicts?: string[]): CountedWithVerdict[] {
  const map = new Map<string, CountedWithVerdict>();
  for (const j of items.filter(pick)) {
    const seen = new Set<string>();
    for (const k of j.keys) {
      if (verdicts && !verdicts.includes(k.verdict)) continue;
      const id = `${k.rule}\u0000${k.verdict}\u0000${k.text}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const entry = map.get(id) ?? { rule: k.rule, verdict: k.verdict, text: k.text, count: 0 };
      entry.count++;
      map.set(id, entry);
    }
  }
  return [...map.values()].sort((a, b) => b.count - a.count || a.text.localeCompare(b.text));
}

function summarizeKind(items: Judged[]): KindSummary {
  const counts = Object.fromEntries(GROUPS.map((g) => [g, 0])) as Record<Group, number>;
  const excluded = Object.fromEntries(EXCLUDE_REASONS.map((r) => [r, 0])) as Record<string, number>;
  for (const j of items) {
    counts[j.group]++;
    if (j.excludedFor) excluded[j.excludedFor] = (excluded[j.excludedFor] ?? 0) + 1;
  }
  return {
    sampled: items.length,
    counts,
    judged: counts['needs-work'] + counts['approve-ci'] + counts.checking + counts.eligible,
    missingData: items.filter((j) => j.missingData).length,
    held: items.filter((j) => j.group === 'needs-work'),
    needsWorkReasons: tally(items, (j) => j.group === 'needs-work'),
    checkingReasons: tally(items, (j) => j.group === 'checking'),
    exemptReasons: tally(items, (j) => j.group === 'exempt'),
    excluded,
  };
}

export function summarize(items: Judged[]): Record<Kind, KindSummary> {
  return { merged: summarizeKind(items.filter((j) => j.kind === 'merged')), closed: summarizeKind(items.filter((j) => j.kind === 'closed')) };
}

export type ReportInput = {
  repo: string;
  generatedAt: string;
  since: string;
  limitPerKind: number;
  contractText: string;
  contract: Contract;
  noExemptions: boolean;
  sampled: Record<Kind, { total: number; read: number }>;
  items: Judged[];
  usage: { requests: number; notModified: number; cacheHits: number; waitedMs: number };
  cost: Record<'core' | 'graphql' | 'search', number | null>;
  /** The window reaches back further than six months. */
  oldWindow: boolean;
};

const pct = (n: number, of: number) => `${n} of ${of} judged (${((n / of) * 100).toFixed(1)}%)`;
const cell = (text: string) => md(text, 300);
const table = (head: string[], rows: string[][]) => [`| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...rows.map((r) => `| ${r.join(' | ')} |`)];

function fence(text: string): string[] {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((m) => m.length));
  const marks = '`'.repeat(Math.max(3, longest + 1));
  return [`${marks}yaml`, text.endsWith('\n') ? text.slice(0, -1) : text, marks];
}

export function renderReport(input: ReportInput): string {
  const { repo, items } = input;
  const s = summarize(items);
  const link = (n: number) => `[#${n}](https://github.com/${repo}/pull/${n})`;
  const out: string[] = [];
  const add = (...lines: string[]) => out.push(...lines);

  add(`# StackKora backtest: ${repo}`, '');
  add(
    `Generated ${input.generatedAt.slice(0, 10)}. Window: PRs merged or closed since ${input.since}. ` +
      `Read ${input.sampled.merged.read} of ${input.sampled.merged.total} merged PRs and ${input.sampled.closed.read} of ${input.sampled.closed.total} closed without merging ` +
      `(up to ${input.limitPerKind} of each, most recently updated first).`,
    '',
  );
  if (input.oldWindow) {
    add('> **Warning:** this window reaches back further than six months. GitHub keeps CI results for a limited time, so CI facts will mostly be unknown for the older PRs.', '');
  }

  add('## Contract used', '', 'This contract was applied to every PR. It is a guess at the project\'s real practice, so other settings give other numbers.', '', ...describeRules(input.contract), '');
  add('- Competing PR check is switched off in every backtest: it would need every PR that was open at the time.');
  if (input.noExemptions) add('- `--no-exemptions`: exemptions were ignored, so every PR that was not excluded was judged by the rules alone.');
  add('', '<details><summary>The contract file as given</summary>', '', ...fence(input.contractText), '', '</details>', '');

  add('## The two numbers', '');
  const merged = s.merged;
  const closed = s.closed;
  add(`- Merged PRs that would have been held (false alarms): ${merged.judged === 0 ? 'no merged PRs were judged' : `**${pct(merged.held.length, merged.judged)}**`}`);
  add(`  - Could not be judged because data was missing: **${merged.missingData}**`);
  if (merged.judged > 0) add(`  - If every one of those had been held: up to **${merged.held.length + merged.missingData} of ${merged.judged}** judged`);
  add(`- Closed, unmerged PRs that would have been held (likely saved review time): ${closed.judged === 0 ? 'no closed PRs were judged' : `**${pct(closed.held.length, closed.judged)}**`}`);
  add(`  - Could not be judged because data was missing: **${closed.missingData}**`);
  if (closed.judged > 0) add(`  - If every one of those had been held: up to **${closed.held.length + closed.missingData} of ${closed.judged}** judged`);
  add('', '"Held" means at least one rule failed. Missing data is never counted as a hold or a pass.', '');

  const reasonRows = (list: CountedWithVerdict[]) => list.slice(0, MAX_REASONS).map((r) => [String(r.count), `\`${r.rule}\``, cell(r.text)]);
  const heldList = (list: Judged[]) => {
    const lines = list.slice(0, MAX_LIST).map((j) => `- ${link(j.number)} ${md(j.title, 100)}: ${j.reasons.map((r) => md(r, 300)).join(' ')}`);
    if (list.length > MAX_LIST) lines.push(`- and ${list.length - MAX_LIST} more`);
    return lines;
  };

  add('### Merged PRs that would have been held', '');
  if (merged.held.length === 0) add('None.', '');
  else add(...table(['PRs', 'Rule', 'Reason'], reasonRows(merged.needsWorkReasons)), '', ...heldList(merged.held), '');
  add('### Closed, unmerged PRs that would have been held', '');
  if (closed.held.length === 0) add('None.', '');
  else add('Most common reasons:', '', ...table(['PRs', 'Rule', 'Reason'], reasonRows(closed.needsWorkReasons)), '', ...heldList(closed.held), '');

  add('## What happened to every PR', '');
  add(...table(['Group', 'Merged', 'Closed'], GROUPS.map((g) => [g, String(merged.counts[g]), String(closed.counts[g])])), '');
  add('### Left out before judging', '', ...table(['Reason', 'Merged', 'Closed'], EXCLUDE_REASONS.map((r) => [r, String(merged.excluded[r] ?? 0), String(closed.excluded[r] ?? 0)])), '');
  const exempt = tally(items, (j) => j.group === 'exempt');
  add('### Exempt (skipped the rules)', '');
  add(...(exempt.length === 0 ? ['None.'] : table(['PRs', 'Reason'], exempt.map((r) => [String(r.count), cell(r.text)]))), '');
  add(`### Different base branch: ${merged.counts['other-base'] + closed.counts['other-base']} PRs`, '', 'These did not target today\'s default branch, so they are not judged (the default may have been renamed since).', '');

  add('## Why PRs were checking', '');
  const checking = tally(items, (j) => j.group === 'checking');
  if (checking.length === 0) add('No PR was checking.', '');
  else {
    add('"Missing data" is something that could not be read. "Pending" is something the project does itself, such as a skipped job.', '');
    add(...table(['PRs', 'Kind', 'Rule', 'Reason'], checking.map((r) => [String(r.count), r.verdict === 'unknown' ? 'missing data' : 'pending', `\`${r.rule}\``, cell(r.text)])), '');
  }

  add('## How to read this', '');
  add(
    '- Each PR is judged as it stood just before it was merged or closed, using facts rebuilt for that moment.',
    '- **Held** means a rule failed. For a merged PR that is a false alarm. For a PR closed without merging it is probably review time saved.',
    '- **Approve-ci** and **checking** are not holds. Checking means something was unknown or pending.',
    '- **Exempt** PRs skipped the rules. **Left out** PRs were never judged.',
    '',
  );

  add('## Limits', '');
  add(
    '- **CI expires.** GitHub drops CI results after some months (on fastify, results older than about 7 to 10 months were gone). Missing CI is unknown, never a pass, so old PRs land in "checking".',
    '- **History is rebuilt, not recorded.** Issue state and labels come from events before the PR ended. A description edited after the end is unknown. Labels on the PR (such as the override label) and the vouched file are not rebuilt.',
    '- **Competing PRs are not checked.** The competing PR warning would need every PR that was open at the time.',
    '- **Who is excluded.** Bots, deleted accounts, owners, members and collaborators are excluded, so these numbers describe outside contributors only. GitHub\'s role label shows today\'s role, not the role on the day.',
    '- **The sample is not random.** It is the most recently updated PRs in the window, up to the limit for each kind.',
    '- **Base branch.** PRs that did not target today\'s default branch are not judged.',
    '',
  );

  const n = (value: number | null) => (value === null ? 'unknown (a limit window reset during the run)' : String(value));
  const { usage, cost } = input;
  add('## Cost of this run', '');
  add(`- Requests: ${usage.requests} (${usage.notModified} answered "not modified", ${usage.cacheHits} reused from the GraphQL cache)`);
  add(`- GraphQL points: ${n(cost.graphql)}`, `- REST points: ${n(cost.core)}`, `- Search points: ${n(cost.search)}`);
  if (usage.waitedMs > 0) add(`- Waited ${Math.round(usage.waitedMs / 1000)} seconds for rate limits`);
  return `${out.join('\n')}\n`;
}

export type { ReasonKey };
export { RULE_NAMES };
