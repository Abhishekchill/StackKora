import { parseContract, type Contract } from './contract.ts';
import { matchesName } from './names.ts';
import { matchesAny, matchesPath } from './paths.ts';
import { count, listSome, quote } from './quote.ts';

/**
 * Onboarding checks: does a contract fit the repository it will run on? This reads a sample of
 * recent PRs (as plain data, already fetched) and reports what would never work, each with the
 * exact fix. Pure: no network. Anything it cannot tell is "unknown", never "ok".
 */

export type DoctorRun = { id: number; name: string; appId: number; completed: boolean; conclusion: string | null };
export type DoctorStatus = { context: string; creator: { login: string; isBot: boolean } | null };
/** `files` is null when the PR's changed files could not be read in full. */
export type DoctorPr = { number: number; files: readonly string[] | null; runs: readonly DoctorRun[]; statuses: readonly DoctorStatus[] };

export type DoctorInput = {
  contract: Contract;
  prs: readonly DoctorPr[];
  /** Every label in the repository, or null if they could not all be read. */
  labels: readonly string[] | null;
  /** Every file in the repository, or null if the list could not be read in full. */
  repoFiles: readonly string[] | null;
};

export type Finding = {
  area: 'checks' | 'labels' | 'paths';
  /** `advice` is not a failure: something that will break later, or could be better. */
  level: 'ok' | 'problem' | 'unknown' | 'advice';
  /** Where in the contract, for example `rules.required_checks "Lint"`. */
  where: string;
  message: string;
  /** What to write or do instead. Null for ok and for unknown. */
  fix: string | null;
};

const GITHUB_ACTIONS = 15368;
/** "Often" means at least this share of the PRs, and at least this many of them. */
const OFTEN_SHARE = 0.25;
const OFTEN_MIN = 2;
const MAX_SUGGESTED_PATTERNS = 5;
const MAX_TOP_LEVEL = 12;
const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?(?:\[bot\])?$/;

type Check = NonNullable<Contract['rules']['required_checks']>['checks'][number];

const often = (n: number, of: number) => n >= OFTEN_MIN && n >= OFTEN_SHARE * of;
const appName = (id: number) => (id === GITHUB_ACTIONS ? 'GitHub Actions' : `app ${id}`);
const hasCi = (pr: DoctorPr) => pr.runs.length > 0 || pr.statuses.length > 0;
/** A contract value is written back in a fix with JSON quoting, which is also valid YAML. */
const yaml = (text: string) => JSON.stringify(text);
const flat = (text: string) => text.toLowerCase().replaceAll(/[^a-z0-9]/g, '');

/** Names that look like `wanted`: the same letters and digits, or one inside the other. Quoted, because they come from outside. */
function similar(wanted: string, candidates: Iterable<string>, max = 3): string[] {
  const w = flat(wanted);
  const found = new Set<string>();
  if (w.length === 0) return [];
  for (const c of candidates) {
    const f = flat(c);
    if (f.length > 0 && (f === w || (Math.min(f.length, w.length) >= 4 && (f.includes(w) || w.includes(f))))) found.add(c);
    if (found.size >= max) break;
  }
  return [...found];
}

const appliesTo = (check: Check, ruleWhen: readonly string[] | null, pr: DoctorPr): boolean => {
  const when = check.when_paths ?? ruleWhen;
  return when === null || pr.files === null || pr.files.some((f) => matchesAny(when, f));
};

/** `src/a.ts` becomes `src/**`; a file at the top stays as it is. */
const areaOf = (path: string) => (path.includes('/') ? `${path.slice(0, path.indexOf('/'))}/**` : path);

/**
 * Path patterns that tell the PRs where a check ran from the ones where it did not, or null if no
 * short list does. A pattern is a top-level folder that only the first group touched, and every PR
 * in the first group must touch one. PRs with unknown files are left out.
 */
