import { ESLint } from 'eslint';
import { expect, test } from 'vitest';

const eslint = new ESLint();

async function brokenRules(code: string) {
  const [result] = await eslint.lintText(code, {
    filePath: 'packages/engine/src/probe.ts',
  });
  return result?.messages.map((m) => m.ruleId) ?? [];
}

test.each([
  ["import 'node:fs';", 'no-restricted-imports'],
  ["import 'pg';", 'no-restricted-imports'],
  ["import '../../github/src/index.js';", 'no-restricted-imports'],
  ["export const r = fetch('https://example.com');", 'no-restricted-globals'],
  ['export const now = Date.now();', 'no-restricted-globals'],
])('engine code may not use: %s', async (code, rule) => {
  expect(await brokenRules(code)).toContain(rule);
});

test('engine code may import yaml', async () => {
  expect(await brokenRules("import { parse } from 'yaml'; export const p = parse;")).toEqual([]);
});

test('engine code may import zod', async () => {
  expect(await brokenRules("import { z } from 'zod'; export const s = z.string();")).toEqual([]);
});

test('engine code may import its own files', async () => {
  expect(await brokenRules("import './index.js';")).toEqual([]);
});
