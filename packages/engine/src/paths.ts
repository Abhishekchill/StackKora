/**
 * Path patterns: `*` is any characters inside one folder or file name, `**` is any
 * number of folders. Everything else is literal. Dotfiles are matched, and so are
 * different capital letters, so neither can sidestep a protected path. A trailing
 * `/` means "everything in that folder", and a trailing `**` needs at least one
 * file or folder inside.
 *
 * No regular expressions: the work is bounded by pattern length times path length.
 * ponytail: with thousands of very deep paths this is slow; the size rule and a cap on files in the facts layer bound it.
 */
export function matchesPath(pattern: string, path: string): boolean {
  if (pattern === '' || path === '') return false;
  const lowered = pattern.toLowerCase();
  const pat = (lowered.endsWith('/') ? `${lowered}**` : lowered).split('/');
  const parts = path.toLowerCase().split('/');

  // next[j]: the rest of the pattern (from the row below) matches parts[j..].
  let next = new Array<boolean>(parts.length + 1).fill(false);
  next[parts.length] = true;
  for (let i = pat.length - 1; i >= 0; i--) {
    const segment = pat[i] as string;
    const row = new Array<boolean>(parts.length + 1).fill(false);
    for (let j = parts.length; j >= 0; j--) {
      if (segment === '**') {
        row[j] = i === pat.length - 1 ? j < parts.length : (next[j] ?? false) || (j < parts.length && (row[j + 1] ?? false));
      } else {
        row[j] = j < parts.length && nameMatches(segment, parts[j] as string) && (next[j + 1] ?? false);
      }
    }
    next = row;
  }
  return next[0] ?? false;
}

export const matchesAny = (patterns: readonly string[], path: string) => patterns.some((p) => matchesPath(p, path));

/** One folder or file name against a pattern where `*` is any run of characters. */
function nameMatches(pattern: string, name: string): boolean {
  let p = 0;
  let n = 0;
  let star = -1;
  let resume = 0;
  while (n < name.length) {
    if (pattern[p] === '*') {
      star = p++;
      resume = n;
    } else if (p < pattern.length && pattern[p] === name[n]) {
      p++;
      n++;
    } else if (star >= 0) {
      p = star + 1;
      n = ++resume;
    } else {
      return false;
    }
  }
  while (pattern[p] === '*') p++;
  return p === pattern.length;
}
