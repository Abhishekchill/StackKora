import type { CheckRun, CommitStatus, PullRequestFacts } from '../facts.ts';
import { matchesName } from '../names.ts';
import { matchesAny } from '../paths.ts';
import { quoteSome } from '../quote.ts';
import { needs, result, type RuleResult, type Settings } from '../result.ts';

type State = 'ok' | 'failed' | 'running' | 'action' | 'missing' | 'skipped';

function stateOf(run: CheckRun | undefined, allowSkipped: boolean): State {
  if (!run) return 'missing';
  if (run.status !== 'completed' || run.conclusion === null) return 'running';
  if (run.conclusion === 'success' || run.conclusion === 'neutral') return 'ok';
  if (run.conclusion === 'skipped') return allowSkipped ? 'ok' : 'skipped';
  return run.conclusion === 'action_required' ? 'action' : 'failed';
}

function stateOfStatus(latest: CommitStatus | undefined): State {
  if (!latest) return 'missing';
  if (latest.state === 'success') return 'ok';
  return latest.state === 'pending' ? 'running' : 'failed';
}

/** The state of a check that stands for several results: the worst one, or missing if there is none. */
function worst(states: readonly State[]): State {
  for (const s of ['failed', 'action', 'running', 'skipped'] as const) if (states.includes(s)) return s;
  return states.length === 0 ? 'missing' : 'ok';
}

/** A creator we trust: one of `creators` if the contract lists some, otherwise any User account (not a Bot, not deleted). */
function trusted(status: CommitStatus, creators: readonly string[] | null): boolean {
  const { creator } = status;
  if (creator === null) return false;
  return creators === null ? !creator.isBot : creators.some((c) => c.toLowerCase() === creator.login.toLowerCase());
}

/**
 * A skipped check did not run, so it is pending, not a pass, unless the project set
 * `allow_skipped` (for example because it skips tests on docs-only PRs). Neutral passes.
 *
 * Each required check is matched by name AND app id, using only results for the
 * PR's latest commit; if it re-ran, the highest id is the latest result.
 *
 * In order: any failure is a fail. Otherwise a check that has not started while
 * GitHub holds a workflow for approval (or that waits for someone to act) is
 * approve-ci. Otherwise anything unfinished or missing is pending. Only a full set
 * of finished, passing checks is a pass.
 */
type RequiredCheck = Settings<'required_checks'>['checks'][number];

/**
 * A check with `when_paths` (its own, else the rule's) is required only if the PR changes
 * a file matching one of them. That is how a project whose CI is path-filtered says so.
 */
function applies(check: RequiredCheck, ruleWhen: readonly string[] | null, files: readonly string[]): boolean {
  const when = check.when_paths ?? ruleWhen;
  return when === null || files.some((f) => matchesAny(when, f));
}

/** Whether any check uses `when_paths`, so that the changed files decide which checks are required. */
export const usesWhenPaths = (settings: Settings<'required_checks'>): boolean =>
  settings.when_paths !== null || settings.checks.some((c) => c.when_paths !== null);

/** The checks required for these changed files. With `null` (files unknown) it is all of them. */
export function applicableChecks(settings: Settings<'required_checks'>, files: readonly string[] | null): RequiredCheck[] {
  return files === null ? [...settings.checks] : settings.checks.filter((c) => applies(c, settings.when_paths, files));
}