function separating(ran: readonly DoctorPr[], notRan: readonly DoctorPr[]): string[] | null {
  const a = ran.filter((p) => p.files !== null);
  const b = notRan.filter((p) => p.files !== null);
  if (a.length === 0 || b.length === 0) return null;
  const off = new Set(b.flatMap((p) => (p.files ?? []).map(areaOf)));
  const candidates = [...new Set(a.flatMap((p) => (p.files ?? []).map(areaOf)).filter((x) => !off.has(x)))].sort();
  // No candidates at all also ends in null below: a PR that ran the check can then touch none.
  if (candidates.length > MAX_SUGGESTED_PATTERNS) return null;
  return a.every((p) => (p.files ?? []).some((f) => matchesAny(candidates, f))) ? candidates : null;
}

const yamlList = (items: readonly string[]) => `[${items.map(yaml).join(', ')}]`;

/** The trusted spelling of a creator in a fix: only names that look like a GitHub login. */
const safeLogins = (logins: Iterable<string>) => [...new Set([...logins].filter((l) => LOGIN.test(l)))].sort();

const isDigit = (c: string) => c >= '0' && c <= '9';
const isLetter = (c: string) => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z');

/**
 * The name with every version number (`26`, `22.x`, `3.12`, `24.04`) replaced by `*`, or null if it has
 * none or already has a `*`. A number between two letters (`e2e`, `i18n`, `k8s`) is part of a word.
 */
export function versionedPattern(name: string): string | null {
  if (name.includes('*')) return null;
  let out = '';
  let found = false;
  let i = 0;
  while (i < name.length) {
    const c = name.charAt(i);
    if (!isDigit(c)) {
      out += c;
      i++;
      continue;
    }
    let end = i;
    while (isDigit(name.charAt(end))) end++;
    for (;;) {
      const next = name.charAt(end + 1);
      if (name.charAt(end) === '.' && (isDigit(next) || (next === 'x' && !isLetter(name.charAt(end + 2))))) {
        end += 2;
        while (isDigit(name.charAt(end))) end++;
      } else break;
    }
    if (isLetter(name.charAt(i - 1)) && isLetter(name.charAt(end))) out += name.slice(i, end);
    else {
      out += '*';
      found = true;
    }
    i = end;
  }
  return found ? out : null;
}

