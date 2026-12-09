import { describe, expect, test } from 'vitest';
import { diagnose, versionedPattern, type DoctorPr, type DoctorRun, type DoctorStatus, type Finding } from '../src/doctor.ts';
import { parseContract } from '../src/contract.ts';

function contractOf(rules: Record<string, unknown> = {}, exempt: Record<string, unknown> = {}) {
  const parsed = parseContract({ version: 1, rules, exempt });
  if (!parsed.ok) throw new Error(parsed.errors.join('; '));
  return parsed.contract;
}

const GHA = 15368;
let nextId = 1;
const run = (name: string, conclusion: string | null = 'success', appId = GHA): DoctorRun => ({ id: nextId++, name, appId, completed: conclusion !== null, conclusion });
const status = (context: string, login = 'a-user', isBot = false): DoctorStatus => ({ context, creator: { login, isBot } });
const pr = (number: number, runs: DoctorRun[] = [], statuses: DoctorStatus[] = [], files: string[] | null = ['src/a.ts']): DoctorPr => ({ number, files, runs, statuses });
const many = (n: number, make: (i: number) => DoctorPr) => Array.from({ length: n }, (_, i) => make(i + 1));

const checks = (list: unknown[], extra: Record<string, unknown> = {}) => contractOf({ accepted_issue: 'off', size: 'off', protected_paths: 'off', required_checks: { checks: list, ...extra } });
const base = { labels: [] as string[], repoFiles: ['src/a.ts'] as string[] | null };

const find = (findings: Finding[], area: Finding['area'], level?: Finding['level']) => findings.filter((f) => f.area === area && (level === undefined || f.level === level));

