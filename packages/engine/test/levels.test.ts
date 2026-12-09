import { describe, expect, test } from 'vitest';
import { parseContract } from '../src/contract.ts';
import { evaluate } from '../src/decision.ts';
import { known, unknownFact } from '../src/facts.ts';
import { contractOf, makeFacts, sized } from './helpers.ts';

const parse = (rules: unknown) => parseContract({ version: 1, rules });
const levelsOf = (rules: unknown) => {
  const parsed = parse(rules);
  if (!parsed.ok) throw new Error(parsed.errors.join('; '));
  return parsed.contract.levels;
};
const errorsOf = (rules: unknown) => {
  const parsed = parse(rules);
  return parsed.ok ? [] : parsed.errors;
};

describe('level in the contract', () => {
  test('every rule holds by default, except tests_changed, which warns; competing_pr only warns', () => {
    expect(levelsOf({})).toEqual({
      accepted_issue: 'hold',
      size: 'hold',
      protected_paths: 'hold',
      required_checks: 'hold',
      tests_changed: 'warn',
      ai_disclosure: 'hold',
      competing_pr: 'warn',
    });
  });

  test('level is set inside a rule\'s settings, and is not left in them', () => {
    const parsed = parse({ size: { max_files: 5, level: 'warn' }, accepted_issue: { label: 'ok', level: 'warn' } });
    if (!parsed.ok) throw new Error(parsed.errors.join('; '));
    expect(parsed.contract.levels.size).toBe('warn');
    expect(parsed.contract.levels.accepted_issue).toBe('warn');
    expect(parsed.contract.rules.size).toEqual({ max_files: 5, max_lines: 600, ignore: parsed.contract.rules.size?.ignore });
    expect(parsed.contract.rules.accepted_issue).toEqual({ label: 'ok', required_when: null });
  });

  test('level alone is enough, and keeps every other default', () => {
    const parsed = parse({ size: { level: 'warn' }, tests_changed: { level: 'hold' }, ai_disclosure: { level: 'warn' } });
    if (!parsed.ok) throw new Error(parsed.errors.join('; '));
    expect(parsed.contract.rules.size?.max_lines).toBe(600);
    expect(parsed.contract.levels).toMatchObject({ size: 'warn', tests_changed: 'hold', ai_disclosure: 'warn' });
    expect(parsed.contract.rules.tests_changed).not.toBe(null);
    expect(parsed.contract.rules.ai_disclosure?.marker).toBe('AI use:');
  });

  test('tests_changed set to on, or given settings, still warns; level hold overrides it', () => {
    expect(levelsOf({ tests_changed: 'on' }).tests_changed).toBe('warn');
    expect(levelsOf({ tests_changed: { source_paths: ['lib/**'] } }).tests_changed).toBe('warn');
    expect(levelsOf({ tests_changed: { source_paths: ['lib/**'], level: 'hold' } }).tests_changed).toBe('hold');
  });

  test('protected_paths takes a list, or "paths" and "level"', () => {
    const list = parse({ protected_paths: ['a/**'] });
    if (!list.ok) throw new Error('x');
    expect(list.contract.rules.protected_paths).toEqual(['a/**']);
    expect(list.contract.levels.protected_paths).toBe('hold');
    const full = parse({ protected_paths: { paths: ['a/**', 'b/**'], level: 'warn' } });
    if (!full.ok) throw new Error(full.errors.join('; '));
    expect(full.contract.rules.protected_paths).toEqual(['a/**', 'b/**']);
    expect(full.contract.levels.protected_paths).toBe('warn');
    const onlyLevel = parse({ protected_paths: { level: 'warn' } });
    if (!onlyLevel.ok) throw new Error('y');
    expect(onlyLevel.contract.rules.protected_paths).toEqual(['.github/workflows/**']);
    expect(onlyLevel.contract.levels.protected_paths).toBe('warn');
  });

  test('required_checks takes a level next to its checks, and a plain list holds', () => {
    const parsed = parse({ required_checks: { checks: ['test'], level: 'warn' } });
    if (!parsed.ok) throw new Error(parsed.errors.join('; '));
    expect(parsed.contract.levels.required_checks).toBe('warn');
    expect(parsed.contract.rules.required_checks?.checks).toHaveLength(1);
    expect(levelsOf({ required_checks: ['test'] }).required_checks).toBe('hold');
  });

  test('a bad level is an error, saying where', () => {
    expect(errorsOf({ size: { level: 'soft' } })).toEqual(['rules.size.level: must be "hold" or "warn".']);
    expect(errorsOf({ protected_paths: { paths: ['a/**'], level: 3 } })).toEqual(['rules.protected_paths.level: must be "hold" or "warn".']);
    expect(errorsOf({ tests_changed: { level: null } })).toEqual(['rules.tests_changed.level: must be "hold" or "warn".']);
    expect(errorsOf({ ai_disclosure: { level: 'Warn' } })).toEqual(['rules.ai_disclosure.level: must be "hold" or "warn".']);
  });

  test('every error is reported: a bad level and another mistake together', () => {
    expect(errorsOf({ size: { level: 'soft', max_files: 0 } })).toHaveLength(2);
  });

  test('competing_pr has no level: it only ever warns', () => {
    expect(errorsOf({ competing_pr: { level: 'warn' } })).toEqual(['rules.competing_pr.level: not available, because competing_pr only ever warns.']);
  });

  test('rules that are not a set of settings are still an error, whatever is inside', () => {
    expect(parseContract({ version: 1, rules: 'off' }).ok).toBe(false);
    expect(parseContract({ version: 1, rules: [1] }).ok).toBe(false);
    expect(parseContract({ version: 1, rules: { size: 'warn' } }).ok).toBe(false);
  });

  test('a rule that is off has no level to set, and an unknown setting is still an error', () => {
    expect(levelsOf({ size: 'off' }).size).toBe('hold');
    expect(errorsOf({ size: { levl: 'warn' } })[0]).toContain('levl');
  });
});

