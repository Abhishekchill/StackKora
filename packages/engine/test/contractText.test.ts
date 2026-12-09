import { describe, expect, test } from 'vitest';
import { MAX_CONTRACT_BYTES, parseContractText } from '../src/contractText.ts';

const bytes = (text: string) => new TextEncoder().encode(text);
const ok = (text: string) => {
  const result = parseContractText(bytes(text));
  if (!result.ok) throw new Error(`Expected a valid contract, got: ${result.errors.join('; ')}`);
  return result.contract;
};
const errors = (input: string | Uint8Array) => {
  const result = parseContractText(typeof input === 'string' ? bytes(input) : input);
  if (result.ok) throw new Error('Expected errors, got a valid contract');
  return result.errors;
};

describe('valid files', () => {
  test('the smallest contract', () => {
    expect(ok('version: 1\n').review_slots).toBe(5);
  });

  test('the example from the contract reference', () => {
    const contract = ok(`
# StackKora contract
version: 1
mode: enforce
review_slots: 3

exempt:
  merged_prs: 2
  users: [trusted-dev, "dependabot[bot]"]
  vouched_file: .github/VOUCHED.td

rules:
  accepted_issue: { label: accepted }
  size: { max_files: 20, max_lines: 600 }
  protected_paths: [".github/workflows/**"]
  required_checks: ["test", "lint"]
  tests_changed: off
  ai_disclosure: off
  competing_pr: warn
`);
    expect(contract.mode).toBe('enforce');
    expect(contract.exempt.users).toEqual(['trusted-dev', 'dependabot[bot]']);
    expect(contract.rules.tests_changed).toBeNull();
    expect(contract.rules.required_checks?.checks).toHaveLength(2);
  });

  test('"off" is read as the word off, not as false (YAML 1.2)', () => {
    expect(ok('version: 1\nrules:\n  ai_disclosure: off\n  tests_changed: on\n').rules.ai_disclosure).toBeNull();
    expect(ok('version: 1\nrules:\n  tests_changed: on\n').rules.tests_changed).not.toBeNull();
  });

  test('YAML 1.2 rules: "no" and "yes" are words, not booleans that would quietly switch a rule off', () => {
    expect(errors('version: 1\nrules:\n  competing_pr: no\n')).toEqual(['rules.competing_pr: must be "warn" or "off".']);
    expect(errors('version: 1\nrules:\n  size: yes\n')).toEqual(['rules.size: must be "on", "off" or a list of settings.']);
  });

  test('YAML 1.2 rules: a number with a leading zero is decimal, not octal', () => {
    expect(ok('version: 1\nreview_slots: 010\n').review_slots).toBe(10);
  });

  test('comments, CRLF line endings and a byte order mark are fine', () => {
    expect(ok('﻿version: 1 # first\r\nmode: observe\r\n').mode).toBe('observe');
  });

  test('a file of exactly the size limit is accepted', () => {
    const padding = `# ${'x'.repeat(100)}\n`;
    let text = 'version: 1\n';
    while (text.length + padding.length <= MAX_CONTRACT_BYTES) text += padding;
    text += '#'.repeat(MAX_CONTRACT_BYTES - text.length);
    expect(bytes(text).length).toBe(MAX_CONTRACT_BYTES);
    expect(ok(text).version).toBe(1);
  });

  test('a standard value type such as an integer from a plain scalar works', () => {
    expect(ok('version: 1\nreview_slots: 0x4\n').review_slots).toBe(4);
  });
});

describe('what the engine reports still comes through', () => {
  test('with its setting path', () => {
    expect(errors('version: 1\nmode: nonsense\nrules:\n  size: { max_files: 0 }\n')).toEqual([
      'mode: must be "observe" or "enforce".',
      'rules.size.max_files: must be a whole number from 1 to 100000.',
    ]);
  });
  test('an empty file, a comment-only file and a list are not contracts', () => {
    for (const text of ['', '# nothing here\n', '- a\n- b\n', 'just text\n']) {
      expect(errors(text)).toEqual(['The contract must be a set of settings, such as "version: 1".']);
    }
  });
  test('a newer version gets the one clear error', () => {
    expect(errors('version: 2\nfuture: true\n')).toEqual([
      'This file uses contract version 2, but this StackKora supports version 1. Update StackKora or use version 1.',
    ]);
  });
});

describe('size and encoding', () => {
  test('one byte over the limit is refused, before any parsing', () => {
    expect(errors(new Uint8Array(MAX_CONTRACT_BYTES + 1).fill(0x23))).toEqual([
      'The file is larger than 32 KiB, which is more than a contract needs.',
    ]);
  });
  test('the limit counts bytes, not characters', () => {
    const text = `version: 1\n# ${'é'.repeat(MAX_CONTRACT_BYTES / 2)}\n`;
    expect(bytes(text).length).toBeGreaterThan(MAX_CONTRACT_BYTES);
    expect(errors(text)[0]).toContain('larger than 32 KiB');
  });
  test('text that is not UTF-8 is refused', () => {
    expect(errors(new Uint8Array([0x76, 0x3a, 0xff, 0xfe, 0x0a]))).toEqual(['The file is not valid UTF-8 text.']);
  });
  test('control characters are refused, with the line', () => {
    expect(errors('version: 1\nmode: "obs\u0000erve"\n')).toEqual(['line 2: The file contains a control character, which is not allowed.']);
    expect(errors('version: 1\u0007\n')[0]).toMatch(/^line 1: /);
  });
  test('tabs and line breaks are not control characters here', () => {
    expect(ok('version: 1\nrules:\n  size: { max_files: 3,\tmax_lines: 4 }\n').rules.size).toEqual({ max_files: 3, max_lines: 4, ignore: ['docs/**', '**/*.md', '**/*.lock', '**/package-lock.json', '**/npm-shrinkwrap.json', '**/pnpm-lock.yaml', '**/go.sum'] });
  });
});

