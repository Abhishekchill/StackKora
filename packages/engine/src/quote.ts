const MAX_SHOWN = 40;

/**
 * Text written by outsiders (branch names, file names, setting names) goes into
 * reasons only through this: clipped, quoted, with control characters shown as
 * escapes so they cannot start a new line.
 */
export function quote(text: string): string {
  return JSON.stringify(text.length > MAX_SHOWN ? `${text.slice(0, MAX_SHOWN)}…` : text);
}

/** The first few items, then a count of the rest: `#1, #2, #3 and 2 more`. */
export function listSome(items: readonly string[], max = 3, separator = ', '): string {
  const shown = items.slice(0, max).join(separator);
  return items.length > max ? `${shown} and ${items.length - max} more` : shown;
}

/** Like `listSome`, with every item quoted: `"a", "b", "c" and 2 more`. */
export const quoteSome = (items: readonly string[], max = 3) => listSome(items.map(quote), max);

export const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
