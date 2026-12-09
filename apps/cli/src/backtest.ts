import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { homedir } from 'node:os';
import { parseContractText, type Contract } from '@stackkora/engine';
import {
  TokenError,
  checkPublic,
  costBetween,
  createClient,
  defaultCacheDir,
  ghAuthToken,
  listPastPrs,
  rebuildPr,
  resolveToken,
  type Client,
} from '@stackkora/github';
import { classify, type Judged, type Kind } from './classify.ts';
import { CannotRead, readLimited, type Io } from './contractFile.ts';
import { describeRules, detailsPath, judgedWarning, renderDetails, renderReport, summarize } from './report.ts';

/** Everything the command takes from outside, so tests can replace it. */
export type Deps = {
  env: Record<string, string | undefined>;
  now: () => Date;
  home: string;
  gh: () => string | null;
  makeClient: (token: string, cacheDir: string) => Client;
  exists: (path: string) => boolean;
  writeReport: (path: string, text: string, force: boolean) => void;
  /** Whether git ignores this path: true or false inside a git repository, null if that cannot be told. */
  gitIgnores: (path: string) => boolean | null;
};

export const realDeps = (): Deps => ({
  env: process.env,
  now: () => new Date(),
  home: homedir(),
  gh: ghAuthToken,
  makeClient: (token, cacheDir) => createClient({ token, cacheDir }),
  exists: existsSync,
  writeReport: (path, text, force) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text, { flag: force ? 'w' : 'wx' });
  },
  gitIgnores: (path) => {
    const r = spawnSync('git', ['check-ignore', '-q', '--', path], { stdio: 'ignore' });
    return r.status === 0 ? true : r.status === 1 ? false : null;
  },
});

export const BACKTEST_USAGE = [
  'Usage: stackkora backtest <owner/repo> --contract <file> [options]',
  '',
  'Tries a contract on a public repository\'s past pull requests and writes a Markdown report.',
  'Read-only. The token comes from GITHUB_TOKEN, or from `gh auth token`.',
  '',
  'Options:',
  '  --contract <file>   the contract to try (required)',
  '  --limit <n>         up to n merged and n closed-without-merging PRs (default 100, at most 500)',
  '  --since <date>      PRs merged or closed since YYYY-MM-DD (default: six months ago)',
  '  --out <file>        report file (default stackkora-backtest-<owner>-<repo>.md)',
  '  --force             overwrite the report file if it exists',
  '  --dry-run           list the rules that would apply and the cost, without contacting GitHub',
  '  --private-details   also write every held, warned and waiting PR, by number and title, to interviews/<owner>-<repo>-details.md',
  '                      (the folder must be gitignored). Without it the report has totals and reasons only',
  '  --seen              mark the report: this project\'s earlier results were looked at, so it is not a held-out test',
  '  --no-exemptions     ignore exemptions: judge every PR that is not excluded by the rules alone',
  'Exit codes: 0 done, 1 the contract is not valid, 2 could not run.',
];

type Options = { owner: string; repo: string; contractPath: string; limit: number; since: string | null; out: string | null; force: boolean; dryRun: boolean; noExemptions: boolean; seen: boolean; privateDetails: boolean };

const WITH_VALUE = ['--contract', '--limit', '--since', '--out'];
const FLAGS = ['--force', '--dry-run', '--no-exemptions', '--seen', '--private-details'];
const NAME = /^[A-Za-z0-9._-]+$/;
const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 500;

const isoDate = (d: Date) => d.toISOString().slice(0, 10);

/** The same day six months earlier (or the last day of that month). */
export function sixMonthsAgo(now: Date): string {
  const month = now.getUTCMonth() - 6;
  const year = now.getUTCFullYear() + Math.floor(month / 12);
  const m = ((month % 12) + 12) % 12;
  const last = new Date(Date.UTC(year, m + 1, 0)).getUTCDate();
  return isoDate(new Date(Date.UTC(year, m, Math.min(now.getUTCDate(), last))));
}