export function checkRequiredChecks(settings: Settings<'required_checks'>, facts: PullRequestFacts): RuleResult {
  const { allow_skipped: allowSkipped } = settings;
  if (settings.checks.length === 0) return result('required_checks', 'pass', 'No checks are required.');

  let required = settings.checks;
  if (usesWhenPaths(settings)) {
    // Which checks apply depends on the changed files, so an unknown list means we cannot tell.
    if (!facts.changedFiles.known) return result('required_checks', 'unknown', facts.changedFiles.why);
    const files = facts.changedFiles.value;
    required = applicableChecks(settings, files);
    if (required.length === 0) return result('required_checks', 'pass', 'No required check applies to the files this PR changes.');
  }

  return needs('required_checks', { ci: facts.ci }, ({ ci }) => {
    const current = ci.checkRuns.filter((run) => run.headSha === facts.headSha);
    const held = ci.workflowRuns.some(
      (w) => w.headSha === facts.headSha && w.status === 'completed' && w.conclusion === 'action_required',
    );

    if (required.some((c) => c.status) && ci.statuses === undefined) {
      return result('required_checks', 'unknown', 'The commit statuses were not read, so a required status cannot be judged.');
    }
    const currentStatuses = (ci.statuses ?? []).filter((s) => s.headSha === facts.headSha);
    const ignored = new Map<string, string[]>();

    const checks = required.map((check) => {
      const { name } = check;
      // A name with * stands for several (a version matrix): the latest result of each different name
      // that fits counts, and all of them must pass.
      if (!check.status) {
        const latest = new Map<string, CheckRun>();
        for (const run of current) {
          const best = latest.get(run.name);
          if (run.appId === check.app_id && matchesName(name, run.name) && (!best || run.id > best.id)) latest.set(run.name, run);
        }
        return { name, kind: 'run' as const, state: worst([...latest.values()].map((r) => stateOf(r, allowSkipped))) };
      }
      // Of the statuses with this name from a creator we trust, the highest id is the current one.
      const latest = new Map<string, CommitStatus>();
      for (const s of currentStatuses) {
        if (!matchesName(name, s.context)) continue;
        if (!trusted(s, check.creators)) {
          ignored.set(name, [...(ignored.get(name) ?? []), s.creator?.login ?? '(deleted account)']);
          continue;
        }
        const best = latest.get(s.context);
        if (!best || s.id > best.id) latest.set(s.context, s);
      }
      return { name, kind: 'status' as const, state: worst([...latest.values()].map(stateOfStatus)) };
    });
    const named = (pick: (state: State) => boolean, kind?: 'run' | 'status') =>
      checks.filter((c) => pick(c.state) && (kind === undefined || c.kind === kind)).map((c) => c.name);

    const failed = named((s) => s === 'failed');
    if (failed.length > 0) {
      return result(
        'required_checks',
        'fail',
        failed.length === 1
          ? `Required check ${quoteSome(failed)} failed. Fix the problem and push a new commit.`
          : `Required checks failed: ${quoteSome(failed)}. Fix the problems and push a new commit.`,
      );
    }

    // Only a GitHub Actions run can be held for approval, so a missing status never is.
    const waiting = checks.filter((c) => c.state === 'action' || (c.state === 'missing' && c.kind === 'run' && held)).map((c) => c.name);
    if (waiting.length > 0) {
      return result(
        'required_checks',
        'approve-ci',
        `GitHub is holding this PR's CI until a maintainer approves the run, so ${quoteSome(waiting)} ${waiting.length === 1 ? 'has' : 'have'} not started. Nothing is needed from you.`,
      );
    }

    const missingRuns = named((s) => s === 'missing', 'run');
    const missingStatuses = named((s) => s === 'missing', 'status');
    const skipped = named((s) => s === 'skipped');
    const running = named((s) => s === 'running');
    const ignoredBy = [...new Set(missingStatuses.flatMap((n) => ignored.get(n) ?? []))];
    const anyMissing = missingRuns.length > 0 || missingStatuses.length > 0;
    if (anyMissing || skipped.length > 0 || running.length > 0) {
      const one = skipped.length === 1;
      const parts = [
        missingRuns.length > 0 && `No result yet from the expected CI app on the latest commit for: ${quoteSome(missingRuns)}.`,
        missingStatuses.length > 0 && `No status from a trusted creator yet for: ${quoteSome(missingStatuses)}.`,
        ignoredBy.length > 0 && `Ignored statuses with that name from ${quoteSome(ignoredBy)}.`,
        skipped.length > 0 &&
          `The required ${one ? 'check' : 'checks'} ${quoteSome(skipped)} ${one ? 'was' : 'were'} skipped, so ${one ? 'it' : 'they'} didn't run. Ask a maintainer if ${one ? 'it' : 'they'} should be allowed to skip.`,
        running.length > 0 && `Still running: ${quoteSome(running)}.`,
        anyMissing && 'If checks never start, push a new commit or ask a maintainer.',
        running.length > 0 && 'Wait for the checks to finish.',
      ];
      return result('required_checks', 'pending', parts.filter(Boolean).join(' '));
    }

    return result('required_checks', 'pass', `All required checks passed: ${quoteSome(checks.map((c) => c.name))}.`);
  });
}
