const MAX_SHOWN = 40;

/**
 * Text written by outsiders (branch names, file names, setting names) goes into
 * reasons only through this: clipped, quoted, with control characters shown as
 * escapes so they cannot start a new line.
 */
export function quote(text: string): string {
  return JSON.stringify(text.length > MAX_SHOWN ? `${text.slice(0, MAX_SHOWN)}…` : text);
}