function parseArgs(args: readonly string[], today: string): Options | string {
  const values = new Map<string, string>();
  const flags = new Set<string>();
  const positional: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] as string;
    if (!arg.startsWith('--')) {
      positional.push(arg);
      continue;
    }
    const eq = arg.indexOf('=');
    const name = eq < 0 ? arg : arg.slice(0, eq);
    const inline = eq < 0 ? undefined : arg.slice(eq + 1);
    if (WITH_VALUE.includes(name)) {
      const value = inline ?? args[++i];
      if (value === undefined || value.startsWith('--')) return `${name} needs a value.`;
      values.set(name, value);
    } else if (FLAGS.includes(name) && inline === undefined) flags.add(name);
    else return `Unknown option ${JSON.stringify(arg)}. Run "stackkora --help".`;
  }
  if (positional.length === 0) return 'stackkora backtest needs a repository, written owner/repo.';
  if (positional.length > 1) return 'stackkora backtest takes one repository at a time.';
  const parts = (positional[0] as string).split('/');
  const [owner, repo] = parts;
  if (parts.length !== 2 || !owner || !repo || !NAME.test(owner) || !NAME.test(repo)) return 'The repository must look like owner/repo.';
  const contractPath = values.get('--contract');
  if (contractPath === undefined) return 'stackkora backtest needs --contract <file>.';

  const limitText = values.get('--limit');
  const limit = limitText === undefined ? DEFAULT_LIMIT : /^\d+$/.test(limitText) ? Number(limitText) : 0;
  if (limit < 1 || limit > MAX_LIMIT) return `--limit must be a whole number from 1 to ${MAX_LIMIT}.`;

  const since = values.get('--since') ?? null;
  if (since !== null) {
    const real = /^\d{4}-\d{2}-\d{2}$/.test(since) && !Number.isNaN(Date.parse(`${since}T00:00:00Z`)) && isoDate(new Date(`${since}T00:00:00Z`)) === since;
    if (!real) return '--since must be a real date written YYYY-MM-DD.';
    if (since > today) return '--since is in the future.';
  }
  return { owner, repo, contractPath, limit, since, out: values.get('--out') ?? null, force: flags.has('--force'), dryRun: flags.has('--dry-run'), noExemptions: flags.has('--no-exemptions'), seen: flags.has('--seen'), privateDetails: flags.has('--private-details') };
}

/** Backtests judge PRs one at a time, so the competing-PR check (it needs every PR open at the time) is always off. */
function effectiveContract(contract: Contract, noExemptions: boolean): Contract {
  return {
    ...contract,
    rules: { ...contract.rules, competing_pr: null },
    exempt: noExemptions ? { merged_prs: null, users: [], vouched_file: null } : contract.exempt,
  };
}

/** The date 90 days before `now`: commit statuses set earlier have expired. */
export function statusHorizon(now: Date): string {
  return new Date(now.getTime() - 90 * 86_400_000).toISOString().slice(0, 10);
}