describe('required checks: a check run', () => {
  test('seen with the right name and app is ok', () => {
    const f = diagnose({ ...base, contract: checks(['Lint']), prs: many(5, () => pr(1, [run('Lint')])) });
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ area: 'checks', level: 'ok' });
    expect(f[0]?.message).toContain('5 of 5');
  });

  test('a status with that name is a problem and the fix writes it as a status', () => {
    const f = diagnose({ ...base, contract: checks([{ name: 'ha-bot', app_id: 97978 }]), prs: many(4, () => pr(1, [run('Build')], [status('ha-bot', 'home-assistant[bot]', true)])) });
    const [one] = find(f, 'checks', 'problem');
    expect(one?.message).toContain('commit status');
    expect(one?.message).toContain('home-assistant[bot]');
    expect(one?.fix).toContain('{ name: "ha-bot", status: true, creators: ["home-assistant[bot]"] }');
  });

  test('the same name from another app is a problem and the fix names that app id', () => {
    const f = diagnose({ ...base, contract: checks(['Lint']), prs: many(3, () => pr(1, [run('Lint', 'success', 777)])) });
    const [one] = find(f, 'checks', 'problem');
    expect(one?.message).toContain('app 777');
    expect(one?.fix).toContain('{ name: "Lint", app_id: 777 }');
  });

  test('never seen is a problem, with a close name as the suggestion', () => {
    const f = diagnose({ ...base, contract: checks(['lint']), prs: many(3, () => pr(1, [run('Lint (node 22)'), run('Test')])) });
    const [one] = find(f, 'checks', 'problem');
    expect(one?.message).toContain('never seen');
    expect(one?.fix).toContain('Lint (node 22)');
  });

  test('a name of three letters is too short to be "contained in" another', () => {
    const [one] = find(diagnose({ ...base, contract: checks(['lin']), prs: many(3, () => pr(1, [run('Lint')])) }), 'checks', 'problem');
    expect(one?.fix).not.toContain('Lint');
  });

  test('a name that differs only in capitals or punctuation is suggested, however short', () => {
    const [one] = find(diagnose({ ...base, contract: checks(['CI']), prs: many(3, () => pr(1, [run('c.i')])) }), 'checks', 'problem');
    expect(one?.fix).toContain('"c.i"');
  });

  test('never seen with nothing similar still gives a fix', () => {
    const f = diagnose({ ...base, contract: checks(['Zzz']), prs: many(3, () => pr(1, [run('Test')])) });
    const [one] = find(f, 'checks', 'problem');
    expect(one?.fix).toMatch(/copy the name exactly/i);
  });

  test('a check on PRs with no CI data at all is unknown, not a problem', () => {
    const f = diagnose({ ...base, contract: checks(['Lint']), prs: many(5, () => pr(1)) });
    expect(find(f, 'checks', 'problem')).toHaveLength(0);
    const [one] = find(f, 'checks', 'unknown');
    expect(one?.message).toMatch(/any CI results/i);
  });

  test('PRs without CI data do not count against a check', () => {
    const prs = [...many(3, () => pr(1, [run('Lint')])), ...many(5, () => pr(2))];
    const f = diagnose({ ...base, contract: checks(['Lint']), prs });
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ level: 'ok' });
    expect(f[0]?.message).toContain('3 of 3');
  });

  test('a check with when_paths that no recent PR touched is unknown, not never-seen', () => {
    const contract = checks([{ name: 'Docs build', when_paths: ['docs/**'] }]);
    const f = diagnose({ ...base, contract, prs: many(4, () => pr(1, [run('Test')], [], ['src/a.ts'])) });
    expect(find(f, 'checks', 'problem')).toHaveLength(0);
    expect(find(f, 'checks', 'unknown')[0]?.message).toMatch(/touched/);
  });

  test('a check with when_paths is judged only on the PRs it applies to', () => {
    const contract = checks([{ name: 'Docs build', when_paths: ['docs/**'] }]);
    const prs = [pr(1, [run('Docs build')], [], ['docs/a.md']), pr(2, [run('Test')], [], ['src/a.ts']), pr(3, [run('Docs build')], [], ['docs/b.md'])];
    const f = diagnose({ ...base, repoFiles: ['docs/a.md', 'src/a.ts'], contract, prs });
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ level: 'ok' });
    expect(f[0]?.message).toContain('2 of 2');
  });

  test('the rule-level when_paths applies to every check without its own', () => {
    const contract = checks(['Docs build'], { when_paths: ['docs/**'] });
    const f = diagnose({ ...base, contract, prs: many(4, () => pr(1, [run('Test')], [], ['src/a.ts'])) });
    expect(find(f, 'checks', 'unknown')).toHaveLength(1);
  });

  test("a PR whose files are unknown counts as one the check applies to", () => {
    const contract = checks([{ name: 'Docs build', when_paths: ['docs/**'] }]);
    const f = diagnose({ ...base, contract, prs: many(3, () => pr(1, [run('Test')], [], null)) });
    expect(find(f, 'checks', 'problem')).toHaveLength(1);
  });
});

