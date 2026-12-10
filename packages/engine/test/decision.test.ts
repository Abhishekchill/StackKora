import { describe, expect, test } from 'vitest';
import { evaluate, decide, OVERRIDE_LABEL, type Decision } from '../src/decision.ts';
import { known, unknownFact, type PullRequestFacts } from '../src/facts.ts';
import { RULE_NAMES, result, type RuleResult, type Verdict } from '../src/result.ts';
import { contractOf, goodFacts, makeFacts, sized } from './helpers.ts';

const SKIPS = 'so this pull request skips the rules and the queue.';
const fine = (overrides: Partial<PullRequestFacts> = {}, contract = contractOf()) => evaluate(contract, goodFacts(overrides));

describe('1. closed, merged and draft pull requests are not evaluated', () => {
  test.each([
    ['closed', 'This pull request is closed, so it is not evaluated.'],
    ['merged', 'This pull request is merged, so it is not evaluated.'],
  ] as const)('%s', (state, reason) => {
    expect(fine({ state })).toEqual({ status: 'not-evaluated', reasons: [reason], warnings: [], results: [] });
  });

  test('a draft', () => {
    expect(fine({ draft: true })).toEqual({
      status: 'not-evaluated',
      reasons: ['This is a draft pull request. It is evaluated when it is marked ready for review.'],
      warnings: [],
      results: [],
    });
  });

  test('this comes before exemptions: a draft or closed PR from a maintainer is still not evaluated', () => {
    const maintainer = { authorHasWriteAccess: known(true) };
    expect(fine({ draft: true, ...maintainer }).status).toBe('not-evaluated');
    expect(fine({ state: 'closed', ...maintainer, labels: [OVERRIDE_LABEL] }).status).toBe('not-evaluated');
  });

  test('closed wins over draft in what it says', () => {
    expect(fine({ state: 'closed', draft: true }).reasons[0]).toContain('closed');
  });
});