function dryRun(opts: Options, contract: Contract, since: string, now: Date, io: Io): void {
  const checks = contract.rules.required_checks?.checks ?? [];
  const needsRuns = checks.some((c) => !c.status);
  const needsStatuses = checks.some((c) => c.status);
  const needsMerged = contract.exempt.merged_prs !== null;
  const perPr = (needsRuns ? 2 : 0) + (needsStatuses ? 1 : 0) + (needsMerged ? 1 : 0);
  const listing = 2 * Math.ceil(opts.limit / 25);
  const total = 3 + listing + 2 * opts.limit * perPr;
  io.out(`Dry run for ${opts.owner}/${opts.repo}. Nothing was sent to GitHub.`);
  io.out(`Window: PRs merged or closed since ${since}. Up to ${opts.limit} merged and ${opts.limit} closed without merging.`);
  io.out('Rules that would apply:');
  describeRules(contract, (text) => text).forEach((l) => io.out(`  ${l.replaceAll('`', '')}`));
  io.out('Switched off in every backtest: competing_pr (it would need every PR that was open at the time).');
  if (opts.noExemptions) io.out('--no-exemptions: exemptions are ignored.');
  io.out('What each PR costs beyond the listing:');
  io.out(`  - Check runs and workflow runs: ${needsRuns ? '2 requests' : 'none, no check run is required'}`);
  io.out(`  - Commit statuses${needsStatuses ? ' (base repository only): 1 request (up to 5 for a commit with hundreds)' : ': none, no status is required'}`);
  const horizon = statusHorizon(now);
  if (needsStatuses && since < horizon) {
    io.out(`  - Commit statuses are kept about 90 days, so PRs that ended before ${horizon} will show those checks as missing data.`);
  }
  io.out(needsMerged ? '  - Merged-PR count for the exemption: 1 search' : '  - No merged-PR search is needed');
  io.out('  - Issue history, files and the description: read with the listing; PRs over 100 files need more pages');
  if (opts.privateDetails) io.out(`--private-details: per-PR details would be written to ${detailsPath(opts.owner, opts.repo)}.`);
  io.out(`Estimated cost: up to ${total} requests (excluded authors cost nothing, so it is usually less).`);
}

async function readKind(client: Client, opts: Options, kind: Kind, since: string, contract: Contract, defaultBranch: string, io: Io) {
  const { total, prs } = await listPastPrs(client, { owner: opts.owner, repo: opts.repo, kind, since, limit: opts.limit });
  io.out(`${kind === 'merged' ? 'Merged' : 'Closed without merging'}: ${total} in the window, reading ${prs.length}.`);
  const items: Judged[] = [];
  for (const raw of prs) {
    try {
      items.push(classify(kind, await rebuildPr(client, raw, { owner: opts.owner, repo: opts.repo, defaultBranch, contract }), contract));
    } catch (error) {
      throw new Error(`Stopped while reading PR #${raw.number}: ${(error as Error).message} (running again reuses what was already read).`, { cause: error });
    }
  }
  return { total, read: prs.length, items };
}

export async function runBacktest(args: readonly string[], io: Io, deps: Deps): Promise<number> {
  const now = deps.now();
  const defaultSince = sixMonthsAgo(now);
  if (args.includes('--help')) {
    BACKTEST_USAGE.forEach(io.out);
    return 0;
  }
  const parsed = parseArgs(args, isoDate(now));
  if (typeof parsed === 'string') {
    io.err(parsed);
    return 2;
  }
  const opts = parsed;
  const since = opts.since ?? defaultSince;

  let bytes: Uint8Array;
  try {
    bytes = readLimited(opts.contractPath);
  } catch (error) {
    if (error instanceof CannotRead) {
      io.err(error.message);
      return 2;
    }
    throw error;
  }
  const result = parseContractText(bytes);
  if (!result.ok) {
    io.err(`${opts.contractPath} is not valid:`);
    result.errors.forEach((e) => io.err(`  - ${e}`));
    return 1;
  }
  const contract = effectiveContract(result.contract, opts.noExemptions);
  const oldWindow = since < defaultSince;

  if (opts.dryRun) {
    if (oldWindow) io.out('Warning: this window reaches back further than six months, so CI facts will mostly be unknown.');
    dryRun(opts, contract, since, now, io);
    return 0;
  }

  const outPath = opts.out ?? `stackkora-backtest-${opts.owner}-${opts.repo}.md`;
  if (!opts.force && deps.exists(outPath)) {
    io.err(`${outPath} already exists. Use --force to overwrite it, or --out to choose another file.`);
    return 2;
  }

  const detailsFile = detailsPath(opts.owner, opts.repo);
  if (opts.privateDetails) {
    if (deps.gitIgnores(detailsFile) === false) {
      io.err('interviews/ is not in .gitignore, so the per-PR details could be committed by mistake. Add "interviews/" to .gitignore first.');
      return 2;
    }
    if (!opts.force && deps.exists(detailsFile)) {
      io.err(`${detailsFile} already exists. Use --force to overwrite it.`);
      return 2;
    }
  }

  try {
    const token = resolveToken(deps.env, deps.gh);
    const client = deps.makeClient(token, defaultCacheDir(deps.env, deps.home));
    if (oldWindow) io.out('Warning: this window reaches back further than six months, so CI facts will mostly be unknown.');

    const before = await client.rateLimit();
    const { defaultBranch } = await checkPublic(client, opts.owner, opts.repo);
    const merged = await readKind(client, opts, 'merged', since, contract, defaultBranch, io);
    const closed = await readKind(client, opts, 'closed', since, contract, defaultBranch, io);
    const cost = costBetween(before, await client.rateLimit());

    const items = [...merged.items, ...closed.items];
    const input = {
      repo: `${opts.owner}/${opts.repo}`,
      generatedAt: now.toISOString(),
      since,
      limitPerKind: opts.limit,
      contractText: new TextDecoder().decode(bytes),
      contract,
      noExemptions: opts.noExemptions,
      seen: opts.seen,
      sampled: { merged: { total: merged.total, read: merged.read }, closed: { total: closed.total, read: closed.read } },
      items,
      usage: client.usage(),
      cost,
      oldWindow,
    };
    deps.writeReport(outPath, renderReport(input), opts.force);
    if (opts.privateDetails) deps.writeReport(detailsFile, renderDetails(input), opts.force);

    const s = summarize(items);
    const line = (label: string, k: Kind) => {
      const x = s[k];
      io.out(`${label}: ${x.held.length} of ${x.judged} judged; could not be judged for missing data: ${x.missingData}`);
    };
    io.out(`Report written to ${outPath}`);
    if (opts.privateDetails) io.out(`Per-PR details (private, never commit): ${detailsFile}`);
    const notJudged = judgedWarning(items);
    if (notJudged !== null) io.out(`Warning: ${notJudged}`);
    line('Merged PRs that would have been held (false alarms)', 'merged');
    line('Closed, unmerged PRs that would have been held (likely saved review time)', 'closed');
    const usage = client.usage();
    const n = (v: number | null) => (v === null ? 'unknown' : String(v));
    io.out(`Rate-limit cost: GraphQL points: ${n(cost.graphql)}, REST points: ${n(cost.core)}, search points: ${n(cost.search)}.`);
    io.out(`Requests: ${usage.requests} (${usage.notModified} answered "not modified", ${usage.cacheHits} reused from the cache).`);
    return 0;
  } catch (error) {
    if (error instanceof TokenError || error instanceof Error) {
      io.err(error.message);
      return 2;
    }
    throw error;
  }
}