describe('required checks: skipped and sometimes missing', () => {
  test('often skipped: suggests allow_skipped, and when_paths when the paths separate them', () => {
    const prs = [
      ...many(4, (i) => pr(i, [run('Build')], [], ['src/a.ts'])),
      ...many(3, (i) => pr(10 + i, [run('Build', 'skipped')], [], ['docs/a.md'])),
    ];
    const f = diagnose({ ...base, contract: checks(['Build']), prs });
    const [one] = find(f, 'checks', 'problem');
    expect(one?.message).toContain('skipped on 3 of 7');
    expect(one?.fix).toContain('allow_skipped: true');
    expect(one?.fix).toContain('when_paths: ["src/**"]');
  });

  test('often skipped with paths that do not separate them: only allow_skipped', () => {
    const prs = [pr(1, [run('Build')], [], ['src/a.ts']), pr(2, [run('Build')], [], ['src/b.ts']), pr(3, [run('Build', 'skipped')], [], ['src/c.ts']), pr(4, [run('Build', 'skipped')], [], ['src/d.ts'])];
    const [one] = find(diagnose({ ...base, contract: checks(['Build']), prs }), 'checks', 'problem');
    expect(one?.fix).toContain('allow_skipped: true');
    expect(one?.fix).not.toContain('when_paths');
  });

  test('the latest run decides: an old skipped run that was re-run is not skipped', () => {
    const first = run('Build', 'skipped');
    const second = run('Build', 'success');
    const prs = many(4, (i) => pr(i, [first, second]));
    const f = diagnose({ ...base, contract: checks(['Build']), prs });
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ level: 'ok' });
  });

  test('skipped once among many is not "often"', () => {
    const prs = [...many(9, (i) => pr(i, [run('Build')])), pr(10, [run('Build', 'skipped')])];
    expect(find(diagnose({ ...base, contract: checks(['Build']), prs }), 'checks', 'problem')).toHaveLength(0);
  });

  test('exactly one quarter skipped, with two PRs, is "often"', () => {
    const prs = [...many(6, (i) => pr(i, [run('Build')])), pr(7, [run('Build', 'skipped')]), pr(8, [run('Build', 'skipped')])];
    expect(find(diagnose({ ...base, contract: checks(['Build']), prs }), 'checks', 'problem')).toHaveLength(1);
  });

  test('just under a quarter skipped is not "often"', () => {
    const prs = [...many(9, (i) => pr(i, [run('Build')])), pr(10, [run('Build', 'skipped')]), pr(11, [run('Build', 'skipped')])];
    expect(find(diagnose({ ...base, contract: checks(['Build']), prs }), 'checks', 'problem')).toHaveLength(0);
  });

  test('two skipped in nine (22%) is not "often"', () => {
    const prs = [...many(7, (i) => pr(i, [run('Build')])), pr(8, [run('Build', 'skipped')]), pr(9, [run('Build', 'skipped')])];
    expect(find(diagnose({ ...base, contract: checks(['Build']), prs }), 'checks', 'problem')).toHaveLength(0);
  });

  test('one skipped PR in two is not enough, whatever the share', () => {
    const prs = [pr(1, [run('Build')]), pr(2, [run('Build', 'skipped')])];
    expect(find(diagnose({ ...base, contract: checks(['Build']), prs }), 'checks', 'problem')).toHaveLength(0);
  });

  test('allow_skipped already on: skipped is fine', () => {
    const prs = many(6, (i) => pr(i, [run('Build', 'skipped')]));
    expect(find(diagnose({ ...base, contract: checks(['Build'], { allow_skipped: true }), prs }), 'checks', 'problem')).toHaveLength(0);
  });

  test('seen on only some PRs: suggests when_paths', () => {
    const prs = [
      ...many(3, (i) => pr(i, [run('Test'), run('Build')], [], ['src/a.ts'])),
      ...many(3, (i) => pr(10 + i, [run('Test')], [], ['docs/a.md'])),
    ];
    const [one] = find(diagnose({ ...base, contract: checks(['Build']), prs }), 'checks', 'problem');
    expect(one?.message).toContain('3 of 6');
    expect(one?.fix).toContain('when_paths: ["src/**"]');
  });

  test('a check missing on one PR in six is not "often"', () => {
    const prs = [...many(5, (i) => pr(i, [run('Build')])), pr(6, [run('Test')])];
    expect(find(diagnose({ ...base, contract: checks(['Build']), prs }), 'checks', 'problem')).toHaveLength(0);
  });

  test('a PR whose files are unknown is left out of the path suggestion', () => {
    const prs = [
      ...many(3, (i) => pr(i, [run('Build', 'skipped')], [], null)),
      pr(10, [run('Build')], [], ['src/a.ts']),
      pr(11, [run('Build')], [], ['src/b.ts']),
    ];
    const [one] = find(diagnose({ ...base, contract: checks(['Build']), prs }), 'checks', 'problem');
    expect(one?.message).toContain('skipped on 3 of 5');
    expect(one?.fix).toContain('allow_skipped: true');
    expect(one?.fix).not.toContain('when_paths');
  });

  test('PRs where the check ran that changed no files give no path suggestion', () => {
    const prs = [pr(1, [run('Build')], [], []), pr(2, [run('Build', 'skipped')], [], ['docs/a.md']), pr(3, [run('Build', 'skipped')], [], ['docs/b.md'])];
    const [one] = find(diagnose({ ...base, contract: checks(['Build']), prs }), 'checks', 'problem');
    expect(one?.fix).not.toContain('when_paths');
  });

  test('more than five path patterns are not suggested', () => {
    const files = ['a/x.ts', 'b/x.ts', 'c/x.ts', 'd/x.ts', 'e/x.ts', 'f/x.ts'];
    const prs = [...files.map((f, i) => pr(i, [run('Build')], [], [f])), pr(20, [run('Build', 'skipped')], [], ['z/x.ts']), pr(21, [run('Build', 'skipped')], [], ['z/y.ts'])];
    const [one] = find(diagnose({ ...base, contract: checks(['Build']), prs }), 'checks', 'problem');
    expect(one?.fix).not.toContain('when_paths');
  });

  test('five path patterns are suggested', () => {
    const files = ['a/x.ts', 'b/x.ts', 'c/x.ts', 'd/x.ts', 'e/x.ts'];
    const prs = [...files.map((f, i) => pr(i, [run('Build')], [], [f])), pr(20, [run('Build', 'skipped')], [], ['z/x.ts']), pr(21, [run('Build', 'skipped')], [], ['z/y.ts'])];
    const [one] = find(diagnose({ ...base, contract: checks(['Build']), prs }), 'checks', 'problem');
    expect(one?.fix).toContain('when_paths: ["a/**", "b/**", "c/**", "d/**", "e/**"]');
  });

  test('a suggestion that would not cover a PR where the check ran is dropped', () => {
    // The check ran on a PR that touched only a folder the skipped PRs also touched.
    const prs = [pr(1, [run('Build')], [], ['shared/a.ts']), pr(2, [run('Build')], [], ['src/a.ts']), pr(3, [run('Build', 'skipped')], [], ['shared/b.ts']), pr(4, [run('Build', 'skipped')], [], ['shared/c.ts'])];
    const [one] = find(diagnose({ ...base, contract: checks(['Build']), prs }), 'checks', 'problem');
    expect(one?.fix).not.toContain('when_paths');
  });
});

