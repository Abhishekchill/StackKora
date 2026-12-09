import { RULE_NAMES, type Contract } from '@stackkora/engine';
import { EXCLUDE_REASONS } from '@stackkora/github';
import type { Group, Judged, Kind, ReasonKey } from './classify.ts';

const GROUPS: Group[] = ['eligible', 'needs-work', 'maintainer-review', 'approve-ci', 'checking', 'exempt', 'other-base', 'draft', 'excluded'];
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
  const { rules, exempt, levels } = contract;
  const lines: string[] = [];
  const line = (name: keyof typeof levels, text: string | null) => {
    const warnOnly = text !== null && name !== 'competing_pr' && levels[name] === 'warn' ? ' (warn only: never holds a PR)' : '';
    lines.push(`- \`${name}\`: ${text === null ? 'off' : escape(text, 400) + warnOnly}`);
  };
  const needed = rules.accepted_issue?.required_when;
  const only = needed
    ? ` (needed only when the PR changes ${[needed.min_changed_lines !== null && `at least ${needed.min_changed_lines} lines`, needed.paths !== null && `one of ${needed.paths.join(', ')}`, needed.title_prefixes !== null && `a title starting with ${needed.title_prefixes.join(', ')}`].filter(Boolean).join(' or ')})`
    : '';
  line('accepted_issue', rules.accepted_issue && `every linked issue must be open and labelled "${rules.accepted_issue.label}"${only}`);
  line(
    'size',
    rules.size &&
      `at most ${rules.size.max_files} files and ${rules.size.max_lines} changed lines (not counted: ${rules.size.ignore.join(', ') || 'nothing is left out'})`,
  );
  line('protected_paths', rules.protected_paths && `changes to ${rules.protected_paths.join(', ') || '(no paths listed)'} wait for a maintainer's decision`);
  line(
    'required_checks',
    rules.required_checks &&
      `${rules.required_checks.checks.map((c) => `${c.name} (${c.status ? `commit status from ${c.creators ? c.creators.join(', ') : 'any User account'}` : `app ${c.app_id}`}${c.when_paths ? `, only when the PR changes ${c.when_paths.join(', ')}` : ''})`).join(', ') || 'none listed'}${rules.required_checks.when_paths ? `; all only when the PR changes ${rules.required_checks.when_paths.join(', ')}` : ''}${rules.required_checks.allow_skipped ? '; skipped counts as passing' : ''}`,
  );
  line('tests_changed', rules.tests_changed && `${rules.tests_changed.source_paths ? `only files matching ${rules.tests_changed.source_paths.join(', ')} need tests` : 'code changes must come with test changes'} (test paths: ${rules.tests_changed.test_paths.join(', ')})`);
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
  /** Judged PRs that carry a warning from a rule set to warn. Never holds. */
  warned: number;
  /** Waiting for a maintainer's decision (a protected path). Not holds. */
  review: Judged[];
  needsWorkReasons: CountedWithVerdict[];
  reviewReasons: CountedWithVerdict[];
  checkingReasons: CountedWithVerdict[];
  exemptReasons: Counted[];
  excluded: Record<string, number>;
};

