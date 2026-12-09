import { known, unknownFact } from '@stackkora/engine';
import { describe, expect, it } from 'vitest';
import { classify, template } from '../src/classify.ts';
import { contractOf, rebuilt, sized } from './helpers.ts';

const contract = contractOf({ competing_pr: 'off', protected_paths: 'off' });

describe('template: reasons that differ only in details count together', () => {
  it('replaces quoted text, issue numbers and other numbers', () => {
    expect(template('Required check "run" failed. #12 is closed. 25 files.')).toBe('Required check "…" failed. #N is closed. N files.');
    expect(template('Changes "a\\"b" and "c"')).toBe('Changes "…" and "…"');
  });

  it('keeps the check names of required_checks, which come from the contract, with their digits', () => {
    expect(template('Required checks failed: "Lint: node-26", "test (22.x)" and 4 more. Fix #12.', 'required_checks')).toBe('Required checks failed: "Lint: node-26", "test (22.x)" and N more. Fix #N.');
    expect(template('The required check "ci/circleci: test_unit-1" was skipped.', 'required_checks')).toBe('The required check "ci/circleci: test_unit-1" was skipped.');
  });

  it('still hides who made an ignored status, even for required_checks', () => {
    expect(template('No status from a trusted creator yet for: "ci/a". Ignored statuses with that name from "some-bot[bot]" and 2 more. If checks never start, ask.', 'required_checks')).toBe(
      'No status from a trusted creator yet for: "ci/a". Ignored statuses with that name from "…". If checks never start, ask.',
    );
  });

  it('keeps quotes hidden for every other rule, whose quotes can hold file names or branch names', () => {
    for (const rule of ['tests_changed', 'protected_paths', 'size', 'accepted_issue', 'ai_disclosure', 'exemption', undefined]) {
      expect(template('Files "src/secret-name.ts" and "a/b" 12', rule)).toBe('Files "…" and "…" N');
    }
  });

  it('hides text an outsider wrote (it is always quoted)', () => {
    expect(template('This PR changes "../../etc/passwd [x](http://evil)"')).not.toContain('evil');
  });
});

describe('real check names in the reasons', () => {
  const needs = contractOf({ competing_pr: 'off', protected_paths: 'off', accepted_issue: 'off', required_checks: [{ name: 'Lint: node-*', app_id: 15368 }, { name: 'Test 22', app_id: 15368 }] });
  const run = (name: string, conclusion: 'success' | 'failure') => ({ id: Math.floor(Math.random() * 1e6), name, appId: 15368, headSha: 'a'.repeat(40), status: 'completed' as const, conclusion });

  it('a failed required check is counted under its own name, with the digits', () => {
    const j = classify('merged', rebuilt({ ci: known({ checkRuns: [run('Lint: node-26', 'failure'), run('Test 22', 'success')], workflowRuns: [] }) }), needs);
    expect(j.group).toBe('needs-work');
    expect(j.keys).toEqual([{ rule: 'required_checks', verdict: 'fail', text: 'Required check "Lint: node-*" failed. Fix the problem and push a new commit.' }]);
  });

  it('two different checks that failed are two different reasons', () => {
    const a = classify('merged', rebuilt({ ci: known({ checkRuns: [run('Lint: node-26', 'failure'), run('Test 22', 'success')], workflowRuns: [] }) }), needs);
    const b = classify('merged', rebuilt({ ci: known({ checkRuns: [run('Lint: node-26', 'success'), run('Test 22', 'failure')], workflowRuns: [] }) }), needs);
    expect(a.keys[0]?.text).not.toBe(b.keys[0]?.text);
  });

  it('a pending check is named too', () => {
    const j = classify('merged', rebuilt({ ci: known({ checkRuns: [run('Test 22', 'success')], workflowRuns: [] }) }), needs);
    expect(j.group).toBe('checking');
    expect(j.keys[0]?.text).toContain('"Lint: node-*"');
  });

  it('warnings keep quotes hidden: they come from rules that quote file names', () => {
    const w = contractOf({ competing_pr: 'off', protected_paths: 'off', accepted_issue: 'off', tests_changed: 'on' });
    const j = classify('merged', rebuilt({ changedFiles: known(['src/private-name.ts']), size: sized(1, 1, 0) }), w);
    expect(j.warnings.length).toBeGreaterThan(0);
    expect(j.warnings.map((x) => x.text).join(' ')).not.toContain('private-name');
  });
});

