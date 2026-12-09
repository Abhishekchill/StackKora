const isWordChar = (c: string) => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c === '-' || c === '_';
const MAX_LOOKED_AT = 300;

/**
 * The type of a Conventional Commit title, in lower case: `feat` for "feat: x",
 * "feat(scope): x" and "feat!: x". Null if the title is not in that form. The title is
 * outsider text, so only its first characters are looked at, and no pattern matching is used.
 */
export function conventionalType(title: string): string | null {
  const s = title.slice(0, MAX_LOOKED_AT);
  let i = 0;
  while (i < s.length && isWordChar(s.charAt(i))) i++;
  if (i === 0) return null;
  const type = s.slice(0, i).toLowerCase();
  if (s.charAt(i) === '(') {
    const close = s.indexOf(')', i);
    if (close === -1 || s.slice(i, close).includes('\n') || s.slice(i, close).includes('\r')) return null;
    i = close + 1;
  }
  if (s.charAt(i) === '!') i++;
  return s.charAt(i) === ':' ? type : null;
}