describe('required checks: a commit status', () => {
  const statusCheck = (extra: Record<string, unknown> = {}) => checks([{ name: 'ci/circle', status: true, ...extra }]);

  test('seen from a user account is ok', () => {
    const f = diagnose({ ...base, contract: statusCheck(), prs: many(4, () => pr(1, [], [status('ci/circle', 'maintainer')])) });
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ level: 'ok' });
  });

  test('seen only from a bot, with no creators: a problem and the fix lists the bot', () => {
    const f = diagnose({ ...base, contract: statusCheck(), prs: many(4, () => pr(1, [], [status('ci/circle', 'ci-app[bot]', true)])) });
    const [one] = find(f, 'checks', 'problem');
    expect(one?.message).toContain('Bot');
    expect(one?.fix).toContain('creators: ["ci-app[bot]"]');
  });

  test('creators listed but nobody on the list made it: a problem naming who did', () => {
    const f = diagnose({ ...base, contract: statusCheck({ creators: ['someone-else'] }), prs: many(4, () => pr(1, [], [status('ci/circle', 'real-bot[bot]', true)])) });
    const [one] = find(f, 'checks', 'problem');
    expect(one?.message).toContain('real-bot[bot]');
    expect(one?.fix).toContain('"real-bot[bot]"');
  });

  test('creators listed, capitals differ: ok', () => {
    const f = diagnose({ ...base, contract: statusCheck({ creators: ['Real-Bot[bot]'] }), prs: many(4, () => pr(1, [], [status('ci/circle', 'real-bot[bot]', true)])) });
    expect(f[0]).toMatchObject({ level: 'ok' });
  });

  test('a check run with that name is a problem and the fix writes it as a check run', () => {
    const f = diagnose({ ...base, contract: statusCheck(), prs: many(4, () => pr(1, [run('ci/circle', 'success', 4242)])) });
    const [one] = find(f, 'checks', 'problem');
    expect(one?.message).toContain('check run');
    expect(one?.fix).toContain('{ name: "ci/circle", app_id: 4242 }');
  });

  test('a creator login that does not look like a login is never put into a fix', () => {
    const f = diagnose({ ...base, contract: statusCheck(), prs: many(4, () => pr(1, [], [status('ci/circle', 'bad login\u001b[2J', true)])) });
    const [one] = find(f, 'checks', 'problem');
    expect(one?.fix).not.toContain('\u001b');
    expect(one?.fix).not.toContain('creators: [');
  });

  test('never seen is a problem', () => {
    const f = diagnose({ ...base, contract: statusCheck(), prs: many(4, () => pr(1, [run('Test')], [status('other')])) });
    expect(find(f, 'checks', 'problem')[0]?.message).toContain('never seen');
  });

  test('a deleted creator is not trusted', () => {
    const f = diagnose({ ...base, contract: statusCheck(), prs: many(3, () => pr(1, [], [{ context: 'ci/circle', creator: null }])) });
    expect(find(f, 'checks', 'problem')).toHaveLength(1);
  });

  test('a user sometimes and a bot other times is ok when any trusted one exists', () => {
    const f = diagnose({ ...base, contract: statusCheck(), prs: [pr(1, [], [status('ci/circle', 'maintainer')]), pr(2, [], [status('ci/circle', 'x[bot]', true)])] });
    expect(f[0]).toMatchObject({ level: 'ok' });
  });
});