describe('which group a PR lands in', () => {
  it('keeps an excluded author out, with the reason', () => {
    const j = classify('merged', { kind: 'excluded', number: 3, reason: 'member' }, contract);
    expect(j).toMatchObject({ kind: 'merged', number: 3, group: 'excluded', excludedFor: 'member', keys: [] });
  });

  it('puts a draft in its own group', () => {
    expect(classify('closed', rebuilt({ draft: true }), contract).group).toBe('draft');
  });

  it('puts a PR whose base is not today\'s default branch in its own group, without judging it', () => {
    const j = classify('merged', rebuilt({ linkedIssues: known([]) }, { baseIsDefault: false }), contract);
    expect(j.group).toBe('other-base');
    expect(j.keys).toEqual([]);
  });

  it('is eligible when every rule passes', () => {
    expect(classify('merged', rebuilt(), contract)).toMatchObject({ group: 'eligible', reasons: [], missingData: false });
  });

  it('keeps the reasons of a warn-level rule as warnings, and the PR stays eligible', () => {
    const lenient = contractOf({ competing_pr: 'off', protected_paths: 'off', accepted_issue: { level: 'warn' } });
    const j = classify('merged', rebuilt({ linkedIssues: known([]) }), lenient);
    expect(j.group).toBe('eligible');
    expect(j.reasons).toEqual([]);
    expect(j.keys).toEqual([]);
    expect(j.warnings).toEqual([{ rule: 'accepted_issue', verdict: 'warn', text: 'This PR does not close any issue. Link an issue labelled "…" by writing "…" in the description.' }]);
    expect(classify('merged', rebuilt(), lenient).warnings).toEqual([]);
  });

  it('shows the warnings of a held PR too, apart from the reasons it is held', () => {
    const mixed = contractOf({ competing_pr: 'off', protected_paths: 'off', accepted_issue: { level: 'hold' }, size: { max_files: 1, level: 'warn' } });
    const j = classify('merged', rebuilt({ linkedIssues: known([]), size: sized(5, 1, 0) }), mixed);
    expect(j.group).toBe('needs-work');
    expect(j.keys.map((k) => k.rule)).toEqual(['accepted_issue']);
    expect(j.warnings.map((k) => k.rule)).toEqual(['size']);
  });

  it('is needs-work (a hold) when a rule fails, and counts the reason by rule', () => {
    const j = classify('merged', rebuilt({ linkedIssues: known([]) }), contract);
    expect(j.group).toBe('needs-work');
    expect(j.keys).toEqual([{ rule: 'accepted_issue', verdict: 'fail', text: expect.stringContaining('does not close any issue') }]);
  });

  it('still holds a PR that has a failure and something unknown', () => {
    const j = classify('merged', rebuilt({ linkedIssues: known([]), body: unknownFact('edited') }, {}), contractOf({ competing_pr: 'off', ai_disclosure: 'on' }));
    expect(j.group).toBe('needs-work');
  });

  it('is exempt by the merged-PR count, with the reason as a count key', () => {
    const j = classify('merged', rebuilt({ authorMergedPrs: known(3) }), contractOf({ competing_pr: 'off' }, { merged_prs: 2 }));
    expect(j.group).toBe('exempt');
    expect(j.missingData).toBe(false);
    expect(j.keys).toEqual([{ rule: 'exemption', verdict: 'exempt', text: 'The author has N merged pull requests here, so this pull request skips the rules and the queue.' }]);
  });

  it('is exempt by the exempt list', () => {
    const j = classify('merged', rebuilt(), contractOf({ competing_pr: 'off' }, { users: ['user-1'] }));
    expect(j.keys[0]?.text).toBe('The author is on the exempt list, so this pull request skips the rules and the queue.');
  });

  it('is maintainer-review (not a hold) when a protected file is changed', () => {
    const j = classify('merged', rebuilt({ changedFiles: known(['.github/workflows/ci.yml']) }), contractOf({ competing_pr: 'off', accepted_issue: 'off' }));
    expect(j.group).toBe('maintainer-review');
    expect(j.keys).toEqual([{ rule: 'protected_paths', verdict: 'maintainer-review', text: expect.stringContaining('waits for maintainer review') }]);
    expect(j.missingData).toBe(false);
  });

  it('keeps the author, for spotting repeated PRs', () => {
    expect(classify('merged', rebuilt(), contract).author).toBe('user-1');
    expect(classify('merged', { kind: 'excluded', number: 3, reason: 'bot' }, contract).author).toBeNull();
  });

  it('is approve-ci when GitHub held the CI', () => {
    const need = contractOf({ competing_pr: 'off', required_checks: [{ name: 'run', app_id: 15368 }] });
    const ci = known({ checkRuns: [], workflowRuns: [{ name: 'ci', headSha: 'a'.repeat(40), status: 'completed' as const, conclusion: 'action_required' as const }] });
    expect(classify('closed', rebuilt({ ci }), need).group).toBe('approve-ci');
  });

  it('is checking, with missing data, when CI is unknown', () => {
    const need = contractOf({ competing_pr: 'off', required_checks: [{ name: 'run', app_id: 15368 }] });
    const j = classify('merged', rebuilt({ ci: unknownFact('GitHub returned no CI results for the final commit.') }), need);
    expect(j).toMatchObject({ group: 'checking', missingData: true });
    expect(j.keys[0]).toMatchObject({ rule: 'required_checks', verdict: 'unknown' });
  });

  it('is checking, but not missing data, when a required check was skipped (project habit)', () => {
    const need = contractOf({ competing_pr: 'off', required_checks: [{ name: 'run', app_id: 15368 }] });
    const ci = known({ checkRuns: [{ id: 1, name: 'run', appId: 15368, headSha: 'a'.repeat(40), status: 'completed' as const, conclusion: 'skipped' as const }], workflowRuns: [] });
    const j = classify('merged', rebuilt({ ci }), need);
    expect(j).toMatchObject({ group: 'checking', missingData: false });
    expect(j.keys[0]).toMatchObject({ rule: 'required_checks', verdict: 'pending', text: expect.stringContaining('was skipped') });
  });

  it('is checking and missing data when an exemption cannot be read', () => {
    const j = classify('merged', rebuilt({ vouchedLogins: unknownFact('The vouched file is not rebuilt for past dates.') }), contractOf({ competing_pr: 'off' }, { vouched_file: 'VOUCHED' }));
    expect(j).toMatchObject({ group: 'checking', missingData: true });
    expect(j.keys[0]).toMatchObject({ rule: 'exemption', verdict: 'unknown' });
  });

  it('keeps the title and the kind', () => {
    expect(classify('closed', rebuilt({}, { title: 'Hello' }), contract)).toMatchObject({ kind: 'closed', title: 'Hello', number: 7 });
  });
});
