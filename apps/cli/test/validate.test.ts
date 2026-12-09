import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { run } from '../src/index.ts';

let dir = '';
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'stackkora-cli-'));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const file = (name: string, content: string | Uint8Array) => {
  const path = join(dir, name);
  writeFileSync(path, content);
  return path;
};

function cli(...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = run(argv, { out: (s) => out.push(s), err: (s) => err.push(s) });
  return { code, out, err };
}

describe('stackkora validate: a valid file', () => {
  test('exits 0 and says what it found', () => {
    const path = file('ok.yml', 'version: 1\nmode: enforce\nreview_slots: 3\nrules:\n  tests_changed: on\n  ai_disclosure: off\n  competing_pr: off\n');
    expect(cli('validate', path)).toEqual({
      code: 0,
      out: [
        `${path} is valid.`,
        'Mode: enforce. Review slots: 3.',
        'Rules on: accepted_issue, size, protected_paths, required_checks, tests_changed',
        'Rules off: ai_disclosure, competing_pr',
      ],
      err: [],
    });
  });

  test('the smallest contract, with every default', () => {
    const path = file('min.yml', 'version: 1\n');
    const result = cli('validate', path);
    expect(result.code).toBe(0);
    expect(result.out).toContain('Mode: observe. Review slots: 5.');
    expect(result.out).toContain('Rules off: tests_changed, ai_disclosure');
  });

  test('says nothing about rules being off when none are', () => {
    const path = file('all.yml', 'version: 1\nrules:\n  tests_changed: on\n  ai_disclosure: on\n');
    expect(cli('validate', path).out.join('\n')).not.toContain('Rules off');
  });

  test('a symbolic link to a file works', () => {
    const target = file('target.yml', 'version: 1\n');
    const link = join(dir, 'link.yml');
    symlinkSync(target, link);
    expect(cli('validate', link).code).toBe(0);
  });
});

describe('stackkora validate: an invalid file', () => {
  test('exits 1, with every problem listed on stderr and nothing on stdout', () => {
    const path = file('bad.yml', 'version: 1\nmode: nonsense\nrules:\n  size: { max_files: 0 }\n');
    expect(cli('validate', path)).toEqual({
      code: 1,
      out: [],
      err: [
        `${path} is not valid:`,
        '  - mode: must be "observe" or "enforce".',
        '  - rules.size.max_files: must be a whole number from 1 to 100000.',
      ],
    });
  });

  test.each([
    ['a YAML mistake', 'version: 1\nmode: a\nmode: b\n', 'line 3, column 1: A setting is listed twice. Keep only one.'],
    ['an alias', 'version: 1\nx: &a 1\n', 'Anchors and aliases'],
    ['a tag', 'version: !!binary abc\n', 'Tags (words starting with "!")'],
    ['two documents', 'version: 1\n---\nversion: 1\n', 'exactly one YAML document'],
    ['a newer version', 'version: 2\n', 'supports version 1'],
    ['an empty file', '', 'must be a set of settings'],
  ])('%s', (_name, content, expected) => {
    const path = file('case.yml', content);
    const { code, err, out } = cli('validate', path);
    expect(code).toBe(1);
    expect(out).toEqual([]);
    expect(err.join('\n')).toContain(expected);
  });

  test('a file over the size limit is refused, and only the start of it is read', () => {
    const path = file('huge.yml', Buffer.alloc(3 * 1024 * 1024, 0x23));
    const { code, err } = cli('validate', path);
    expect(code).toBe(1);
    expect(err[1]).toBe('  - The file is larger than 32 KiB, which is more than a contract needs.');
  });

  test('a file that is not text is invalid, not a crash', () => {
    expect(cli('validate', file('binary.yml', new Uint8Array([0xff, 0xfe, 0x00, 0x01]))).code).toBe(1);
  });
});

describe('stackkora validate: it could not run (exit 2)', () => {
  test('no such file', () => {
    const path = join(dir, 'missing.yml');
    expect(cli('validate', path)).toEqual({ code: 2, out: [], err: [`Cannot read ${JSON.stringify(path)}: no such file.`] });
  });

  test('a folder', () => {
    const folder = join(dir, 'folder');
    mkdirSync(folder);
    expect(cli('validate', folder)).toEqual({ code: 2, out: [], err: [`Cannot read ${JSON.stringify(folder)}: it is not a regular file.`] });
  });

  test.skipIf(!existsSync('/dev/zero'))('a device that never ends is not read', () => {
    expect(cli('validate', '/dev/zero').code).toBe(2);
  });

  test('no arguments prints the usage on stderr', () => {
    const { code, out, err } = cli();
    expect(code).toBe(2);
    expect(out).toEqual([]);
    expect(err.join('\n')).toContain('Usage: stackkora validate <file>');
  });

  test.each([
    [['validate'], 'needs a file'],
    [['validate', 'a.yml', 'b.yml'], 'one file'],
    [['frobnicate'], 'Unknown command'],
    [['backtest', 'owner/repo'], 'not available yet'],
  ])('%j', (argv, expected) => {
    const { code, err } = cli(...argv);
    expect(code).toBe(2);
    expect(err.join('\n')).toContain(expected);
  });

  test('--help prints the usage on stdout and exits 0', () => {
    for (const flag of ['--help', '-h', 'help']) {
      const { code, out, err } = cli(flag);
      expect(code).toBe(0);
      expect(err).toEqual([]);
      expect(out.join('\n')).toContain('Exit codes: 0 valid, 1 not valid, 2 could not run');
    }
  });

  test('an option that is not known is not taken for a file name', () => {
    expect(cli('validate', '--strict').code).toBe(2);
  });
});

describe('the real command', () => {
  const entry = join(import.meta.dirname, '../src/cli.ts');
  const runProcess = (...argv: string[]) => spawnSync(process.execPath, [entry, ...argv], { encoding: 'utf8' });

  test('exit code 0 for a valid file, with no warnings or noise', () => {
    const result = runProcess('validate', file('real-ok.yml', 'version: 1\n'));
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('is valid.');
    expect(result.stderr).toBe('');
  });

  test('exit code 1 for an invalid file', () => {
    const result = runProcess('validate', file('real-bad.yml', 'version: 1\nmode: x\n'));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('mode: must be "observe" or "enforce".');
    expect(result.stdout).toBe('');
  });

  test('exit code 2 when it cannot run', () => {
    expect(runProcess('validate', join(dir, 'nope.yml')).status).toBe(2);
    expect(runProcess().status).toBe(2);
  });
});
