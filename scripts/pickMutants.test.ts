import { expect, it } from 'vitest';
import { pickMutants, withoutMutants } from './pickMutants.ts';

const all: [string, string, string][] = [
  ['apps/server/src/a.ts', 'x > 1', 'x > 2'],
  ['apps/server/src/b.ts', 'y', 'z'],
];

it('picks every mutant, or those of changed files, and --only narrows either', () => {
  expect(pickMutants(all, undefined, undefined)).toEqual(all);
  expect(pickMutants(all, undefined, new Set(['apps/server/src/b.ts', 'README.md']))).toEqual([all[1]]);
  expect(pickMutants(all, 'x > 1', undefined)).toEqual([all[0]]);
  expect(pickMutants(all, 'a.ts', new Set(['apps/server/src/b.ts']))).toEqual([]);
  expect(pickMutants(all, undefined, new Set())).toEqual([]);
});

it('names changed source files that have no mutant, and nothing else', () => {
  const changed = new Set(['apps/server/src/a.ts', 'packages/github/src/new.ts', 'apps/server/test/a.test.ts', 'docs/x.md']);
  expect(withoutMutants(all, changed)).toEqual(['packages/github/src/new.ts']);
});