describe('YAML features that are not allowed', () => {
  test('aliases and anchors, with the line', () => {
    const message = 'Anchors and aliases \\(&name and \\*name\\) are not allowed in a contract\\.';
    expect(errors('version: 1\nexempt:\n  users: &team [a, b]\nrules:\n  protected_paths: *team\n')).toEqual([
      expect.stringMatching(new RegExp(`^line 3, column \\d+: ${message}$`)),
      expect.stringMatching(new RegExp(`^line 5, column \\d+: ${message}$`)),
    ]);
  });
  test('merge keys, which need aliases', () => {
    expect(errors('base: &b {a: 1}\nversion: 1\nrules:\n  <<: *b\n').some((e) => e.includes('Anchors and aliases'))).toBe(true);
  });
  test('an "entity expansion" bomb is refused quickly, not expanded', () => {
    const levels = Array.from({ length: 30 }, (_, i) => `l${i + 1}: &l${i + 1} [${i === 0 ? '"x","x"' : `*l${i},*l${i}`}]`);
    const start = Date.now();
    const found = errors(`version: 1\n${levels.join('\n')}\n`);
    expect(Date.now() - start).toBeLessThan(500);
    expect(found.length).toBeGreaterThan(0);
    expect(found.filter((e) => !e.startsWith('And ')).every((e) => e.includes('Anchors and aliases'))).toBe(true);
    expect(found.length).toBeLessThanOrEqual(11);
  });
  test.each([
    ['a custom tag', 'version: 1\nmode: !custom observe\n', 2],
    ['a language object tag', 'version: 1\nmode: !!python/object:os.system x\n', 2],
    ['a binary tag, which would make a Buffer', 'version: 1\nmode: !!binary abc\n', 2],
    ['a standard tag, as nothing in a contract needs one', 'version: !!int 1\n', 1],
  ])('%s', (_name, text, line) => {
    expect(errors(text)).toEqual([
      expect.stringMatching(new RegExp(`^line ${line}, column \\d+: Tags \\(words starting with "!"\\) are not allowed in a contract\\.$`)),
    ]);
  });
  test('more than one document', () => {
    expect(errors('version: 1\n---\nversion: 1\n')).toEqual(['The file must contain exactly one YAML document, but it contains 2.']);
  });
});

describe('YAML mistakes are explained in plain words, never by echoing the file', () => {
  test('a setting listed twice', () => {
    expect(errors('version: 1\nmode: observe\nmode: enforce\n')).toEqual(['line 3, column 1: A setting is listed twice. Keep only one.']);
  });
  test('tabs for indentation', () => {
    expect(errors('version: 1\nrules:\n\tsize: off\n')).toEqual(['line 3, column 1: Tabs cannot be used for indentation. Use spaces.']);
  });
  test('an unclosed bracket', () => {
    const [message, ...rest] = errors('version: 1\nexempt:\n  users: [a, b\n');
    expect(message).toMatch(/^line \d+, column \d+: /);
    expect(rest.length).toBeLessThan(10);
  });
  test('the text of the file is not repeated in any message', () => {
    const found = errors('password: hunter2 [secret\nversion: 1\n  badly: indented\n');
    expect(found.length).toBeGreaterThan(0);
    expect(found.join(' ')).not.toMatch(/hunter2|secret|badly/);
  });
  test('deep nesting is an error, not a crash', () => {
    const found = errors(`version: 1\nx: ${'['.repeat(5000)}`);
    expect(found.length).toBeGreaterThan(0);
    expect(found.length).toBeLessThanOrEqual(10);
  });
  test('the same message is not repeated for every line of one mistake', () => {
    const found = errors('['.repeat(3000));
    expect(new Set(found).size).toBe(found.length);
  });
});

describe('hostile keys', () => {
  test('__proto__ is just an unknown setting, and pollutes nothing', () => {
    expect(errors('version: 1\n__proto__:\n  polluted: true\n')).toEqual(['Unknown setting "__proto__".']);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
  test('a long or odd setting name is clipped and quoted', () => {
    const [message] = errors(`version: 1\n"${'x'.repeat(300)}": 1\n`);
    expect(message?.length).toBeLessThan(70);
  });
  test('a setting name that is a list or a map is refused, without the library warning that repeats it', () => {
    expect(errors('version: 1\n? [secret-a, b]\n: c\n')).toEqual([
      expect.stringMatching(/^line 2, column \d+: Setting names must be plain words, not lists or maps\.$/),
    ]);
    expect(errors('version: 1\nrules:\n  ? {a: 1}\n  : c\n')).toHaveLength(1);
  });
});