function checkFindings(input: DoctorInput): Finding[] {
  const rule = input.contract.rules.required_checks;
  if (rule === null || rule.checks.length === 0) return [];
  const withCi = input.prs.filter(hasCi);
  if (withCi.length === 0) {
    return [
      {
        area: 'checks',
        level: 'unknown',
        where: 'rules.required_checks',
        message: `None of the ${count(input.prs.length, 'recent PR')} has any CI results, so the required checks cannot be compared with what the project really runs.`,
        fix: 'Run this again once some PRs have run CI (a PR from a fork may be waiting for approval).',
      },
    ];
  }

  const runNames = new Map<string, Set<number>>();
  const statusNames = new Map<string, DoctorStatus[]>();
  for (const pr of withCi) {
    for (const r of pr.runs) runNames.set(r.name, (runNames.get(r.name) ?? new Set()).add(r.appId));
    for (const s of pr.statuses) statusNames.set(s.context, [...(statusNames.get(s.context) ?? []), s]);
  }
  /** The apps that made a check run whose name fits `pattern` (a name without * fits only itself). */
  const appsFor = (pattern: string) => new Set([...runNames].filter(([n]) => matchesName(pattern, n)).flatMap(([, apps]) => [...apps]));
  const statusesFor = (pattern: string) => [...statusNames].filter(([n]) => matchesName(pattern, n)).flatMap(([, list]) => list);

  const checkFinding = (check: Check, i: number): Finding => {
    const where = `rules.required_checks.checks[${i}] ${quote(check.name)}`;
    const name = yaml(check.name);
    const relevant = withCi.filter((pr) => appliesTo(check, rule.when_paths, pr));
    if (relevant.length === 0) {
      return {
        area: 'checks',
        level: 'unknown',
        where,
        message: `None of the ${count(withCi.length, 'recent PR')} with CI results touched the paths this check is limited to (when_paths), so it cannot be compared.`,
        fix: null,
      };
    }

    const notSeen = (): Finding => {
      const close = similar(check.name, [...runNames.keys(), ...statusNames.keys()]);
      const hint =
        close.length > 0
          ? `Did you mean ${listSome(close.map(quote), 3, ' or ')}? Copy the name exactly as it appears on a PR's checks list.`
          : "Copy the name exactly as it appears on a recent PR's checks list. If the check only runs for some paths, add when_paths.";
      return { area: 'checks', level: 'problem', where, message: `Required check ${quote(check.name)} was never seen on the ${count(relevant.length, 'recent PR')} it applies to, so every PR would wait for it forever.`, fix: hint };
    };

    if (check.status) {
      const seen = relevant.map((pr) => ({ pr, made: pr.statuses.filter((s) => matchesName(check.name, s.context)) })).filter((x) => x.made.length > 0);
      if (seen.length === 0) {
        const asRun = [...appsFor(check.name)];
        if (asRun.length > 0) {
          return {
            area: 'checks',
            level: 'problem',
            where,
            message: `${quote(check.name)} is a check run (${asRun.map(appName).join(', ')}) in this repository, not a commit status.`,
            fix: `Write it as ${asRun.length === 1 ? `{ name: ${name}, app_id: ${asRun[0]} }` : `a check run with the app id of the CI you mean (seen: ${asRun.join(', ')})`}.`,
          };
        }
        return notSeen();
      }
      const everyone = seen.flatMap((x) => x.made);
      const trusted = (s: DoctorStatus) => s.creator !== null && (check.creators === null ? !s.creator.isBot : check.creators.some((c) => c.toLowerCase() === (s.creator?.login ?? '').toLowerCase()));
      const good = seen.filter((x) => x.made.some(trusted));
      if (good.length === 0) {
        const makers = [...new Set(everyone.map((s) => s.creator?.login ?? '(deleted account)'))];
        const logins = safeLogins(everyone.flatMap((s) => (s.creator === null ? [] : [s.creator.login])));
        const bots = everyone.some((s) => s.creator?.isBot);
        return {
          area: 'checks',
          level: 'problem',
          where,
          message:
            check.creators === null
              ? `Commit status ${quote(check.name)} was made only by ${listSome(makers.map(quote))}${bots ? ' (a Bot, which is not trusted unless named in creators)' : ''}, so it would never count.`
              : `Commit status ${quote(check.name)} was made by ${listSome(makers.map(quote))}, none of whom is in creators, so it would never count.`,
          fix: logins.length > 0 ? `Set creators: ${yamlList(logins)} on this check.` : 'Name the account that makes this status in creators.',
        };
      }
      return okFinding(where, `commit status, seen on ${good.length} of ${relevant.length} PRs that have CI results.`);
    }

    // A check run: matched by name (a name with * stands for several) and app id.
    const exact = relevant.map((pr) => ({ pr, mine: pr.runs.filter((r) => matchesName(check.name, r.name) && r.appId === check.app_id) }));
    const present = exact.filter((x) => x.mine.length > 0);
    if (present.length === 0) {
      const apps = [...appsFor(check.name)].filter((id) => id !== check.app_id);
      if (apps.length > 0) {
        return {
          area: 'checks',
          level: 'problem',
          where,
          message: `${quote(check.name)} exists, but from ${listSome(apps.map(appName))}, not ${appName(check.app_id ?? 0)}.`,
          fix: apps.length === 1 ? `Write it as { name: ${name}, app_id: ${apps[0]} }.` : `Set app_id to the CI you mean (seen: ${apps.join(', ')}).`,
        };
      }
      const asStatus = statusesFor(check.name);
      if (asStatus.length > 0) {
        const logins = safeLogins(asStatus.flatMap((s) => (s.creator === null ? [] : [s.creator.login])));
        const makers = [...new Set(asStatus.map((s) => s.creator?.login ?? '(deleted account)'))];
        return {
          area: 'checks',
          level: 'problem',
          where,
          message: `${quote(check.name)} is a commit status (made by ${listSome(makers.map(quote))}), not a check run, so no check run will ever match it.`,
          fix: logins.length > 0 ? `Write it as { name: ${name}, status: true, creators: ${yamlList(logins)} }.` : `Write it as { name: ${name}, status: true } and name the creator in creators.`,
        };
      }
      return notSeen();
    }

    // For each different name only the latest run counts; a PR counts as skipped if any of them was.
    const wasSkipped = (mine: readonly DoctorRun[]) => {
      const latest = new Map<string, DoctorRun>();
      for (const r of mine) if (r.id > (latest.get(r.name)?.id ?? -1)) latest.set(r.name, r);
      return [...latest.values()].some((r) => r.conclusion === 'skipped');
    };
    const skipped = present.filter((x) => wasSkipped(x.mine));
    const missing = exact.filter((x) => x.mine.length === 0);
    const ranPrs = present.filter((x) => !wasSkipped(x.mine)).map((x) => x.pr);

    if (!rule.allow_skipped && often(skipped.length, present.length)) {
      const paths = separating(ranPrs, skipped.map((x) => x.pr));
      return {
        area: 'checks',
        level: 'problem',
        where,
        message: `${quote(check.name)} was skipped on ${skipped.length} of ${present.length} PRs where it appeared. A skipped check counts as pending, so those PRs would wait for it forever.`,
        fix: `If a skipped run is fine, set allow_skipped: true under rules.required_checks.${paths === null ? '' : ` If it is skipped because of the files changed, set when_paths: ${yamlList(paths)} on this check instead.`}`,
      };
    }
    if (often(missing.length, relevant.length)) {
      const paths = separating(present.map((x) => x.pr), missing.map((x) => x.pr));
      return {
        area: 'checks',
        level: 'problem',
        where,
        message: `${quote(check.name)} appeared on only ${present.length} of ${relevant.length} PRs that have CI results, so PRs without it would wait for it forever.`,
        fix: paths === null ? 'If it only runs for some changes, set when_paths on this check to those paths.' : `Set when_paths: ${yamlList(paths)} on this check.`,
      };
    }
    return okFinding(where, `seen on ${present.length} of ${relevant.length} PRs that have CI results (${appName(check.app_id ?? 0)}).`);
  };

  return rule.checks.flatMap((check, i): Finding[] => {
    const main = checkFinding(check, i);
    const versioned = versionedPattern(check.name);
    if (versioned === null) return [main];
    const others = [...(check.status ? statusNames : runNames).keys()].filter((n) => n !== check.name && matchesName(versioned, n));
    return [
      main,
      {
        area: 'checks',
        level: 'advice',
        where: main.where,
        message: `${quote(check.name)} looks versioned. When the project upgrades, the name changes and every PR would wait for a check that no longer exists.${others.length > 0 ? ` Also seen as ${listSome(others.map(quote))}.` : ''}`,
        fix: `Write it as ${yaml(versioned)} (a * matches any run of characters).`,
      },
    ];
  });
}

