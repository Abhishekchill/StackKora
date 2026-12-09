import { diagnose, parseContractText, count, type Finding } from '@stackkora/engine';
import { TokenError, defaultCacheDir, readSample, resolveToken } from '@stackkora/github';
import type { Deps } from './backtest.ts';
import { CannotRead, readLimited, type Io } from './contractFile.ts';

export const DOCTOR_USAGE = [
  'Usage: stackkora doctor <owner/repo> --contract <file>',
  '',
  'Checks a contract against a public repository before anything is switched on, using its 20 most',
  'recent pull requests: does each required check exist (as a check run or a commit status), do the',
  'labels and paths named in the contract exist, and is a required check often skipped? Every problem',
  'comes with the exact fix. Read-only. The token comes from GITHUB_TOKEN, or from `gh auth token`.',
  '',
  'Exit codes: 0 no problems found, 1 problems found or the contract is not valid, 2 could not run.',
];

const NAME = /^[A-Za-z0-9._-]+$/;
const TITLES = { checks: 'Required checks', labels: 'Labels', paths: 'Paths' } as const;
const MARK = { ok: '[ok]', problem: '[PROBLEM]', unknown: '[unknown]', advice: '[advice]' } as const;

function parse(args: readonly string[]): { owner: string; repo: string; contractPath: string } | string {
  let contractPath: string | undefined;
  const positional: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] as string;
    if (!arg.startsWith('--')) positional.push(arg);
    else if (arg === '--contract' || arg.startsWith('--contract=')) {
      const value = arg.includes('=') ? arg.slice(arg.indexOf('=') + 1) : args[++i];
      if (value === undefined || value.startsWith('--')) return '--contract needs a value.';
      contractPath = value;
    } else return `Unknown option ${JSON.stringify(arg)}. Run "stackkora doctor --help".`;
  }
  if (positional.length === 0) return 'stackkora doctor needs a repository, written owner/repo.';
  if (positional.length > 1) return 'stackkora doctor takes one repository at a time.';
  const parts = (positional[0] as string).split('/');
  const [owner, repo] = parts;
  if (parts.length !== 2 || !owner || !repo || !NAME.test(owner) || !NAME.test(repo)) return 'The repository must look like owner/repo.';
  if (contractPath === undefined) return 'stackkora doctor needs --contract <file>.';
  return { owner, repo, contractPath };
}

export async function runDoctor(args: readonly string[], io: Io, deps: Deps): Promise<number> {
  if (args.includes('--help')) {
    DOCTOR_USAGE.forEach(io.out);
    return 0;
  }
  const parsed = parse(args);
  if (typeof parsed === 'string') {
    io.err(parsed);
    return 2;
  }
  const { owner, repo, contractPath } = parsed;

  let bytes: Uint8Array;
  try {
    bytes = readLimited(contractPath);
  } catch (error) {
    if (error instanceof CannotRead) {
      io.err(error.message);
      return 2;
    }
    throw error;
  }
  const result = parseContractText(bytes);
  if (!result.ok) {
    io.err(`${contractPath} is not valid:`);
    result.errors.forEach((e) => io.err(`  - ${e}`));
    return 1;
  }

  try {
    const token = resolveToken(deps.env, deps.gh);
    const client = deps.makeClient(token, defaultCacheDir(deps.env, deps.home));
    const sample = await readSample(client, owner, repo);
    const withCi = sample.prs.filter((p) => p.runs.length > 0 || p.statuses.length > 0).length;

    io.out(`stackkora doctor ${owner}/${repo}`);
    io.out(`Read ${count(sample.prs.length, 'recent PR')} (${withCi} with CI results), ${sample.labels === null ? 'too many labels to read' : count(sample.labels.length, 'label')}, ${sample.repoFiles === null ? 'too many files to list' : count(sample.repoFiles.length, 'file')}. Only read requests were sent.`);
    io.out('A PR with no CI results (for example a fork PR waiting for approval) says nothing about a check, so it is not counted.');
    for (const s of sample.skipped) io.out(`PR #${s.number} was set aside: ${s.why}`);

    const findings = diagnose({ contract: result.contract, prs: sample.prs, labels: sample.labels, repoFiles: sample.repoFiles });
    if (findings.length === 0) io.out('\nNothing to check: the contract names no required check, label or path.');
    for (const area of ['checks', 'labels', 'paths'] as const) {
      const here = findings.filter((f) => f.area === area);
      if (here.length === 0) continue;
      io.out(`\n${TITLES[area]}`);
      for (const f of here) print(f, io);
    }

    const n = (level: Finding['level']) => findings.filter((f) => f.level === level).length;
    io.out(`\nSummary: ${count(n('problem'), 'problem')}, ${n('unknown')} could not be checked, ${n('advice')} advice, ${n('ok')} ok.`);
    if (n('unknown') > 0) io.out('"Could not be checked" is not a pass: fix what is missing and run doctor again.');
    return n('problem') > 0 ? 1 : 0;
  } catch (error) {
    if (error instanceof TokenError || error instanceof Error) {
      io.err(error.message);
      return 2;
    }
    throw error;
  }
}

function print(f: Finding, io: Io): void {
  io.out(`  ${MARK[f.level]} ${f.where}: ${f.message}`);
  if (f.fix !== null) io.out(`      Fix: ${f.fix}`);
}
