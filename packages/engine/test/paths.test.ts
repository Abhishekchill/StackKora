import { describe, expect, test } from 'vitest';
import { matchesAny, matchesPath } from '../src/paths.ts';

const yes = (pattern: string, ...paths: string[]) =>
  paths.forEach((p) => expect(matchesPath(pattern, p), `${pattern} should match ${p}`).toBe(true));
const no = (pattern: string, ...paths: string[]) =>
  paths.forEach((p) => expect(matchesPath(pattern, p), `${pattern} should NOT match ${p}`).toBe(false));

describe('plain names', () => {
  test('match the whole path, nothing more', () => {
    yes('README.md', 'README.md');
    no('README.md', 'docs/README.md', 'README.md.bak', 'README', 'xREADME.md');
  });
  test('are not case sensitive, so a changed capital letter cannot sidestep protection', () => {
    yes('.github/workflows/ci.yml', '.GitHub/Workflows/CI.yml');
  });
});

describe('*', () => {
  test('matches inside one folder or file name only', () => {
    yes('*.md', 'a.md', 'readme.md', '.md');
    no('*.md', 'docs/a.md', 'a.mdx', 'a.md/b');
    yes('src/*/index.ts', 'src/a/index.ts');
    no('src/*/index.ts', 'src/index.ts', 'src/a/b/index.ts');
  });
  test('matches nothing as well as something', () => {
    yes('a*b', 'ab', 'axb', 'axxxb');
    no('a*b', 'a', 'b', 'axbx');
  });
  test('several stars in one name work and stay fast', () => {
    yes('*a*b*c*', 'abc', 'xaxbxcx');
    no('*a*b*c*', 'acb');
    const start = Date.now();
    no('*a*a*a*a*a*a*a*a*b', 'a'.repeat(200));
    expect(Date.now() - start).toBeLessThan(500);
  });
});

describe('dotfiles are matched, unlike in a shell', () => {
  test('* matches a name that starts with a dot', () => {
    yes('*', '.env');
    yes('*.yml', '.travis.yml');
    yes('.env*', '.env', '.env.local');
  });
  test('** goes into dot folders', () => {
    yes('**/*.ts', '.hidden/a.ts', 'a/.b/c.ts');
    yes('.github/**', '.github/workflows/ci.yml', '.github/CODEOWNERS');
  });
});

describe('**', () => {
  test('matches any number of folders, including none', () => {
    yes('**/*.test.*', 'a.test.ts', 'src/a.test.ts', 'src/deep/er/a.test.ts');
    yes('a/**/b', 'a/b', 'a/x/b', 'a/x/y/b');
    no('a/**/b', 'a/x/c', 'ab', 'a/b/c');
  });
  test('at the end it needs something inside, not the folder itself', () => {
    yes('docs/**', 'docs/a.md', 'docs/a/b/c.md');
    no('docs/**', 'docs', 'docs2/a.md', 'xdocs/a.md', 'a/docs/b.md');
  });
  test('on its own it matches every path', () => {
    yes('**', 'a', 'a/b', '.env');
  });
  test('repeated ** stays fast on a deep path', () => {
    const deep = `${'d/'.repeat(300)}a`;
    const start = Date.now();
    yes('**/**/**/**/**/a', deep);
    no('**/**/**/**/**/b', deep);
    expect(Date.now() - start).toBeLessThan(500);
  });
});

describe('trailing slash', () => {
  test('means the folder and everything in it', () => {
    yes('docs/', 'docs/a.md', 'docs/a/b.md');
    no('docs/', 'docs', 'docs2/a.md');
  });
});

describe('names with special-looking characters are literal', () => {
  test('brackets, parentheses, question marks, plus, dollar', () => {
    yes('src/[id]/page.ts', 'src/[id]/page.ts');
    no('src/[id]/page.ts', 'src/i/page.ts');
    yes('app/(group)/page.tsx', 'app/(group)/page.tsx');
    yes('a?b', 'a?b');
    no('a?b', 'axb');
    yes('c++/x$.cc', 'c++/x$.cc');
  });
  test('a dot is a dot, not any character', () => {
    no('a.md', 'abmd');
  });
});

describe('odd inputs', () => {
  test('empty path or pattern matches nothing', () => {
    no('**', '');
    no('', 'a');
  });
  test('non-ASCII names work', () => {
    yes('docs/**', 'docs/été/日本語.md');
    yes('*.md', 'ünï.md');
  });
});

test('matchesAny is true when any pattern matches, false for none', () => {
  expect(matchesAny(['docs/**', '*.md'], 'a.md')).toBe(true);
  expect(matchesAny(['docs/**', '*.md'], 'src/a.ts')).toBe(false);
  expect(matchesAny([], 'src/a.ts')).toBe(false);
});