const okFinding = (where: string, message: string): Finding => ({ area: 'checks', level: 'ok', where, message, fix: null });

function labelFindings(input: DoctorInput): Finding[] {
  const rule = input.contract.rules.accepted_issue;
  if (rule === null) return [];
  const where = 'rules.accepted_issue.label';
  const label = rule.label;
  if (input.labels === null) {
    return [{ area: 'labels', level: 'unknown', where, message: `The repository has too many labels to read them all, so ${quote(label)} could not be checked.`, fix: null }];
  }
  if (input.labels.some((l) => l.toLowerCase() === label.toLowerCase())) {
    return [{ area: 'labels', level: 'ok', where, message: `The label ${quote(label)} exists.`, fix: null }];
  }
  const close = similar(label, input.labels);
  return [
    {
      area: 'labels',
      level: 'problem',
      where,
      message: `The label ${quote(label)} does not exist in this repository, so no issue could ever be accepted.`,
      fix: close.length > 0 ? `Use one that exists, such as ${listSome(close.map(quote), 3, ' or ')}, or create the label ${quote(label)}.` : `Create the label ${quote(label)} in the repository, or change the label in the contract.`,
    },
  ];
}

/** The patterns the contract wrote itself: a pattern that is one of the defaults for that setting is left alone. */
function writtenPatterns(contract: Contract): { where: string; patterns: readonly string[] }[] {
  const parsed = parseContract({ version: 1, rules: { size: 'on', tests_changed: 'on' } });
  if (!parsed.ok) throw new Error('The default contract is not valid.');
  const d = parsed.contract.rules;
  const r = contract.rules;
  const notDefault = (list: readonly string[], defaults: readonly string[] | undefined) => list.filter((p) => !(defaults ?? []).includes(p));
  const out: { where: string; patterns: readonly string[] }[] = [];
  if (r.protected_paths !== null) out.push({ where: 'rules.protected_paths', patterns: notDefault(r.protected_paths, d.protected_paths ?? []) });
  if (r.accepted_issue?.required_when?.paths) out.push({ where: 'rules.accepted_issue.required_when.paths', patterns: r.accepted_issue.required_when.paths });
  if (r.size !== null) out.push({ where: 'rules.size.ignore', patterns: notDefault(r.size.ignore, d.size?.ignore) });
  if (r.required_checks !== null) {
    if (r.required_checks.when_paths) out.push({ where: 'rules.required_checks.when_paths', patterns: r.required_checks.when_paths });
    r.required_checks.checks.forEach((c, i) => {
      if (c.when_paths) out.push({ where: `rules.required_checks.checks[${i}].when_paths`, patterns: c.when_paths });
    });
  }
  if (r.tests_changed !== null) {
    out.push({ where: 'rules.tests_changed.test_paths', patterns: notDefault(r.tests_changed.test_paths, d.tests_changed?.test_paths) });
    out.push({ where: 'rules.tests_changed.ignore_paths', patterns: notDefault(r.tests_changed.ignore_paths, d.tests_changed?.ignore_paths) });
    if (r.tests_changed.source_paths) out.push({ where: 'rules.tests_changed.source_paths', patterns: r.tests_changed.source_paths });
  }
  return out.filter((x) => x.patterns.length > 0);
}

