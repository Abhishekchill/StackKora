import type { CheckRun, PullRequestFacts } from '../facts.ts';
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

    const checks = required.map(({ name, app_id }) => {
      let latest: CheckRun | undefined;
      for (const run of current) {
        if (run.name === name && run.appId === app_id && (!latest || run.id > latest.id)) latest = run;
      }
      return { name, state: stateOf(latest, allowSkipped) };
    });
    const named = (pick: (state: State) => boolean) => checks.filter((c) => pick(c.state)).map((c) => c.name);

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

    const waiting = named((s) => s === 'action' || (s === 'missing' && held));
    if (waiting.length > 0) {
      return result(
        'required_checks',
        'approve-ci',
        `GitHub is holding this PR's CI until a maintainer approves the run, so ${quoteSome(waiting)} ${waiting.length === 1 ? 'has' : 'have'} not started. Nothing is needed from you.`,
      );
    }

    const missing = named((s) => s === 'missing');
    const skipped = named((s) => s === 'skipped');
    const running = named((s) => s === 'running');
    if (missing.length > 0 || skipped.length > 0 || running.length > 0) {
      const one = skipped.length === 1;
      const parts = [
        missing.length > 0 && `No result yet from the expected CI app on the latest commit for: ${quoteSome(missing)}.`,
        skipped.length > 0 &&
          `The required ${one ? 'check' : 'checks'} ${quoteSome(skipped)} ${one ? 'was' : 'were'} skipped, so ${one ? 'it' : 'they'} didn't run. Ask a maintainer if ${one ? 'it' : 'they'} should be allowed to skip.`,
        running.length > 0 && `Still running: ${quoteSome(running)}.`,
        missing.length > 0 && 'If checks never start, push a new commit or ask a maintainer.',
        running.length > 0 && 'Wait for the checks to finish.',
      ];
      return result('required_checks', 'pending', parts.filter(Boolean).join(' '));
    }

    return result('required_checks', 'pass', `All required checks passed: ${quoteSome(checks.map((c) => c.name))}.`);
  });
}
