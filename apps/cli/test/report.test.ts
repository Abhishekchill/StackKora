import { describe, expect, it } from 'vitest';
import type { Group, Judged, Kind } from '../src/classify.ts';
import { MOST_NOT_JUDGED, describeRules, judgedShare, md, renderDetails, renderReport, summarize, type ReportInput } from '../src/report.ts';
import { contractOf } from './helpers.ts';

let counter = 0;
const item = (kind: Kind, group: Group, extra: Partial<Judged> = {}): Judged => ({ kind, number: ++counter, title: `PR ${counter}`, author: `user-${counter}`, group, reasons: [], keys: [], warnings: [], missingData: false, ...extra });
const fail = (text = 'The PR does not close any issue.', rule = 'accepted_issue') => ({ reasons: [text], keys: [{ rule, verdict: 'fail', text }] });

const base = (items: Judged[], extra: Partial<ReportInput> = {}): ReportInput => ({
  repo: 'fastify/fastify',
  generatedAt: '2026-12-09T12:00:00Z',
  since: '2026-06-09',
  limitPerKind: 100,
  contractText: 'version: 1\n',
  contract: contractOf({ competing_pr: 'off', accepted_issue: { label: 'bug' } }),
  noExemptions: false,
  seen: false,
  sampled: { merged: { total: 239, read: 100 }, closed: { total: 119, read: 100 } },
  items,
  usage: { requests: 40, notModified: 3, cacheHits: 2, waitedMs: 0 },
  cost: { core: 12, graphql: 30, search: null },
  oldWindow: false,
  ...extra,
});

describe('summarize', () => {
  it('counts every group by kind, and what was judged', () => {
    const s = summarize([item('merged', 'needs-work', fail()), item('merged', 'eligible'), item('merged', 'excluded', { excludedFor: 'bot' }), item('merged', 'exempt'), item('closed', 'checking'), item('closed', 'draft'), item('closed', 'other-base')]);
    expect(s.merged.counts).toMatchObject({ 'needs-work': 1, eligible: 1, excluded: 1, exempt: 1 });
    expect(s.merged.judged).toBe(2);
    expect(s.merged.sampled).toBe(4);
    expect(s.closed.judged).toBe(1);
    expect(s.closed.counts).toMatchObject({ checking: 1, draft: 1, 'other-base': 1 });
  });

  it('counts a reason once per PR, even if two rules gave the same kind of reason', () => {
    const twice = item('merged', 'needs-work', { keys: [{ rule: 'size', verdict: 'fail', text: 'too big' }, { rule: 'size', verdict: 'fail', text: 'too big' }] });
    expect(summarize([twice]).merged.needsWorkReasons).toEqual([{ rule: 'size', verdict: 'fail', text: 'too big', count: 1 }]);
  });

  it('orders reasons by count, then text', () => {
    const s = summarize([item('closed', 'needs-work', fail('b')), item('closed', 'needs-work', fail('a')), item('closed', 'needs-work', fail('b'))]);
    expect(s.closed.needsWorkReasons.map((r) => [r.text, r.count])).toEqual([['b', 2], ['a', 1]]);
  });
});