describe('required checks: nothing to read', () => {
  test('a contract with no required checks has nothing to report', () => {
    const f = diagnose({ ...base, contract: contractOf({ accepted_issue: 'off', size: 'off', protected_paths: 'off' }), prs: [] });
    expect(f).toEqual([]);
  });

  test('required_checks off reports nothing', () => {
    const f = diagnose({ ...base, contract: contractOf({ accepted_issue: 'off', size: 'off', protected_paths: 'off', required_checks: 'off' }), prs: many(3, () => pr(1, [run('x')])) });
    expect(f).toEqual([]);
  });

  test('checks required but no PR to look at: one unknown finding', () => {
    const f = diagnose({ ...base, contract: checks(['Lint', 'Test']), prs: [] });
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ area: 'checks', level: 'unknown' });
  });
});

describe('labels', () => {
  const labelled = (label: string, labels: string[] | null) =>
    diagnose({ contract: contractOf({ accepted_issue: { label }, size: 'off', protected_paths: 'off' }), prs: [], labels, repoFiles: [] });

  test('a label that exists (any capitals) is ok', () => {
    const f = labelled('Accepted', ['accepted', 'bug']);
    expect(find(f, 'labels')).toEqual([expect.objectContaining({ level: 'ok' })]);
  });

  test('a label that does not exist is a problem, with a close one suggested', () => {
    const [one] = find(labelled('accepted', ['Accepted PR', 'bug']), 'labels', 'problem');
    expect(one?.message).toContain('"accepted"');
    expect(one?.fix).toContain('Accepted PR');
  });

  test('a label that does not exist and nothing close: the fix is to create it', () => {
    const [one] = find(labelled('accepted', ['bug']), 'labels', 'problem');
    expect(one?.fix).toMatch(/create/i);
  });

  test('labels that could not be read in full are unknown', () => {
    expect(find(labelled('accepted', null), 'labels', 'unknown')).toHaveLength(1);
    expect(find(labelled('accepted', null), 'labels', 'problem')).toHaveLength(0);
  });

  test('accepted_issue off: no label finding', () => {
    expect(find(diagnose({ contract: contractOf({ accepted_issue: 'off', size: 'off', protected_paths: 'off' }), prs: [], labels: [], repoFiles: [] }), 'labels')).toEqual([]);
  });
});