describe('2. exempt authors skip the rules and the queue', () => {
  const failing = { size: sized(999, 99999, 0), linkedIssues: known([]) };

  test('write access exempts', () => {
    expect(fine({ ...failing, authorHasWriteAccess: known(true) })).toEqual({
      status: 'exempt',
      reasons: [`The author has write access to this repository, ${SKIPS}`],
      warnings: [],
      results: [],
    });
  });

  test('no write access does not exempt: a role such as MEMBER is not enough on its own', () => {
    expect(fine({ authorHasWriteAccess: known(false) }).status).toBe('eligible');
    expect(fine({ ...failing, authorHasWriteAccess: known(false) }).status).toBe('needs-work');
  });

  test('the override label exempts, and its capitals do not matter', () => {
    expect(fine({ ...failing, labels: ['bug', OVERRIDE_LABEL] })).toEqual({
      status: 'exempt',
      reasons: [`A maintainer added the "intake/override" label, ${SKIPS}`],
      warnings: [],
      results: [],
    });
    expect(fine({ labels: ['Intake/Override'] }).status).toBe('exempt');
  });

  test.each(['override', 'intake/override-not', 'intake/ready', 'xintake/override'])('label %s is not the override', (label) => {
    expect(fine({ labels: [label] }).status).toBe('eligible');
  });

  describe('the exempt list', () => {
    const users = contractOf({ exempt: { users: ['Trusted-Dev', 'dependabot[bot]'] } });
    const by = (login: string, isBot = false) => ({ login, isBot });

    test('matches a login, whatever its capitals', () => {
      expect(fine({ ...failing, author: by('trusted-DEV') }, users)).toEqual({
        status: 'exempt',
        reasons: [`The author is on the exempt list, ${SKIPS}`],
        warnings: [],
        results: [],
      });
    });
    test('a name ending in [bot] matches only an account of type Bot', () => {
      expect(fine({ author: by('dependabot[bot]', true) }, users).status).toBe('exempt');
      expect(fine({ author: by('dependabot[bot]', false) }, users).status).toBe('eligible');
    });
    test('a different bot or user does not match', () => {
      expect(fine({ author: by('renovate[bot]', true) }, users).status).toBe('eligible');
      expect(fine({ author: by('someone-else') }, users).status).toBe('eligible');
    });
  });

  describe('merged pull requests', () => {
    const merged = contractOf({ exempt: { merged_prs: 2 } });
    const fromCount = (n: number) => fine({ authorMergedPrs: known(n) }, merged);

    test('at or above the threshold', () => {
      expect(fromCount(2)).toEqual({
        status: 'exempt',
        reasons: [`The author has 2 merged pull requests here, ${SKIPS}`],
        warnings: [],
        results: [],
      });
      expect(fromCount(9).status).toBe('exempt');
    });
    test('below it', () => {
      expect(fromCount(1).status).toBe('eligible');
      expect(fromCount(0).status).toBe('eligible');
    });
    test('with no threshold set, the count is ignored', () => {
      expect(fine({ authorMergedPrs: known(99) }).status).toBe('eligible');
    });
  });

  describe('the vouched file', () => {
    const vouched = contractOf({ exempt: { vouched_file: '.github/VOUCHED.td' } });
    test('lists the author, whatever the capitals', () => {
      expect(fine({ vouchedLogins: known(['NEWBIE']) }, vouched)).toEqual({
        status: 'exempt',
        reasons: [`The author is vouched for, ${SKIPS}`],
        warnings: [],
        results: [],
      });
    });
    test('does not list the author', () => {
      expect(fine({ vouchedLogins: known(['someone']) }, vouched).status).toBe('eligible');
    });
    test('a missing file is a known empty list: nobody is vouched, and the PR is judged normally', () => {
      expect(fine({ vouchedLogins: known([]) }, vouched).status).toBe('eligible');
    });
    test('is ignored when the contract names no file', () => {
      expect(fine({ vouchedLogins: known(['newbie']) }).status).toBe('eligible');
    });
  });

  test('when several apply, the most specific reason is given: override, collaborator, list, merged, vouched', () => {
    const all = contractOf({ exempt: { users: ['newbie'], merged_prs: 1, vouched_file: 'v' } });
    const everything = { labels: [OVERRIDE_LABEL], authorMergedPrs: known(5), vouchedLogins: known(['newbie']) };
    const writer = { authorHasWriteAccess: known(true) };
    expect(fine({ ...everything, ...writer }, all).reasons[0]).toContain('override');
    expect(fine({ ...everything, labels: [], ...writer }, all).reasons[0]).toContain('write access');
    expect(fine({ ...everything, labels: [] }, all).reasons[0]).toContain('exempt list');
    const noList = contractOf({ exempt: { merged_prs: 1, vouched_file: 'v' } });
    expect(fine({ ...everything, labels: [] }, noList).reasons[0]).toContain('merged pull requests');
    expect(fine({ ...everything, labels: [], authorMergedPrs: known(0) }, noList).reasons[0]).toContain('vouched');
  });

  describe('when it cannot be known whether the author is exempt', () => {
    const merged = contractOf({ exempt: { merged_prs: 2 } });
    const cannotCount = unknownFact("Could not count the author's merged pull requests.");

    test('the PR is "checking", and the contributor is not blamed', () => {
      expect(fine({ ...failing, authorMergedPrs: cannotCount }, merged)).toEqual({
        status: 'checking',
        reasons: ["Could not count the author's merged pull requests. This is not a problem with your pull request."],
        warnings: [],
        results: [],
      });
    });
    test('a known exemption still wins', () => {
      expect(fine({ authorMergedPrs: cannotCount, authorHasWriteAccess: known(true) }, merged).status).toBe('exempt');
    });
    test('an unknown that the contract does not use is ignored', () => {
      expect(fine({ authorMergedPrs: cannotCount, vouchedLogins: unknownFact('x') }).status).toBe('eligible');
    });
    test('unknown write access is "checking" too, with no contract setting needed', () => {
      const unknownAccess = unknownFact('Could not check whether the author has write access.');
      expect(fine({ ...failing, authorHasWriteAccess: unknownAccess })).toEqual({
        status: 'checking',
        reasons: ['Could not check whether the author has write access. This is not a problem with your pull request.'],
        warnings: [],
        results: [],
      });
    });
    test('any known exemption wins over unknown write access', () => {
      const unknownAccess = unknownFact('Could not check whether the author has write access.');
      expect(fine({ authorHasWriteAccess: unknownAccess, labels: [OVERRIDE_LABEL] }).status).toBe('exempt');
      expect(fine({ authorHasWriteAccess: unknownAccess }, contractOf({ exempt: { users: ['newbie'] } })).status).toBe('exempt');
    });
    test('both unknown: both are said', () => {
      const decision = fine(
        { authorHasWriteAccess: unknownFact('Access unknown.'), authorMergedPrs: unknownFact('Count unknown.') },
        merged,
      );
      expect(decision.reasons).toEqual([
        'Access unknown. This is not a problem with your pull request.',
        'Count unknown. This is not a problem with your pull request.',
      ]);
    });
    test('the vouched file can be the unknown one', () => {
      const vouched = contractOf({ exempt: { vouched_file: 'v' } });
      expect(fine({ vouchedLogins: unknownFact('Could not read the vouched file.') }, vouched).status).toBe('checking');
    });
  });
});

