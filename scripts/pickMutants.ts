import type { mutants } from './mutants.ts';

type Mutant = (typeof mutants)[number];

/** `--only` matches part of the file name or of the text to replace; `--changed` keeps mutants of changed files only. */
export function pickMutants(all: readonly Mutant[], only: string | undefined, changed: ReadonlySet<string> | undefined): Mutant[] {
  return all.filter(([file, from]) => (changed === undefined || changed.has(file)) && (only === undefined || file.includes(only) || from.includes(only)));
}

/** Changed source files that no mutant touches: nothing checks their tests, so say so. */
export function withoutMutants(all: readonly Mutant[], changed: ReadonlySet<string>): string[] {
  const covered = new Set(all.map((m) => m[0]));
  return [...changed].filter((f) => /^(apps|packages)\/[^/]+\/(src|migrations)\//.test(f) && !covered.has(f)).sort();
}