describe('the report', () => {
  const sections = (md: string) => ['## Contract used', '## The two numbers', '## What happened to every PR', '## Why PRs were checking', '## How to read this', '## Limits', '## Cost of this run'].map((h) => md.indexOf(h));

  it('has its sections in order, contract first', () => {
    const report = renderReport(base([item('merged', 'eligible')]));
    expect(report.startsWith('# StackKora backtest: fastify/fastify')).toBe(true);
    const at = sections(report);
    expect(at.every((n) => n >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it('leads with the two numbers, as counts of the PRs judged', () => {
    const items = [item('merged', 'needs-work', fail()), item('merged', 'needs-work', fail()), ...Array.from({ length: 8 }, () => item('merged', 'eligible')), item('closed', 'needs-work', fail()), item('closed', 'eligible')];
    const report = renderReport(base(items));
    expect(report).toContain('Merged PRs that would have been held (false alarms): **2 of 10 judged (20.0%)**');
    expect(report).toContain('Closed, unmerged PRs that would have been held (likely saved review time): **1 of 2 judged (50.0%)**');
  });

  it('counts missing data separately, with an upper bound', () => {
    const items = [item('merged', 'needs-work', fail()), item('merged', 'checking', { missingData: true }), item('merged', 'checking', { missingData: true }), item('merged', 'checking', { missingData: false }), item('merged', 'eligible')];
    const report = renderReport(base(items));
    expect(report).toContain('Could not be judged because data was missing: **2**');
    expect(report).toContain('If every one of those had been held: up to **3 of 5**');
  });

  it('counts PRs waiting for CI approval as judged', () => {
    expect(renderReport(base([item('merged', 'approve-ci'), item('merged', 'eligible')]))).toContain('**0 of 2 judged (0.0%)**');
  });

  it('says how long it waited for rate limits, only if it did', () => {
    expect(renderReport(base([], { usage: { requests: 1, notModified: 0, cacheHits: 0, waitedMs: 5000 } }))).toContain('Waited 5 seconds');
    expect(renderReport(base([]))).not.toContain('Waited');
  });

  it('states what --limit means', () => {
    expect(renderReport(base([]))).toContain('`--limit 100` means up to 100 merged plus up to 100 closed PRs');
  });

  it('says so when nothing is repeated, and never repeats a PR with no author', () => {
    expect(renderReport(base([item('merged', 'eligible')]))).toContain('No PR was sent more than once');
    const x = item('merged', 'excluded', { author: null, title: '' });
    const y = item('merged', 'excluded', { author: null, title: '' });
    expect(renderReport(base([x, y]))).toContain('No PR was sent more than once');
  });

  it('says plainly when nothing was judged', () => {
    const report = renderReport(base([item('merged', 'excluded', { excludedFor: 'member' })]));
    expect(report).toContain('no merged PRs were judged');
    expect(report).not.toContain('NaN');
  });

  it('shows the most common reasons for closed PRs that would have been held', () => {
    const items = [...Array.from({ length: 3 }, () => item('closed', 'needs-work', fail('No issue.', 'accepted_issue'))), item('closed', 'needs-work', fail('Too big.', 'size'))];
    const report = renderReport(base(items));
    expect(report.indexOf('No issue.')).toBeLessThan(report.indexOf('Too big.'));
    expect(report).toMatch(/\| 3 \|[^\n]*No issue\./);
  });

  it('breaks down exclusions by every reason, including zeros', () => {
    const report = renderReport(base([item('merged', 'excluded', { excludedFor: 'bot' }), item('closed', 'excluded', { excludedFor: 'bot' }), item('merged', 'excluded', { excludedFor: 'deleted author' })]));
    for (const reason of ['bot', 'owner', 'member', 'collaborator', 'deleted author']) expect(report).toContain(`| ${reason} |`);
    expect(report).toMatch(/\| bot \| 1 \| 1 \|/);
    expect(report).toMatch(/\| owner \| 0 \| 0 \|/);
  });

  it('breaks down exempt PRs by reason', () => {
    const key = { rule: 'exemption', verdict: 'exempt', text: 'The author has N merged pull requests here, so this pull request skips the rules and the queue.' };
    const report = renderReport(base([item('merged', 'exempt', { keys: [key] }), item('merged', 'exempt', { keys: [key] })]));
    expect(report).toMatch(/\| 2 \|[^\n]*merged pull requests/);
  });

  it('lists the reasons PRs were checking, split into missing data and pending', () => {
    const unknown = { rule: 'required_checks', verdict: 'unknown', text: 'GitHub returned no CI results for the final commit.' };
    const pending = { rule: 'required_checks', verdict: 'pending', text: 'The required check "…" was skipped, so it didn\'t run.' };
    const report = renderReport(base([item('merged', 'checking', { keys: [unknown], missingData: true }), item('merged', 'checking', { keys: [unknown], missingData: true }), item('closed', 'checking', { keys: [pending] })]));
    expect(report).toMatch(/\| 2 \| missing data \|[^\n]*no CI results/);
    expect(report).toMatch(/\| 1 \| pending \|[^\n]*was skipped/);
  });

  it('prints the contract, the original file in a fence that text inside cannot close, and the notes', () => {
    const report = renderReport(base([], { contractText: 'a: "```"\n' }));
    expect(report).toContain('accepted_issue');
    expect(report).toContain('````yaml\na: "```"\n````');
    expect(report).toContain('Competing PR check is switched off');
  });

  it('marks a project as seen when its earlier results were looked at, and says nothing otherwise', () => {
    const seen = renderReport(base([], { seen: true }));
    expect(seen).toContain('**Seen project.**');
    expect(seen).toContain('not a held-out test');
    expect(seen.indexOf('**Seen project.**')).toBeLessThan(seen.indexOf('## Contract used'));
    expect(renderReport(base([]))).not.toContain('Seen project');
  });

  it('counts warnings apart from holds: a PR with a warning is not held, and the reasons are tallied', () => {
    const warn = (rule: string, text: string) => ({ warnings: [{ rule, verdict: 'warn', text }] });
    const items = [
      item('merged', 'eligible', warn('tests_changed', 'This PR changes source files ("…") but no test files.')),
      item('merged', 'eligible', warn('tests_changed', 'This PR changes source files ("…") but no test files.')),
      item('merged', 'eligible'),
      item('merged', 'needs-work', { ...fail(), ...warn('tests_changed', 'This PR changes source files ("…") but no test files.') }),
      item('closed', 'eligible', warn('size', 'This PR changes N files.')),
    ];
    const s = summarize(items);
    expect(s.merged.warned).toBe(3);
    expect(s.closed.warned).toBe(1);
    expect(s.merged.held).toHaveLength(1);
    const report = renderReport(base(items));
    expect(report).toContain('Carrying a warning (rules set to warn): merged **3** of 4 judged, closed **1** of 1 judged. Warnings never hold a PR.');
    const section = report.slice(report.indexOf('### Warnings'), report.indexOf('## What happened to every PR'));
    expect(section).toMatch(/\| 3 \| `tests_changed` \|/);
    expect(section).toMatch(/\| 1 \| `size` \|/);
  });

  it('says so when no PR carries a warning', () => {
    expect(renderReport(base([item('merged', 'eligible')]))).toMatch(/### Warnings\n\nNone\./);
  });

  it('says when exemptions were switched off', () => {
    expect(renderReport(base([], { noExemptions: true }))).toContain('--no-exemptions');
    expect(renderReport(base([]))).not.toContain('--no-exemptions');
  });

  it('has a short how-to-read and an honest limits section', () => {
    const report = renderReport(base([]));
    const how = report.slice(report.indexOf('## How to read this'), report.indexOf('## Limits'));
    expect(how.split('\n').length).toBeLessThan(16);
    const limits = report.slice(report.indexOf('## Limits'), report.indexOf('## Cost of this run'));
    for (const word of ['CI', 'rebuilt', 'excluded', '7 to 10 months', 'not random', 'competing']) expect(limits).toContain(word);
  });

  it('describes a status check and its creators, and warns that statuses expire', () => {
    const contract = contractOf({ competing_pr: 'off', required_checks: [{ name: 'ci/x', status: true }, { name: 'argos', status: true, creators: ['argos-ci[bot]'] }, 'test'] });
    const text = describeRules(contract, (t) => t).join('\n');
    expect(text).toContain('ci/x (commit status from any User account)');
    expect(text).toContain('argos (commit status from argos-ci[bot])');
    expect(text).toContain('test (app 15368)');
    const report = renderReport(base([], { contract }));
    expect(report).toContain('Commit statuses are kept by GitHub for about 90 days');
    expect(renderReport(base([]))).not.toContain('Commit statuses are kept');
  });

  it('warns about CI when the window is old', () => {
    expect(renderReport(base([], { oldWindow: true }))).toContain('mostly be unknown');
    expect(renderReport(base([]))).not.toContain('mostly be unknown');
  });

  it('shows what was read and what it cost, saying unknown when it cannot tell', () => {
    const report = renderReport(base([]));
    expect(report).toContain('Requests: 40');
    expect(report).toContain('GraphQL points: 30');
    expect(report).toContain('REST points: 12');
    expect(report).toContain('Search points: unknown');
  });

  it('treats everything an outsider wrote as text, never as markdown, links, mentions or html', () => {
    const hostile = '[click](http://evil.example) <img src=x onerror=1> @maintainer `code` | pipe\nnewline # heading';
    const report = renderReport(base([item('merged', 'needs-work', { title: hostile, ...fail(`Quoted: ${hostile}`) })]));
    expect(report).not.toContain('[click](');
    expect(report).not.toContain('<img');
    expect(report).not.toMatch(/(^|[^;])@maintainer/);
    expect(report).toContain('&#64;maintainer');
    expect(report).not.toContain('evil.example)');
    expect(report.split('\n').some((l) => l.startsWith('newline'))).toBe(false);
  });
});

describe('md', () => {
  it('removes control characters and newlines, and clips long text', () => {
    expect(md('a\nb\u0000c\u001b[31m')).not.toMatch(/\p{C}/u);
    expect(md('x'.repeat(500), 50).length).toBeLessThanOrEqual(51);
  });

  it('escapes markdown, html and mentions', () => {
    expect(md('*a* _b_ [c](d) <e> & @f | `g`')).toBe('\\*a\\* \\_b\\_ \\[c\\]\\(d\\) &lt;e&gt; &amp; &#64;f \\| \\`g\\`');
  });
});

describe('describeRules', () => {
  it('describes each rule in words, and says which are off', () => {
    const lines = describeRules(contractOf({ competing_pr: 'off', accepted_issue: { label: 'bug' }, size: { max_files: 10, max_lines: 300 }, required_checks: [{ name: 'run', app_id: 15368 }], ai_disclosure: 'off' }));
    const text = lines.join('\n');
    expect(text).toContain('labelled "bug"');
    expect(text).toContain('10 files');
    expect(text).toContain('300');
    expect(text).toContain('run');
    expect(text).toContain('15368');
    expect(text).toMatch(/ai_disclosure[^\n]*off/);
  });

  it('shows the path settings: size.ignore, required_checks.when_paths, tests_changed.source_paths, and that protected paths wait for a maintainer', () => {
    const text = describeRules(
      contractOf({
        size: { ignore: ['vendor/**'] },
        protected_paths: ['.github/**'],
        required_checks: { checks: [{ name: 'run', app_id: 15368, when_paths: ['own/**'] }], when_paths: ['lib/**', 'test/**'] },
        tests_changed: { source_paths: ['lib/**'] },
      }),
      (t) => t,
    ).join('\n');
    expect(text).toContain('not counted: vendor/**');
    expect(text).toContain('only when the PR changes lib/**, test/**');
    expect(text).toContain('run (app 15368, only when the PR changes own/**)');
    expect(text).toContain('only files matching lib/** need tests');
    expect(text).toContain('wait for a maintainer');
  });

  it('says when an accepted issue is needed only for big or path-matching PRs', () => {
    const both = describeRules(contractOf({ accepted_issue: { label: 'ok', required_when: { min_changed_lines: 40, paths: ['lib/**'] } } }), (t) => t).join('\n');
    expect(both).toContain('labelled "ok" (needed only when the PR changes at least 40 lines or one of lib/**)');
    const lines = describeRules(contractOf({ accepted_issue: { required_when: { min_changed_lines: 40 } } }), (t) => t).join('\n');
    expect(lines).toContain('(needed only when the PR changes at least 40 lines)');
    const title = describeRules(contractOf({ accepted_issue: { required_when: { title_prefixes: ['feat', 'perf'] } } }), (t) => t).join('\n');
    expect(title).toContain('(needed only when the PR changes a title starting with feat, perf)');
    const all = describeRules(contractOf({ accepted_issue: { required_when: { min_changed_lines: 9, paths: ['a/**'], title_prefixes: ['feat'] } } }), (t) => t).join('\n');
    expect(all).toContain('at least 9 lines or one of a/** or a title starting with feat)');
    expect(describeRules(contractOf({ accepted_issue: 'on' }), (t) => t).join('\n')).not.toContain('needed only');
  });

  it('says which rules only warn', () => {
    const text = describeRules(contractOf({ size: { level: 'warn' }, tests_changed: 'on', protected_paths: { level: 'warn' }, ai_disclosure: { level: 'hold' }, required_checks: { checks: ['t'], level: 'warn' }, accepted_issue: { level: 'warn' } }), (t) => t).join('\n');
    for (const rule of ['size', 'tests_changed', 'protected_paths', 'required_checks', 'accepted_issue']) {
      expect(text).toMatch(new RegExp(`${rule}\`?: [^\\n]*\\(warn only: never holds a PR\\)`));
    }
    expect(text).not.toMatch(/ai_disclosure[^\n]*warn only/);
    expect(text).not.toMatch(/competing_pr[^\n]*warn only/);
    expect(describeRules(contractOf({ tests_changed: { level: 'hold' } }), (t) => t).join('\n')).not.toMatch(/tests_changed[^\n]*warn only/);
  });

  it('says plainly when size ignores nothing', () => {
    expect(describeRules(contractOf({ size: { ignore: [] } })).join('\n')).toContain('nothing is left out');
  });
});

describe('when most PRs could not be judged', () => {
  const many = (kind: Kind, group: Group, n: number) => Array.from({ length: n }, () => item(kind, group));
  const warned = (items: Judged[]) => renderReport(base(items)).includes(MOST_NOT_JUDGED);

  it('the warning says what to do', () => {
    expect(MOST_NOT_JUDGED).toBe('Most PRs could not be judged. Run stackkora doctor on this contract.');
  });

  it('counts eligible and held (needs-work, maintainer-review, approve-ci) as judged; checking is not', () => {
    const items = [...many('merged', 'eligible', 1), ...many('merged', 'needs-work', 1), ...many('closed', 'maintainer-review', 1), ...many('closed', 'approve-ci', 1), ...many('closed', 'checking', 3)];
    expect(judgedShare(items)).toEqual({ judged: 4, applicable: 7 });
  });

  it('PRs the rules were never meant to judge (excluded, exempt, draft, other base) are not in the count', () => {
    const items = [...many('merged', 'eligible', 1), ...many('merged', 'excluded', 20), ...many('merged', 'exempt', 20), ...many('closed', 'draft', 20), ...many('closed', 'other-base', 20)];
    expect(judgedShare(items)).toEqual({ judged: 1, applicable: 1 });
    expect(warned(items)).toBe(false);
  });

  it('warns when fewer than half were judged, counting merged and closed together', () => {
    expect(warned([...many('merged', 'eligible', 4), ...many('closed', 'checking', 5)])).toBe(true);
  });

  it('does not warn at exactly half', () => {
    expect(warned([...many('merged', 'eligible', 5), ...many('closed', 'checking', 5)])).toBe(false);
  });

  it('warns when nothing was judged at all', () => {
    expect(warned(many('merged', 'checking', 3))).toBe(true);
  });

  it('does not warn when there is nothing to judge', () => {
    expect(warned([])).toBe(false);
    expect(warned(many('merged', 'excluded', 5))).toBe(false);
  });

  it('is the first thing after the title, above the date and the contract, and says how many', () => {
    const report = renderReport(base([...many('merged', 'eligible', 1), ...many('closed', 'checking', 3)]));
    const lines = report.split('\n');
    expect(lines[0]).toBe('# StackKora backtest: fastify/fastify');
    expect(lines[2]).toMatch(/^> \*\*Most PRs could not be judged\. Run stackkora doctor on this contract\.\*\*/);
    expect(lines[2]).toContain('1 of 4');
    expect(lines[2]).toContain('still "checking"');
    expect(report.indexOf('Most PRs could not be judged')).toBeLessThan(report.indexOf('Generated'));
    expect(report.indexOf('Most PRs could not be judged')).toBeLessThan(report.indexOf('## Contract used'));
  });

  it('a report with enough judged PRs has no such warning', () => {
    expect(renderReport(base(many('merged', 'eligible', 3)))).not.toContain('could not be judged. Run');
  });
});

describe('the public report names no individual PR', () => {
  const secret = (extra: Partial<Judged>) => ({ number: 98765, title: 'SECRET-TITLE fixes a thing', author: 'secret-author', ...extra });
  const everyGroup = (): Judged[] => [
    item('merged', 'needs-work', { ...secret({}), ...fail('Too big.', 'size') }),
    item('closed', 'needs-work', { ...secret({ number: 98766 }), ...fail('Too big.', 'size') }),
    item('merged', 'maintainer-review', { ...secret({ number: 98767 }), keys: [{ rule: 'protected_paths', verdict: 'maintainer-review', text: 'A maintainer has to decide.' }] }),
    item('merged', 'eligible', { ...secret({ number: 98768 }), warnings: [{ rule: 'tests_changed', verdict: 'warn', text: 'No tests.' }] }),
    item('closed', 'checking', { ...secret({ number: 98769 }), keys: [{ rule: 'required_checks', verdict: 'pending', text: 'Still running.' }] }),
    item('closed', 'draft', secret({ number: 98770 })),
    item('merged', 'other-base', secret({ number: 98771 })),
    item('closed', 'exempt', secret({ number: 98772 })),
    item('merged', 'excluded', { excludedFor: 'bot' }),
  ];

  it('has no PR number, title, author or link anywhere, even for held, warned and waiting PRs', () => {
    const report = renderReport(base(everyGroup()));
    expect(report).not.toMatch(/9876\d|9877\d/);
    expect(report).not.toContain('SECRET-TITLE');
    expect(report).not.toContain('secret-author');
    expect(report).not.toContain('/pull/');
    expect(report).not.toMatch(/\[#\d+\]/);
  });

  it('still has the totals and the reasons', () => {
    const report = renderReport(base(everyGroup()));
    expect(report).toMatch(/\| 1 \|[^\n]*Too big\./);
    expect(report).toContain('Merged PRs that would have been held (false alarms): **1 of 3 judged');
    expect(report).toContain('No tests.');
    expect(report).toContain('A maintainer has to decide.');
    expect(report).toMatch(/\| needs-work \| 1 \| 1 \|/);
  });

  it('says that it lists no individual PR, near the top', () => {
    const report = renderReport(base(everyGroup()));
    expect(report).toContain('This report names no individual PR, author or title');
    expect(report.indexOf('names no individual PR')).toBeLessThan(report.indexOf('## Contract used'));
  });

  it('shows repeated PRs only as counts', () => {
    const a = item('closed', 'needs-work', { author: 'zed-writer', title: 'Add  zebra-guide', ...fail() });
    const b = item('closed', 'needs-work', { author: 'zed-writer', title: 'add zebra-guide', ...fail() });
    const c = item('merged', 'eligible', { author: 'zed-writer', title: 'ADD ZEBRA-GUIDE' });
    const x = item('closed', 'needs-work', { author: 'quill-author', title: 'quokka', ...fail() });
    const y = item('closed', 'needs-work', { author: 'quill-author', title: 'QUOKKA', ...fail() });
    const report = renderReport(base([a, b, c, x, y]));
    expect(report).toContain('## Repeated PRs');
    expect(report).toContain('2 groups of PRs were sent more than once (same author, same title), 5 PRs in all.');
    expect(report).not.toContain('zed-writer');
    expect(report).not.toContain('zebra');
    expect(report).not.toContain('quill-author');
  });

  it('one repeated group is worded in the singular', () => {
    const a = item('closed', 'eligible', { author: 'sam', title: 'x' });
    const b = item('closed', 'eligible', { author: 'sam', title: 'x' });
    expect(renderReport(base([a, b]))).toContain('1 group of PRs was sent more than once (same author, same title), 2 PRs in all.');
  });

  it('says nothing is repeated, and never repeats a PR with no author', () => {
    expect(renderReport(base([item('merged', 'eligible')]))).toContain('No PR was sent more than once');
    const x = item('merged', 'excluded', { author: null, title: '' });
    const y = item('merged', 'excluded', { author: null, title: '' });
    expect(renderReport(base([x, y]))).toContain('No PR was sent more than once');
  });
});

describe('the private details file', () => {
  const key = { rule: 'protected_paths', verdict: 'maintainer-review', text: 'A maintainer has to decide.' };
  const withDetails = (items: Judged[]) => renderDetails(base(items));

  it('starts with a loud private notice, and says where the public numbers are', () => {
    const text = withDetails([]);
    expect(text.startsWith('# PRIVATE: per-PR detail for fastify/fastify')).toBe(true);
    expect(text).toContain('Do not publish, commit or paste');
    expect(text).toContain('interviews/');
  });

  it('lists every held merged PR with its reasons and a link', () => {
    const text = withDetails([item('merged', 'needs-work', { number: 4242, title: 'Fix things', ...fail('The PR is too big.', 'size') })]);
    expect(text).toContain('## Merged PRs that would have been held');
    expect(text).toContain('[#4242](https://github.com/fastify/fastify/pull/4242)');
    expect(text).toContain('Fix things');
    expect(text).toContain('The PR is too big.');
  });

  it('treats a reason as hostile text: escaped and cut at 300 characters', () => {
    const text = withDetails([item('merged', 'needs-work', fail(`Bad <script>@maintainer ${'x'.repeat(400)}`, 'size'))]);
    expect(text).toContain('&lt;script&gt;&#64;maintainer');
    expect(text).not.toContain('<script>');
    expect(text).not.toContain('x'.repeat(301));
    expect(text).toContain('…');
  });

  it('lists closed held PRs separately from merged ones', () => {
    const text = withDetails([item('merged', 'needs-work', { number: 1, ...fail() }), item('closed', 'needs-work', { number: 2, ...fail() })]);
    const closedAt = text.indexOf('## Closed, unmerged PRs that would have been held');
    expect(text.indexOf('[#1]')).toBeLessThan(closedAt);
    expect(text.indexOf('[#2]')).toBeGreaterThan(closedAt);
  });

  it('lists PRs carrying a warning, with the warning', () => {
    const text = withDetails([item('merged', 'eligible', { number: 55, title: 'Tiny', warnings: [{ rule: 'tests_changed', verdict: 'warn', text: 'No tests.' }] }), item('merged', 'eligible', { number: 56 })]);
    expect(text).toContain('## PRs carrying a warning');
    expect(text).toContain('[#55](https://github.com/fastify/fastify/pull/55) (merged) Tiny');
    expect(text).toContain('No tests.');
    expect(text).not.toContain('[#56]');
  });

  it('lists PRs waiting for a maintainer, and says which kind they ended as', () => {
    const text = withDetails([item('merged', 'maintainer-review', { number: 77, title: 'Fix links', keys: [key] }), item('closed', 'maintainer-review', { number: 78, keys: [key] })]);
    expect(text).toContain('## PRs that would have waited for maintainer review');
    expect(text).toContain('[#77](https://github.com/fastify/fastify/pull/77) (merged) Fix links');
    expect(text).toContain('[#78](https://github.com/fastify/fastify/pull/78) (closed)');
  });

  it('lists PRs that were checking, with their reasons', () => {
    const text = withDetails([item('closed', 'checking', { number: 90, title: 'Waiting', reasons: ['Still running: "x".'], keys: [] })]);
    expect(text).toContain('## PRs that were checking');
    expect(text).toContain('[#90](https://github.com/fastify/fastify/pull/90) (closed) Waiting');
    expect(text).toContain('Still running');
  });

  it('flags repeated PRs: the same author with the same title, ignoring capitals and spacing', () => {
    const a = item('closed', 'needs-work', { author: 'sam', title: 'Add  guide', ...fail() });
    const b = item('closed', 'needs-work', { author: 'sam', title: 'add guide', ...fail() });
    const c = item('merged', 'eligible', { author: 'sam', title: 'ADD GUIDE' });
    const other = item('closed', 'needs-work', { author: 'kim', title: 'add guide', ...fail() });
    const text = withDetails([a, b, c, other]);
    expect(text).toContain('## Repeated PRs');
    expect(text).toContain(`[#${a.number}](https://github.com/fastify/fastify/pull/${a.number}), [#${b.number}]`);
    expect(text).toContain('3 PRs');
    expect(text).toContain('(one of 3 PRs with the same author and title)');
    const held = text.split('\n').find((l) => l.startsWith(`- [#${other.number}]`)) ?? '';
    expect(held).not.toContain('same author and title');
  });

  it('lists the biggest repeated group first, treating author names without regard to capitals', () => {
    const x1 = item('closed', 'needs-work', { author: 'Sam', title: 'one', ...fail() });
    const x2 = item('closed', 'needs-work', { author: 'sam', title: 'one', ...fail() });
    const y = [1, 2, 3].map(() => item('closed', 'needs-work', { author: 'kim', title: 'two', ...fail() }));
    const text = withDetails([x1, x2, ...y]);
    const section = text.slice(text.indexOf('## Repeated PRs'));
    expect(section).toContain(`[#${x1.number}]`);
    expect(section.indexOf(`[#${y[0]?.number}]`)).toBeLessThan(section.indexOf(`[#${x1.number}]`));
  });

  it('says None for an empty list, and never lists excluded PRs', () => {
    const text = withDetails([item('merged', 'excluded', { excludedFor: 'bot', number: 31337 })]);
    expect(text).not.toContain('31337');
    expect(text.match(/\nNone\.\n/g)?.length).toBeGreaterThanOrEqual(5);
  });

  it('lists every PR, however many: the file is private, so there is no cap', () => {
    const text = withDetails(Array.from({ length: 60 }, () => item('merged', 'needs-work', fail())));
    expect(text.split('\n').filter((l) => l.startsWith('- [#')).length).toBe(60);
  });

  it('treats text an outsider wrote as text, as the public report does', () => {
    const text = withDetails([item('merged', 'needs-work', { title: '[click](http://evil.example) @maintainer <img src=x>', ...fail() })]);
    expect(text).not.toContain('[click](http://evil');
    expect(text).not.toContain('<img');
    expect(text).not.toContain('@maintainer');
  });
});