function tally(items: Judged[], pick: (j: Judged) => boolean, verdicts?: string[], field: 'keys' | 'warnings' = 'keys'): CountedWithVerdict[] {
  const map = new Map<string, CountedWithVerdict>();
  for (const j of items.filter(pick)) {
    const seen = new Set<string>();
    for (const k of j[field]) {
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
    judged: counts['needs-work'] + counts['maintainer-review'] + counts['approve-ci'] + counts.checking + counts.eligible,
    missingData: items.filter((j) => j.missingData).length,
    held: items.filter((j) => j.group === 'needs-work'),
    warned: items.filter((j) => j.warnings.length > 0).length,
    review: items.filter((j) => j.group === 'maintainer-review'),
    needsWorkReasons: tally(items, (j) => j.group === 'needs-work'),
    reviewReasons: tally(items, (j) => j.group === 'maintainer-review'),
    checkingReasons: tally(items, (j) => j.group === 'checking'),
    exemptReasons: tally(items, (j) => j.group === 'exempt'),
    excluded,
  };
}

export const MOST_NOT_JUDGED = 'Most PRs could not be judged. Run stackkora doctor on this contract.';

/**
 * Of the PRs the rules apply to (not excluded authors, exempt, drafts or other bases), how many got a
 * decision (eligible, or held in some way) rather than staying "checking" for lack of data or results.
 */
export function judgedShare(items: Judged[]): { judged: number; applicable: number } {
  const decided = new Set<Group>(['eligible', 'needs-work', 'maintainer-review', 'approve-ci']);
  const applicable = items.filter((j) => decided.has(j.group) || j.group === 'checking');
  return { judged: applicable.filter((j) => decided.has(j.group)).length, applicable: applicable.length };
}

/** The warning as one line, or null when at least half were judged (or there was nothing to judge). */
export function judgedWarning(items: Judged[]): string | null {
  const { judged, applicable } = judgedShare(items);
  if (judged * 2 >= applicable) return null; // also true when applicable is 0
  return `${MOST_NOT_JUDGED} Only ${judged} of ${applicable} PRs the rules apply to were judged (eligible or held); the rest are still "checking", so the numbers below say little.`;
}

export function summarize(items: Judged[]): Record<Kind, KindSummary> {
  return { merged: summarizeKind(items.filter((j) => j.kind === 'merged')), closed: summarizeKind(items.filter((j) => j.kind === 'closed')) };
}

const normalTitle = (title: string) => title.toLowerCase().replace(/\s+/g, ' ').trim();

/** Groups of two or more PRs from the same author with the same title (a re-sent PR counts every time it is sent). */
export function repeatedPrs(items: Judged[]): Judged[][] {
  const groups = new Map<string, Judged[]>();
  for (const j of items) {
    const title = normalTitle(j.title);
    if (j.author === null || title === '') continue;
    const key = `${j.author.toLowerCase()}\u0000${title}`;
    groups.set(key, [...(groups.get(key) ?? []), j]);
  }
  return [...groups.values()]
    .filter((g) => g.length > 1)
    .map((g) => g.sort((a, b) => a.number - b.number))
    .sort((a, b) => b.length - a.length || (a[0]?.number ?? 0) - (b[0]?.number ?? 0));
}

export type ReportInput = {
  repo: string;
  generatedAt: string;
  since: string;
  limitPerKind: number;
  contractText: string;
  contract: Contract;
  noExemptions: boolean;
  /** Its earlier results were looked at before this contract was written. */
  seen: boolean;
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
  const repeats = repeatedPrs(items);
  const out: string[] = [];
  const add = (...lines: string[]) => out.push(...lines);

  add(`# StackKora backtest: ${repo}`, '');
  const warning = judgedWarning(items);
  if (warning !== null) add(`> **${MOST_NOT_JUDGED}**${warning.slice(MOST_NOT_JUDGED.length)}`, '');
  add(
    `Generated ${input.generatedAt.slice(0, 10)}. Window: PRs merged or closed since ${input.since}. ` +
      `Read ${input.sampled.merged.read} of ${input.sampled.merged.total} merged PRs and ${input.sampled.closed.read} of ${input.sampled.closed.total} closed without merging ` +
      `(\`--limit ${input.limitPerKind}\` means up to ${input.limitPerKind} merged plus up to ${input.limitPerKind} closed PRs, most recently updated first).`,
    '',
  );
  add('This report names no individual PR, author or title: only totals and reasons.', '');
  if (input.seen) {
    add("> **Seen project.** This project's earlier results were looked at before this contract was written, so these numbers are not a held-out test.", '');
  }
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
  add(`- Waiting for a maintainer's decision (protected paths): merged **${merged.review.length}** of ${merged.judged} judged, closed **${closed.review.length}** of ${closed.judged} judged. These are not holds: the author cannot fix them, and a merged one is not a false alarm.`);
  add(`- Carrying a warning (rules set to warn): merged **${merged.warned}** of ${merged.judged} judged, closed **${closed.warned}** of ${closed.judged} judged. Warnings never hold a PR.`);
  add('', '"Held" means at least one rule failed. Missing data is never counted as a hold or a pass.', '');

  const reasonRows = (list: CountedWithVerdict[]) => list.slice(0, MAX_REASONS).map((r) => [String(r.count), `\`${r.rule}\``, cell(r.text)]);
  add('### Merged PRs that would have been held', '');
  if (merged.held.length === 0) add('None.', '');
  else add(...table(['PRs', 'Rule', 'Reason'], reasonRows(merged.needsWorkReasons)), '');
  add('### Closed, unmerged PRs that would have been held', '');
  if (closed.held.length === 0) add('None.', '');
  else add('Most common reasons:', '', ...table(['PRs', 'Rule', 'Reason'], reasonRows(closed.needsWorkReasons)), '');

  add('### Warnings', '');
  const warned = tally(items, (j) => j.warnings.length > 0, undefined, 'warnings');
  if (warned.length === 0) add('None.', '');
  else add('Rules set to `warn` found these. They did not hold any PR.', '', ...table(['PRs', 'Rule', 'Reason'], reasonRows(warned)), '');

  add('### PRs that would have waited for maintainer review', '');
  if (merged.review.length + closed.review.length === 0) add('None.', '');
  else add(...table(['PRs', 'Rule', 'Reason'], reasonRows(tally(items, (j) => j.group === 'maintainer-review'))), '');

  add('## What happened to every PR', '');
  add(...table(['Group', 'Merged', 'Closed'], GROUPS.map((g) => [g, String(merged.counts[g]), String(closed.counts[g])])), '');
  add('### Left out before judging', '', ...table(['Reason', 'Merged', 'Closed'], EXCLUDE_REASONS.map((r) => [r, String(merged.excluded[r] ?? 0), String(closed.excluded[r] ?? 0)])), '');
  const exempt = tally(items, (j) => j.group === 'exempt');
  add('### Exempt (skipped the rules)', '');
  add(...(exempt.length === 0 ? ['None.'] : table(['PRs', 'Reason'], exempt.map((r) => [String(r.count), cell(r.text)]))), '');
  add(`### Different base branch: ${merged.counts['other-base'] + closed.counts['other-base']} PRs`, '', 'These did not target today\'s default branch, so they are not judged (the default may have been renamed since).', '');

  add('### Repeated PRs', '');
  if (repeats.length === 0) add('No PR was sent more than once (same author, same title).', '');
  else {
    const inAll = repeats.reduce((sum, g) => sum + g.length, 0);
    add(`${repeats.length} ${repeats.length === 1 ? 'group of PRs was' : 'groups of PRs were'} sent more than once (same author, same title), ${inAll} PRs in all. Each PR is counted on its own above, so one person re-sending a PR counts several times.`, '');
  }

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
    '- **Maintainer-review** means a protected path was changed: the author cannot fix that, so it is not a hold.',
    '- **Approve-ci** and **checking** are not holds. Checking means something was unknown or pending.',
    '- **Exempt** PRs skipped the rules. **Left out** PRs were never judged.',
    '',
  );

  add('## Limits', '');
  const hasStatusCheck = input.contract.rules.required_checks?.checks.some((c) => c.status) ?? false;
  add(
    '- **CI expires.** GitHub drops CI results after some months (on fastify, results older than about 7 to 10 months were gone). Missing CI is unknown, never a pass, so old PRs land in "checking".',
    ...(hasStatusCheck
      ? ['- **Commit statuses are kept by GitHub for about 90 days**, much shorter than check runs. A required status on an older PR is missing data ("checking"), never a pass, because none set and expired cannot be told apart.']
      : []),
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

/** Where the private details of a run are written (the folder is gitignored). */
export const detailsPath = (owner: string, repo: string) => `interviews/${owner}-${repo}-details.md`;

/**
 * Every PR named: held, warned, waiting, checking and repeated. This names contributors, so it is
 * never part of the report that is published; `--private-details` writes it under `interviews/`.
 */
export function renderDetails(input: ReportInput): string {
  const { repo, items } = input;
  const link = (n: number) => `[#${n}](https://github.com/${repo}/pull/${n})`;
  const repeats = repeatedPrs(items);
  const repeatSize = new Map(repeats.flatMap((g) => g.map((j) => [j.number, g.length] as const)));
  const out: string[] = [];
  const add = (...lines: string[]) => out.push(...lines);
  const kindOf = (j: Judged) => `(${j.kind})`;
  const section = (title: string, list: Judged[], line: (j: Judged) => string) => {
    add(`## ${title}`, '');
    if (list.length === 0) add('None.', '');
    else add(...list.map(line), '');
  };
  const again = (j: Judged) => {
    const n = repeatSize.get(j.number);
    return n ? ` (one of ${n} PRs with the same author and title)` : '';
  };
  const reasons = (j: Judged) => j.reasons.map((r) => md(r, 300)).join(' ');

  add(`# PRIVATE: per-PR detail for ${repo}`, '');
  add('> **Do not publish, commit or paste this file.** It names individual pull requests and their authors. It is kept under `interviews/`, which is gitignored. The public report has totals and reasons only.', '');
  add(`Generated ${input.generatedAt.slice(0, 10)}. Window: PRs merged or closed since ${input.since}. The same run, the same numbers as the public report.`, '');
  const kind = (k: Kind) => items.filter((j) => j.kind === k);
  section('Merged PRs that would have been held', kind('merged').filter((j) => j.group === 'needs-work'), (j) => `- ${link(j.number)} ${md(j.title, 100)}${again(j)}: ${reasons(j)}`);
  section('Closed, unmerged PRs that would have been held', kind('closed').filter((j) => j.group === 'needs-work'), (j) => `- ${link(j.number)} ${md(j.title, 100)}${again(j)}: ${reasons(j)}`);
  section('PRs carrying a warning', items.filter((j) => j.warnings.length > 0), (j) => `- ${link(j.number)} ${kindOf(j)} ${md(j.title, 100)}: ${j.warnings.map((w) => md(w.text, 300)).join(' ')}`);
  section('PRs that would have waited for maintainer review', items.filter((j) => j.group === 'maintainer-review'), (j) => `- ${link(j.number)} ${kindOf(j)} ${md(j.title, 100)}`);
  section('PRs that were checking', items.filter((j) => j.group === 'checking'), (j) => `- ${link(j.number)} ${kindOf(j)} ${md(j.title, 100)}: ${reasons(j)}`);

  add('## Repeated PRs', '');
  if (repeats.length === 0) add('No PR was sent more than once (same author, same title).', '');
  else {
    add('The same author sent the same title more than once. Each PR is counted on its own, so one person re-sending a PR counts several times.', '');
    add(...table(['PRs', 'Title', 'Which'], repeats.map((g) => [`${g.length} PRs`, cell(g[0]?.title ?? ''), g.map((j) => link(j.number)).join(', ')])), '');
  }
  return `${out.join('\n')}\n`;
}

export type { ReasonKey };
export { RULE_NAMES };