describe('paths', () => {
  const pathsOf = (rules: Record<string, unknown>, repoFiles: string[] | null, exempt: Record<string, unknown> = {}) =>
    diagnose({ contract: contractOf({ accepted_issue: 'off', size: 'off', protected_paths: 'off', ...rules }, exempt), prs: [], labels: [], repoFiles });
  const files = ['src/a.ts', 'src/b.ts', 'test/a.test.ts', 'README.md', '.github/workflows/ci.yml'];

  test('a pattern that matches a file is fine and says nothing', () => {
    expect(find(pathsOf({ protected_paths: ['src/**'] }, files), 'paths')).toEqual([]);
  });

  test('a pattern that matches nothing is a problem, naming the setting, with the top-level names', () => {
    const [one] = find(pathsOf({ protected_paths: ['lib/**'] }, files), 'paths', 'problem');
    expect(one?.where).toBe('rules.protected_paths');
    expect(one?.message).toContain('"lib/**"');
    expect(one?.fix).toContain('"src"');
    expect(one?.fix).not.toContain('src/a.ts');
    expect(one?.fix).toContain('".github", "README.md", "src", "test"');
  });

  test('every place a pattern can be written is checked', () => {
    const f = pathsOf(
      {
        size: { ignore: ['nope1/**'] },
        tests_changed: { test_paths: ['nope2/**'], ignore_paths: ['nope3/**'], source_paths: ['nope4/**'] },
        accepted_issue: { required_when: { paths: ['nope5/**'] } },
        required_checks: { when_paths: ['nope6/**'], checks: [{ name: 'X', when_paths: ['nope7/**'] }] },
      },
      files,
    );
    expect(find(f, 'paths', 'problem').map((p) => p.where)).toEqual([
      'rules.accepted_issue.required_when.paths',
      'rules.size.ignore',
      'rules.required_checks.when_paths',
      'rules.required_checks.checks[0].when_paths',
      'rules.tests_changed.test_paths',
      'rules.tests_changed.ignore_paths',
      'rules.tests_changed.source_paths',
    ]);
  });

  test('a rule that is off is not checked', () => {
    expect(find(pathsOf({ protected_paths: 'off', size: 'off' }, files), 'paths')).toEqual([]);
  });

  test('patterns the contract did not write (the defaults) are not reported', () => {
    expect(find(pathsOf({ size: 'on', tests_changed: 'on' }, ['src/a.ts']), 'paths')).toEqual([]);
  });

  test('a pattern the contract wrote that equals a default is not reported either', () => {
    expect(find(pathsOf({ protected_paths: ['.github/workflows/**'] }, ['src/a.ts']), 'paths')).toEqual([]);
  });

  test('a vouched file that is not in the repository is a problem', () => {
    const [one] = find(pathsOf({}, files, { vouched_file: '.github/VOUCHED.td' }), 'paths', 'problem');
    expect(one?.where).toBe('exempt.vouched_file');
    expect(one?.fix).toMatch(/create/i);
  });

  test('a vouched file that exists is fine', () => {
    expect(find(pathsOf({}, [...files, '.github/VOUCHED.td'], { vouched_file: '.github/VOUCHED.td' }), 'paths')).toEqual([]);
  });

  test('a repository whose files could not be listed in full is unknown, once', () => {
    const f = pathsOf({ protected_paths: ['lib/**', 'x/**'] }, null);
    expect(find(f, 'paths', 'problem')).toHaveLength(0);
    expect(find(f, 'paths', 'unknown')).toHaveLength(1);
  });

  test('no patterns written and the file list unknown: nothing to say', () => {
    expect(find(pathsOf({}, null), 'paths')).toEqual([]);
  });

  test('a pattern is matched without regard to capitals, as the rules do', () => {
    expect(find(pathsOf({ protected_paths: ['SRC/**'] }, files), 'paths')).toEqual([]);
  });

  test('top-level names are limited, so a huge repo does not flood the screen', () => {
    const twenty = Array.from({ length: 20 }, (_, i) => `dir${i}/f.ts`);
    const [one] = find(pathsOf({ protected_paths: ['lib/**'] }, twenty), 'paths', 'problem');
    expect(one?.fix).toContain('and 8 more');
  });
});