describe('a warn rule never holds a PR', () => {
  const tooBig = { size: sized(30, 50, 50) };
  const hold = contractOf({ rules: { size: { max_files: 5 }, accepted_issue: 'off', protected_paths: 'off' } });
  const warn = contractOf({ rules: { size: { max_files: 5, level: 'warn' }, accepted_issue: 'off', protected_paths: 'off' } });

  test('the same failure holds at level hold, and only warns at level warn', () => {
    expect(evaluate(hold, makeFacts(tooBig)).status).toBe('needs-work');
    const decision = evaluate(warn, makeFacts(tooBig));
    expect(decision.status).toBe('eligible');
    expect(decision.reasons).toEqual([]);
    expect(decision.warnings).toHaveLength(1);
    expect(decision.warnings[0]).toContain('changes 30 files');
    expect(decision.results.find((r) => r.rule === 'size')).toMatchObject({ verdict: 'warn' });
  });

  test('ai_disclosure at level warn only warns', () => {
    const c = contractOf({ rules: { accepted_issue: 'off', protected_paths: 'off', ai_disclosure: { level: 'warn' } } });
    const decision = evaluate(c, makeFacts({ body: known('no marker here') }));
    expect(decision.status).toBe('eligible');
    expect(decision.warnings).toHaveLength(1);
    const hold = contractOf({ rules: { accepted_issue: 'off', protected_paths: 'off', ai_disclosure: 'on' } });
    expect(evaluate(hold, makeFacts({ body: known('no marker here') })).status).toBe('needs-work');
  });

  test('a warn rule that passes says nothing', () => {
    const decision = evaluate(warn, makeFacts({ size: sized(1, 1, 0) }));
    expect(decision.status).toBe('eligible');
    expect(decision.warnings).toEqual([]);
  });

  test('a protected path at level warn waits for no one', () => {
    const c = contractOf({ rules: { accepted_issue: 'off', protected_paths: { paths: ['.github/**'], level: 'warn' } } });
    const decision = evaluate(c, makeFacts({ changedFiles: known(['.github/a.yml']) }));
    expect(decision.status).toBe('eligible');
    expect(decision.warnings[0]).toContain('protected');
  });

  test('unknown and pending of a warn rule never make the PR "checking"', () => {
    const c = contractOf({ rules: { accepted_issue: 'off', protected_paths: { level: 'warn' }, required_checks: { checks: ['test'], level: 'warn' } } });
    const decision = evaluate(c, makeFacts({ changedFiles: unknownFact('Files unreadable.'), ci: known({ checkRuns: [], workflowRuns: [] }) }));
    expect(decision.status).toBe('eligible');
    expect(decision.warnings).toHaveLength(2);
  });

  test('a failing hold rule beside a failing warn rule: only the hold rule is a reason', () => {
    const c = contractOf({ rules: { size: { max_files: 5, level: 'warn' }, accepted_issue: { level: 'hold' }, protected_paths: 'off' } });
    const decision = evaluate(c, makeFacts({ ...tooBig, linkedIssues: known([]) }));
    expect(decision.status).toBe('needs-work');
    expect(decision.reasons).toHaveLength(1);
    expect(decision.reasons[0]).toContain('does not close any issue');
    expect(decision.warnings).toHaveLength(1);
  });

  test('tests_changed warns by default: source without tests is a warning, not a hold', () => {
    const c = contractOf({ rules: { accepted_issue: 'off', protected_paths: 'off', tests_changed: 'on' } });
    const decision = evaluate(c, makeFacts({ changedFiles: known(['src/a.ts']) }));
    expect(decision.status).toBe('eligible');
    expect(decision.warnings[0]).toContain('no test files');
    const strict = contractOf({ rules: { accepted_issue: 'off', protected_paths: 'off', tests_changed: { level: 'hold' } } });
    expect(evaluate(strict, makeFacts({ changedFiles: known(['src/a.ts']) })).status).toBe('needs-work');
  });
});
