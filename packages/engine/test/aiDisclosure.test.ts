import { known, unknownFact } from '../src/facts.ts';
import { describe, expect, test } from 'vitest';
import { checkAiDisclosure } from '../src/rules/aiDisclosure.ts';
import { makeFacts } from './helpers.ts';

const run = (body: string, marker = 'AI use:') => checkAiDisclosure({ marker }, makeFacts({ body: known(body) }));

describe('answers that pass', () => {
  test.each([
    'AI use: none',
    'ai USE: Copilot suggested the tests',
    '**AI use:** none',
    '**AI use**: none',
    '- AI use: none',
    '> AI use: none',
    '  AI use: none  ',
    'AI use:none',
    'AI use: N/A',
    'AI use: yes <which tool?>',
    'Summary of the change\n\nAI use: none\n\nMore text',
    'Fixes #1\r\nAI use: no\r\n',
    'AI use: <describe>\nAI use: none',
  ])('%j', (body) => {
    expect(run(body)).toEqual({
      rule: 'ai_disclosure',
      verdict: 'pass',
      reason: 'The description answers the "AI use:" question.',
    });
  });

  test('the marker can be changed', () => {
    expect(run('Used AI: no', 'Used AI:').verdict).toBe('pass');
    expect(run('AI use: no', 'Used AI:').verdict).toBe('fail');
  });
});

describe('no answer to find', () => {
  const missing =
    'The description has no line starting with "AI use:". Add one that says whether you used AI tools and how, for example: AI use: none.';

  test.each([
    '',
    'Just a normal description.',
    'I forgot the AI use: line',
    'See AI use: none',
    '<!-- AI use: none -->',
    '<!--\nAI use: none\n-->',
    '<!-- AI use: none',
    'AI use?: none',
  ])('%j', (body) => {
    expect(run(body)).toEqual({ rule: 'ai_disclosure', verdict: 'fail', reason: missing });
  });
});

describe('an answer that is empty or a placeholder', () => {
  const empty =
    'The "AI use:" line is empty or still a placeholder. Replace it with your answer, for example: AI use: none.';

  test.each([
    'AI use:',
    'AI use:    ',
    'AI use: <...>',
    'AI use: <describe how>',
    'AI use: <yes/no> <tools>',
    'AI use: <',
    'AI use: ...',
    'AI use: …',
    'AI use: ___',
    'AI use: **',
    'AI use: TODO',
    'AI use: tbd',
    'AI use:\nnone',
  ])('%j', (body) => {
    expect(run(body)).toEqual({ rule: 'ai_disclosure', verdict: 'fail', reason: empty });
  });
});

test('a body full of unclosed comments is handled quickly', () => {
  const start = Date.now();
  expect(run('<!--'.repeat(16_000)).verdict).toBe('fail');
  expect(Date.now() - start).toBeLessThan(500);
});

test('a marker that came from the contract is quoted in the reason', () => {
  expect(run('nothing', 'Used "AI":').reason).toContain('"Used \\"AI\\":"');
});

test('an unknown description gives unknown with its reason, never a pass or a fail', () => {
  const why = 'The description was edited after the PR ended.';
  expect(checkAiDisclosure({ marker: 'AI use:' }, makeFacts({ body: unknownFact(why) }))).toEqual({
    rule: 'ai_disclosure',
    verdict: 'unknown',
    reason: why,
  });
});