describe('text from GitHub in findings', () => {
  test('check names written by outsiders are escaped and clipped', () => {
    const evil = `Lint\u001b[31m\nX${'y'.repeat(100)}`;
    const f = diagnose({ ...base, contract: checks(['lint']), prs: many(3, () => pr(1, [run(evil)])) });
    const text = f.map((x) => `${x.message} ${x.fix ?? ''}`).join('\n');
    expect(text).not.toContain('\u001b');
    expect(text).not.toContain('\nX');
    expect(text).not.toContain('y'.repeat(60));
  });

  test('a label name with control characters is escaped', () => {
    const f = diagnose({ contract: contractOf({ accepted_issue: { label: 'accepted' }, size: 'off', protected_paths: 'off' }), prs: [], labels: ['accepted\u001b[2J pr'], repoFiles: [] });
    expect(f.map((x) => `${x.message} ${x.fix ?? ''}`).join('\n')).not.toContain('\u001b');
  });
});

describe('check names with *', () => {
  test('a pattern is matched against the names seen: ok when a run fits', () => {
    const f = diagnose({ ...base, contract: checks(['Lint: node-*']), prs: many(4, () => pr(1, [run('Lint: node-26')])) });
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ level: 'ok' });
    expect(f[0]?.message).toContain('4 of 4');
  });

  test('a pattern that fits nothing is never seen', () => {
    const f = diagnose({ ...base, contract: checks(['Lint: node-*']), prs: many(4, () => pr(1, [run('Build')])) });
    expect(find(f, 'checks', 'problem')[0]?.message).toContain('never seen');
  });

  test('a pattern that fits a commit status is told apart from a check run', () => {
    const f = diagnose({ ...base, contract: checks([{ name: 'ci/*', app_id: 77 }]), prs: many(3, () => pr(1, [run('Build')], [status('ci/a', 'bot[bot]', true)])) });
    const [one] = find(f, 'checks', 'problem');
    expect(one?.message).toContain('commit status');
    expect(one?.fix).toContain('{ name: "ci/*", status: true, creators: ["bot[bot]"] }');
  });

  test('a status pattern is ok when a trusted status fits', () => {
    const f = diagnose({ ...base, contract: checks([{ name: 'ci/*', status: true }]), prs: many(3, () => pr(1, [], [status('ci/a', 'maintainer')])) });
    expect(f[0]).toMatchObject({ level: 'ok' });
  });

  test('a pattern from another app is a wrong app id', () => {
    const f = diagnose({ ...base, contract: checks(['Lint: *']), prs: many(3, () => pr(1, [run('Lint: x', 'success', 777)])) });
    expect(find(f, 'checks', 'problem')[0]?.fix).toContain('app_id: 777');
  });

  test('a pattern skipped on some of the names counts as skipped on that PR', () => {
    const prs = [
      ...many(4, (i) => pr(i, [run('Build 22'), run('Build 24')], [], ['src/a.ts'])),
      ...many(3, (i) => pr(10 + i, [run('Build 22'), run('Build 24', 'skipped')], [], ['docs/a.md'])),
    ];
    const [one] = find(diagnose({ ...base, contract: checks(['Build *']), prs }), 'checks', 'problem');
    expect(one?.message).toContain('skipped on 3 of 7');
  });
});