function pathFindings(input: DoctorInput): Finding[] {
  const { contract, repoFiles } = input;
  const written = writtenPatterns(contract);
  const vouched = contract.exempt.vouched_file;
  if (written.length === 0 && vouched === null) return [];
  if (repoFiles === null) {
    return [{ area: 'paths', level: 'unknown', where: 'paths', message: 'GitHub could not list every file of this repository (it is too large), so the path patterns in the contract were not checked.', fix: null }];
  }
  const top = [...new Set(repoFiles.map((f) => (f.includes('/') ? f.slice(0, f.indexOf('/')) : f)))].sort();
  const here = `The top-level entries are: ${listSome(top.map(quote), MAX_TOP_LEVEL)}.`;
  const out: Finding[] = [];
  for (const { where, patterns } of written) {
    for (const pattern of patterns) {
      if (repoFiles.some((f) => matchesPath(pattern, f))) continue;
      out.push({ area: 'paths', level: 'problem', where, message: `The pattern ${quote(pattern)} matches no file in the repository.`, fix: `Fix the pattern, or remove it. ${here}` });
    }
  }
  if (vouched !== null && !repoFiles.includes(vouched)) {
    out.push({ area: 'paths', level: 'problem', where: 'exempt.vouched_file', message: `The vouched file ${quote(vouched)} is not in the repository.`, fix: `Create ${quote(vouched)} on the default branch, or change the path. ${here}` });
  }
  return out;
}

/** Every finding, grouped by area: checks, labels, paths. */
export function diagnose(input: DoctorInput): Finding[] {
  return [...checkFindings(input), ...labelFindings(input), ...pathFindings(input)];
}
