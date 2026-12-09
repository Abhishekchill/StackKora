const MAX_SHOWN = 40;

/**
 * Text written by outsiders (branch names, file names, setting names) goes into
 * reasons only through this: clipped, quoted, with control characters shown as
 * escapes so they cannot start a new line.
 */
export function quote(text: string): string {
  return JSON.stringify(text.length > MAX_SHOWN ? `${text.slice(0, MAX_SHOWN)}…` : text);
}

/** The first few items quoted, then a count of the rest: `"a", "b", "c" and 2 more`. */
export function quoteSome(items: readonly string[], max = 3): string {
  const shown = items.slice(0, max).map(quote).join(', ');
  return items.length > max ? `${shown} and ${items.length - max} more` : shown;
}

export const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
