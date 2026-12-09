import { LineCounter, isAlias, isNode, isScalar, parseAllDocuments, visit, type Document } from 'yaml';
import { parseContract, type ContractResult } from './contract.ts';

export const MAX_CONTRACT_BYTES = 32 * 1024;
const MAX_ERRORS = 10;

const fail = (...errors: string[]): ContractResult => ({ ok: false, errors });

const EXPLANATIONS: Record<string, string> = {
  DUPLICATE_KEY: 'A setting is listed twice. Keep only one.',
  TAB_AS_INDENT: 'Tabs cannot be used for indentation. Use spaces.',
  BAD_INDENT: 'The indentation is wrong here, or a bracket or quote is not closed.',
  RESOURCE_EXHAUSTION: 'The file is nested too deeply.',
};
// Never the library's own text: it can repeat parts of the file.
const explain = (code: string) => EXPLANATIONS[code] ?? `This is not valid YAML (${code}).`;

/** The line of the first control character other than tab and line breaks, or 0. */
function controlCharacterLine(text: string): number {
  let line = 1;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 10) line++;
    else if ((c < 32 && c !== 9 && c !== 13) || c === 127) return line;
  }
  return 0;
}

/** Everything wrong with a parsed document, in the order it appears. */
function problems(doc: Document.Parsed, lines: LineCounter): string[] {
  const at = (offset: number) => {
    const { line, col } = lines.linePos(offset);
    return `line ${line}, column ${col}: `;
  };
  const found: string[] = doc.errors.map((e) => at(e.pos[0]) + explain(e.code));

  if (found.length === 0) {
    // A contract has no use for these, and aliases are how "entity expansion" bombs are built.
    // `!!binary` and friends would even build objects other than plain data.
    visit(doc, {
      Pair(_key, pair) {
        // Turning a list or a map into a key would also make the library print it as a warning.
        if (isNode(pair.key) && !isScalar(pair.key) && !isAlias(pair.key)) {
          found.push(`${at(pair.key.range?.[0] ?? 0)}Setting names must be plain words, not lists or maps.`);
        }
      },
      Node(_key, node) {
        const where = at(node.range?.[0] ?? 0);
        if (node.anchor !== undefined || isAlias(node)) found.push(`${where}Anchors and aliases (&name and *name) are not allowed in a contract.`);
        if (node.tag) found.push(`${where}Tags (words starting with "!") are not allowed in a contract.`);
      },
    });
  }
  if (found.length === 0) found.push(...doc.warnings.map((w) => at(w.pos[0]) + explain(w.code)));

  const unique = [...new Set(found)];
  return unique.length > MAX_ERRORS
    ? [...unique.slice(0, MAX_ERRORS), `And ${unique.length - MAX_ERRORS} more problems.`]
    : unique;
}

/**
 * Reads a contract from the bytes of `.github/stackkora.yml`. Refuses a file that is too
 * big, is not UTF-8, has control characters, has more than one document, or uses anchors,
 * aliases or tags. YAML mistakes are explained in plain words with a line and column,
 * never by repeating the file. Then the settings are checked as in `parseContract`.
 */
export function parseContractText(input: Uint8Array): ContractResult {
  if (input.length > MAX_CONTRACT_BYTES) {
    return fail(`The file is larger than ${MAX_CONTRACT_BYTES / 1024} KiB, which is more than a contract needs.`);
  }

  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(input);
  } catch {
    return fail('The file is not valid UTF-8 text.');
  }
  const control = controlCharacterLine(text);
  if (control > 0) return fail(`line ${control}: The file contains a control character, which is not allowed.`);

  try {
    const lines = new LineCounter();
    // YAML 1.2 core: "off" is the word off, not false. Keys must be unique.
    const docs = parseAllDocuments(text, { lineCounter: lines, schema: 'core', version: '1.2', uniqueKeys: true, strict: true });
    if (docs.length > 1) return fail(`The file must contain exactly one YAML document, but it contains ${docs.length}.`);

    const doc = docs[0];
    if (!doc) return parseContract(null); // an empty file, or only comments
    const found = problems(doc, lines);
    if (found.length > 0) return fail(...found);
    return parseContract(doc.toJS({ maxAliasCount: 0 }));
  } catch {
    // Anything the library throws instead of reporting, such as running out of stack.
    return fail('The file could not be read as YAML.');
  }
}