describe('versionedPattern', () => {
  test.each([
    ['Lint: node-26, ubuntu-latest', 'Lint: node-*, ubuntu-latest'],
    ['test-unit (24, ubuntu-latest)', 'test-unit (*, ubuntu-latest)'],
    ['test-dev (ubuntu-24.04, 22.x)', 'test-dev (ubuntu-*, *)'],
    ['python3.12 tests', 'python* tests'],
    ['Node 20', 'Node *'],
    ['node20', 'node*'],
    ['Build 1 and 2', 'Build * and *'],
    ['go1.22.3', 'go*'],
    ['v2', 'v*'],
    ['Shard 12', 'Shard *'],
    ['v1.xray', 'v*.xray'], // ".x" is a version only when no letter follows it
    ['Test 1a2', 'Test *a*'], // a version dot needs a dot: "1a2" is two numbers
  ])('%s becomes %s', (name, expected) => {
    expect(versionedPattern(name)).toBe(expected);
  });

  test.each(['Lint', 'Check hassfest', 'test_e2e_website', 'i18n check', 'k8s deploy', 'Lint: node-*', 'ci/circleci: test_*', 'Test 22 *', ''])('%j is not versioned', (name) => {
    expect(versionedPattern(name)).toBeNull();
  });

  test('a version in the middle of a word is left alone, one at its end is not', () => {
    expect(versionedPattern('a1b')).toBeNull();
    expect(versionedPattern('ab1')).toBe('ab*');
    expect(versionedPattern('1ab')).toBe('*ab');
  });

  test('digits followed by .x and a trailing dot', () => {
    expect(versionedPattern('Node 22.x')).toBe('Node *');
    expect(versionedPattern('Node 22. Next')).toBe('Node *. Next');
    expect(versionedPattern('3.x.y 4')).toBe('*.y *');
  });
});

describe('a check name that looks versioned', () => {
  const versioned = (name: string, runs: DoctorRun[]) => diagnose({ ...base, contract: checks([name]), prs: many(4, () => pr(1, runs)) });

  test('is advice even when it matches today: the name will change with the next upgrade', () => {
    const f = versioned('Lint: node-26', [run('Lint: node-26')]);
    expect(f.map((x) => x.level)).toEqual(['ok', 'advice']);
    const advice = f[1];
    expect(advice?.area).toBe('checks');
    expect(advice?.message).toContain('looks versioned');
    expect(advice?.fix).toContain('"Lint: node-*"');
    expect(advice?.fix).toContain('matches any run of characters');
  });

  test('says so when other versions of the same name were seen', () => {
    const f = diagnose({ ...base, contract: checks(['Lint: node-24']), prs: [pr(1, [run('Lint: node-24')]), pr(2, [run('Lint: node-26')]), pr(3, [run('Lint: node-26')])] });
    const advice = find(f, 'checks', 'advice')[0];
    expect(advice?.message).toContain('"Lint: node-26"');
    expect(advice?.message).toMatch(/Also seen as/);
  });

  test('without other versions seen, it does not claim any', () => {
    const advice = find(versioned('Lint: node-26', [run('Lint: node-26')]), 'checks', 'advice')[0];
    expect(advice?.message).not.toMatch(/Also seen/);
  });

  test('a name that already has * gets no advice', () => {
    expect(find(versioned('Lint: node-*', [run('Lint: node-26')]), 'checks', 'advice')).toEqual([]);
  });

  test('a name with no version gets no advice', () => {
    expect(find(versioned('Lint', [run('Lint')]), 'checks', 'advice')).toEqual([]);
  });

  test('is given even when the check was never seen, next to the problem', () => {
    const f = versioned('Lint: node-26', [run('Test')]);
    expect(f.map((x) => x.level)).toEqual(['problem', 'advice']);
  });

  test('applies to a commit status too', () => {
    const f = diagnose({ ...base, contract: checks([{ name: 'ci/py3.12', status: true }]), prs: many(3, () => pr(1, [], [status('ci/py3.12', 'maintainer')])) });
    expect(find(f, 'checks', 'advice')[0]?.fix).toContain('"ci/py*"');
  });

  test('is advice, which is not a problem: the other findings are unchanged', () => {
    const f = versioned('Lint: node-26', [run('Lint: node-26')]);
    expect(find(f, 'checks', 'problem')).toEqual([]);
  });

  test('the suggested name is only ever built from the contract name, not from GitHub text', () => {
    const f = diagnose({ ...base, contract: checks(['Lint: node-24']), prs: many(3, () => pr(1, [run('Lint: node-24'), run('Lint: node-9\u001b[2J')])) });
    expect(f.map((x) => `${x.message} ${x.fix ?? ''}`).join('\n')).not.toContain('\u001b');
  });
});
