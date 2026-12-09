import type { PullRequestFacts } from '../facts.ts';
import { quote } from '../quote.ts';
import { needs, result, type RuleResult, type Settings } from '../result.ts';

const MAX_BODY = 65_536; // GitHub's own limit for a description
const MAX_ANSWER = 500;

/** Removes `<!-- ... -->` (PR templates hide instructions there). An unclosed comment hides the rest. */
function withoutComments(text: string): string {
  let kept = '';
  let from = 0;
  for (;;) {
    const open = text.indexOf('<!--', from);
    if (open < 0) return kept + text.slice(from);
    kept += text.slice(from, open);
    const close = text.indexOf('-->', open + 4);
    if (close < 0) return kept;
    from = close + 3;
  }
}

/** Bold and italics marks are ignored, so `**AI use:** no` and `**AI use**: no` both work. */
const plain = (s: string) => s.replace(/[*_]/g, '');

/** An answer needs a letter or digit once `<placeholders>` are removed, and is not just TODO or TBD. */
function isRealAnswer(answer: string): boolean {
  const text = answer.slice(0, MAX_ANSWER).replace(/<[^>]*>/g, ' ');
  return /[\p{L}\p{N}]/u.test(text) && !/^(todo|tbd)$/i.test(text.replace(/[^\p{L}\p{N}]/gu, ''));
}

/**
 * Looks for a line that starts with the marker (ignoring capitals, list or quote
 * marks, and bold). The answer is the rest of that line.
 */
export function checkAiDisclosure(settings: Settings<'ai_disclosure'>, facts: PullRequestFacts): RuleResult {
  return needs('ai_disclosure', { body: facts.body }, ({ body }) => check(settings, body));
}

function check({ marker }: Settings<'ai_disclosure'>, body: string): RuleResult {
  const wanted = plain(marker).trim().toLowerCase();
  const example = `for example: ${marker} none.`;

  const answers: string[] = [];
  if (wanted !== '') {
    for (const raw of withoutComments(body.slice(0, MAX_BODY)).split(/\r\n|\r|\n/)) {
      const line = plain(raw).replace(/^[\s>#+-]+/, '');
      if (line.slice(0, wanted.length).toLowerCase() === wanted) answers.push(line.slice(wanted.length));
    }
  }

  if (answers.length === 0) {
    return result(
      'ai_disclosure',
      'fail',
      `The description has no line starting with ${quote(marker)}. Add one that says whether you used AI tools and how, ${example}`,
    );
  }
  if (!answers.some(isRealAnswer)) {
    return result(
      'ai_disclosure',
      'fail',
      `The ${quote(marker)} line is empty or still a placeholder. Replace it with your answer, ${example}`,
    );
  }
  return result('ai_disclosure', 'pass', `The description answers the ${quote(marker)} question.`);
}