describe('3 to 6. the rules decide the status', () => {
  const needsTest = contractOf({ rules: { required_checks: ['test'] } });
  const noIssue = { linkedIssues: known([]) };
  const bigSize = { size: sized(99, 1, 0) };

  test('3. any fail is needs-work, listing every failing reason in rule order', () => {
    const decision = fine({ ...noIssue, ...bigSize });
    expect(decision.status).toBe('needs-work');
    expect(decision.reasons).toHaveLength(2);
    expect(decision.reasons).toEqual(decision.results.filter((r) => r.verdict === 'fail').map((r) => r.reason));
    expect(decision.results.map((r) => r.rule)).toEqual(RULE_NAMES.filter((r) => r !== 'tests_changed' && r !== 'ai_disclosure'));
    expect(decision.reasons[0]).toContain('does not close any issue');
    expect(decision.reasons[1]).toContain('limit is 20');
  });

  test('3. a fail wins over approve-ci, pending and unknown, which are not listed', () => {
    const decision = fine({ ...noIssue, size: unknownFact('unknown size') }, needsTest);
    expect(decision.status).toBe('needs-work');
    expect(decision.reasons).toHaveLength(1);
    expect(decision.reasons[0]).toContain('does not close any issue');
  });

  describe('3b. maintainer-review: a protected path is for a maintainer to decide', () => {
    const workflow = { changedFiles: known(['.github/workflows/x.yml']) };
    const held = { name: 'ci', headSha: 'sha-new', status: 'completed', conclusion: 'action_required' } as const;

    test('a protected file alone is maintainer-review, not needs-work, with the reason', () => {
      const decision = fine(workflow);
      expect(decision.status).toBe('maintainer-review');
      expect(decision.reasons).toEqual([expect.stringContaining('waits for maintainer review')]);
    });

    test('a failing rule comes first: the author fixes that, and maintainer-review is not listed yet', () => {
      const decision = fine({ ...workflow, ...noIssue });
      expect(decision.status).toBe('needs-work');
      expect(decision.reasons).toHaveLength(1);
    });

    test('it comes before approve-ci: nobody is asked to approve a run on a workflow change unseen', () => {
      const decision = fine({ ...workflow, ci: known({ checkRuns: [], workflowRuns: [held] }) }, needsTest);
      expect(decision.status).toBe('maintainer-review');
    });

    test('it comes before checking: a pending or unknown fact does not hide it', () => {
      expect(fine({ ...workflow, size: unknownFact('Size unknown.') }).status).toBe('maintainer-review');
    });

    test('but an unknown file list is checking, as the rule could not decide', () => {
      expect(fine({ changedFiles: unknownFact('Could not read the changed files.') }).status).toBe('checking');
    });

    test('it is not exempt-proof: an exempt author skips it like every rule', () => {
      expect(fine({ ...workflow, authorHasWriteAccess: known(true) }).status).toBe('exempt');
    });

    test('warnings are attached', () => {
      expect(fine({ ...workflow, otherPrs: known([{ number: 12, state: 'open', closes: [1] }]) }).warnings).toHaveLength(1);
    });
  });

  test('4. otherwise approve-ci, even when something else is unknown', () => {
    const held = { name: 'ci', headSha: 'sha-new', status: 'completed', conclusion: 'action_required' } as const;
    const decision = fine({ ci: known({ checkRuns: [], workflowRuns: [held] }), size: unknownFact('Could not read the size.') }, needsTest);
    expect(decision.status).toBe('approve-ci');
    expect(decision.reasons).toEqual([expect.stringContaining('holding this PR')]);
  });

  test('5. otherwise pending is "checking", with the reason', () => {
    const running = { id: 1, name: 'test', appId: 15368, headSha: 'sha-new', status: 'in_progress', conclusion: null } as const;
    expect(fine({ ci: known({ checkRuns: [running], workflowRuns: [] }) }, needsTest)).toMatchObject({
      status: 'checking',
      reasons: ['Still running: "test". Wait for the checks to finish.'],
    });
  });

  test('5. an unknown is "checking", never needs-work, and does not blame the contributor', () => {
    const decision = fine({ size: unknownFact('GitHub did not report the size.') });
    expect(decision.status).toBe('checking');
    expect(decision.reasons).toEqual(['GitHub did not report the size. This is not a problem with your pull request.']);
  });

  test('5. pending and unknown are both listed, in rule order', () => {
    const decision = fine({ size: unknownFact('Size unknown.'), ci: known({ checkRuns: [], workflowRuns: [] }) }, needsTest);
    expect(decision.status).toBe('checking');
    expect(decision.reasons).toHaveLength(2);
    expect(decision.reasons[0]).toContain('Size unknown.');
    expect(decision.reasons[1]).toContain('No result yet');
  });

  test('6. otherwise all pass: eligible with nothing to fix', () => {
    const decision = fine();
    expect(decision.status).toBe('eligible');
    expect(decision.reasons).toEqual([]);
    expect(decision.warnings).toEqual([]);
    expect(decision.results.every((r) => r.verdict === 'pass')).toBe(true);
  });

  test('6. a warning keeps it eligible and is attached', () => {
    const decision = fine({ otherPrs: known([{ number: 12, state: 'open', closes: [1] }]) });
    expect(decision.status).toBe('eligible');
    expect(decision.warnings).toEqual([expect.stringContaining('#12')]);
  });

  test('warnings are attached to the other evaluated statuses too', () => {
    const decision = fine({ ...noIssue, otherPrs: known([{ number: 12, state: 'open', closes: [1] }]) });
    expect(decision.status).toBe('needs-work');
    expect(decision.warnings).toEqual([]); // no issue, so nothing to compete for
    const competing = fine({ ...bigSize, otherPrs: known([{ number: 12, state: 'open', closes: [1] }]) });
    expect(competing.status).toBe('needs-work');
    expect(competing.warnings).toEqual([expect.stringContaining('#12')]);
  });

  test('the full result of every rule is kept, for the audit log', () => {
    expect(fine().results).toHaveLength(5); // the defaults: tests_changed and ai_disclosure are off
  });

  test('a rule that is switched off is not run', () => {
    const decision = fine({ ...noIssue, ...bigSize }, contractOf({ rules: { accepted_issue: 'off', size: 'off' } }));
    expect(decision.status).toBe('eligible');
    expect(decision.results.map((r) => r.rule)).toEqual(['protected_paths', 'required_checks', 'competing_pr']);
  });

  test('with every rule off, the PR is eligible', () => {
    const off = Object.fromEntries(RULE_NAMES.map((r) => [r, 'off']));
    expect(fine({}, contractOf({ rules: off }))).toEqual({ status: 'eligible', reasons: [], warnings: [], results: [] });
  });

  test('all seven rules can run', () => {
    const on = contractOf({ rules: { tests_changed: 'on', ai_disclosure: 'on', required_checks: 'on' } });
    expect(fine({ body: known('AI use: none'), changedFiles: known(['src/a.ts', 'src/a.test.ts']) }, on).results.map((r) => r.rule)).toEqual(RULE_NAMES);
  });
});

