// Mutation check: break the code on purpose, one small change at a time; the tests must fail each time.
//
// RULE: this only ever changes a temporary COPY of the repository, never your working tree.
// (A mutant once reached a commit; see CLAUDE.md.) Run: pnpm mutate
//
// --changed      only mutants of files changed since the last commit (for each step; run it before committing).
//                Without it, every mutant runs (at the end of a phase and before a release).
// --only=<text>  only mutants whose file name or replaced text contains <text>.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { mutants } from './mutants.ts';
import { pickMutants, withoutMutants } from './pickMutants.ts';

const root = realpathSync(resolve(import.meta.dirname, '..'));
const keep = process.argv.includes('--keep');
const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7);
const PER_MUTANT_MS = 60_000;

const gitFiles = (args: string[]) => {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`--changed needs git: \`git ${args.join(' ')}\` failed`);
  return r.stdout.split('\0').filter(Boolean);
};
// Changed since the last commit: edited, staged or deleted files, and new ones git does not ignore.
const changed = process.argv.includes('--changed')
  ? new Set([...gitFiles(['diff', '--name-only', '-z', 'HEAD']), ...gitFiles(['ls-files', '--others', '--exclude-standard', '-z'])])
  : undefined;
const list = pickMutants(mutants, only, changed);
if (changed !== undefined) {
  for (const f of withoutMutants(mutants, changed)) console.log(`NO MUTANTS for ${f}: add some to scripts/mutants.ts`);
  if (list.length === 0) {
    console.log('No mutants for the files changed since the last commit.');
    process.exit(0);
  }
}

// A fingerprint of every file a mutant touches, as it is in the working tree.
const fingerprint = () => {
  const h = createHash('sha256');
  for (const f of [...new Set(mutants.map((m) => m[0]))].sort()) h.update(f).update(readFileSync(join(root, f)));
  return h.digest('hex');
};

const before = fingerprint();
const copy = realpathSync(mkdtempSync(join(tmpdir(), 'stackkora-mutate-')));
if (copy === root || copy.startsWith(root + sep) || root.startsWith(copy + sep)) {
  throw new Error('refusing to run: the copy must be a separate directory');
}
// node_modules is copied with its relative links, so the copy never reaches back into the real tree.
cpSync(root, copy, {
  recursive: true,
  verbatimSymlinks: true,
  filter: (src) => !['.git', 'interviews', '.cache'].includes(src.slice(root.length + 1).split(sep)[0] ?? ''),
});

const vitest = join('node_modules', 'vitest', 'vitest.mjs');
const runTests = () => {
  const r = spawnSync(process.execPath, [vitest, 'run', '--reporter=dot'], {
    cwd: copy,
    encoding: 'utf8',
    timeout: PER_MUTANT_MS,
    killSignal: 'SIGKILL',
  });
  const hung = r.error !== undefined;
  // A killed run can leave its workers behind: stop every process that works inside the copy.
  if (hung) spawnSync('pkill', ['-9', '-f', copy]);
  return { passed: !hung && r.status === 0, hung };
};

let exitCode = 0;
try {
  const base = runTests();
  if (!base.passed) throw new Error('the unmutated copy does not pass its tests; fix that first');

  const survivors: string[] = [];
  const missing: string[] = [];
  let caught = 0;
  let hungCount = 0;
  for (const [file, from, to] of list) {
    const path = join(copy, file);
    const original = readFileSync(path, 'utf8');
    const label = `${file}: ${from.slice(0, 60).replaceAll('\n', ' ')} => ${to.slice(0, 30).replaceAll('\n', ' ')}`;
    if (original.split(from).length !== 2) {
      // Not found exactly once: the source changed and this mutant no longer tests anything.
      missing.push(label);
      console.log(`MISSING   ${label}`);
      continue;
    }
    writeFileSync(path, original.replace(from, () => to));
    const r = runTests();
    writeFileSync(path, original);
    if (r.passed) {
      survivors.push(label);
      console.log(`SURVIVED  ${label}`);
    } else {
      caught++;
      if (r.hung) hungCount++;
      console.log(`${r.hung ? 'caught (hang)' : 'caught'}  ${label}`);
    }
  }
  console.log(
    `\n${caught} caught (${hungCount} by a hang), ${survivors.length} survived, ${missing.length} not found, of ${list.length}.`,
  );
  if (survivors.length > 0 || missing.length > 0) exitCode = 1;
} finally {
  if (keep) console.log(`Copy kept at ${copy}`);
  else rmSync(copy, { recursive: true, force: true });
}

const after = fingerprint();
if (after === before) console.log('The files the mutants touch are unchanged in your working tree.');
else {
  console.log('WARNING: a file in your working tree changed while this ran. Check git status.');
  exitCode = 1;
}
process.exit(exitCode);