describe('observe and enforce give the same decision; only what is posted differs', () => {
  const held = { name: 'ci', headSha: 'sha-new', status: 'completed', conclusion: 'action_required' } as const;
  const scenarios: [string, Partial<PullRequestFacts>, Record<string, unknown>][] = [
    ['not evaluated', { draft: true }, {}],
    ['exempt', { labels: [OVERRIDE_LABEL] }, {}],
    ['needs-work', { linkedIssues: known([]) }, {}],
    ['approve-ci', { ci: known({ checkRuns: [], workflowRuns: [held] }) }, { rules: { required_checks: ['test'] } }],
    ['checking', { size: unknownFact('Size unknown.') }, {}],
    ['eligible', {}, {}],
  ];
  test.each(scenarios)('%s', (_name, facts, extra) => {
    const observe = evaluate(contractOf({ ...extra, mode: 'observe' }), goodFacts(facts));
    const enforce = evaluate(contractOf({ ...extra, mode: 'enforce' }), goodFacts(facts));
    expect(observe).toEqual(enforce);
  });
});

describe('decide: every combination of three verdicts', () => {
  const verdicts: Verdict[] = ['pass', 'warn', 'fail', 'unknown', 'pending', 'approve-ci'];
  const names = ['accepted_issue', 'size', 'protected_paths'] as const;
  const combos = verdicts.flatMap((a) => verdicts.flatMap((b) => verdicts.map((c) => [a, b, c] as const)));
  const build = (combo: readonly Verdict[]): RuleResult[] => combo.map((v, i) => result(names[i] as (typeof names)[number], v, `${names[i]} is ${v}`));
  const expected = (combo: readonly Verdict[]): Decision['status'] =>
    combo.includes('fail') ? 'needs-work'
      : combo.includes('approve-ci') ? 'approve-ci'
      : combo.includes('pending') || combo.includes('unknown') ? 'checking'
      : 'eligible';

  test.each(combos)('%s, %s, %s', (...combo) => {
    const decision = decide(build(combo));
    expect(decision.status).toBe(expected(combo));
    // The three rules that matter most, as invariants:
    if (decision.status === 'eligible') expect(combo.every((v) => v === 'pass' || v === 'warn')).toBe(true);
    if (!combo.includes('fail')) expect(decision.status).not.toBe('needs-work'); // never blame without a failure
    expect(decision.warnings).toHaveLength(combo.filter((v) => v === 'warn').length);
  });

  test('reasons list exactly what the status is about', () => {
    expect(decide(build(['fail', 'fail', 'pass'])).reasons).toEqual(['accepted_issue is fail', 'size is fail']);
    expect(decide(build(['approve-ci', 'pending', 'unknown'])).reasons).toEqual(['accepted_issue is approve-ci']);
    expect(decide(build(['pending', 'pass', 'unknown'])).reasons).toEqual([
      'accepted_issue is pending',
      'protected_paths is unknown This is not a problem with your pull request.',
    ]);
  });
});

test('an unknown fact in an exemption never gives needs-work', () => {
  const merged = contractOf({ exempt: { merged_prs: 2 } });
  const decision = evaluate(merged, makeFacts({ authorMergedPrs: unknownFact('x') }));
  expect(decision.status).not.toBe('needs-work');
});

// A webhook delivery can be replayed (the signature does not cover X-GitHub-Delivery), so every job runs
// again with the same inputs. Evaluating is a pure function: same inputs, same result, inputs untouched.
describe('evaluating the same pull request twice', () => {
  test('gives the same decision and does not change its inputs', () => {
    const contract = contractOf({ exempt: { merged_prs: 2 } });
    const facts = goodFacts({ authorMergedPrs: unknownFact('x') });
    const before = JSON.stringify({ contract, facts });
    const first = evaluate(contract, facts);
    const second = evaluate(contract, facts);
    expect(second).toEqual(first);
    expect(JSON.stringify({ contract, facts })).toBe(before);
  });
});
