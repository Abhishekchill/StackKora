import type { CheckRun, PullRequestFacts } from '../facts.ts';
import { quoteSome } from '../quote.ts';
import { needs, result, type RuleResult, type Settings } from '../result.ts';

const PASSING = new Set(['success', 'neutral', 'skipped']); // as GitHub itself treats required checks

type State = 'ok' | 'failed' | 'running' | 'action' | 'missing';

function stateOf(run: CheckRun | undefined): State {
  if (!run) return 'missing';
  if (run.status !== 'completed' || run.conclusion === null) return 'running';
  if (PASSING.has(run.conclusion)) return 'ok';
  return run.conclusion === 'action_required' ? 'action' : 'failed';
}

/**
 * Each required check is matched by name AND app id, using only results for the
 * PR's latest commit; if it re-ran, the highest id is the latest result.
 *
 * In order: any failure is a fail. Otherwise a check that has not started while
 * GitHub holds a workflow for approval (or that waits for someone to act) is
 * approve-ci. Otherwise anything unfinished or missing is pending. Only a full set
 * of finished, passing checks is a pass.
 */
export function checkRequiredChecks(required: Settings<'required_checks'>, facts: PullRequestFacts): RuleResult {
  return needs('required_checks', { ci: facts.ci }, ({ ci }) => {
    if (required.length === 0) return result('required_checks', 'pass', 'No checks are required.');

    const current = ci.checkRuns.filter((run) => run.headSha === facts.headSha);
    const held = ci.workflowRuns.some(
      (w) => w.headSha === facts.headSha && w.status === 'completed' && w.conclusion === 'action_required',
    );

    const checks = required.map(({ name, app_id }) => {
      let latest: CheckRun | undefined;
      for (const run of current) {
        if (run.name === name && run.appId === app_id && (!latest || run.id > latest.id)) latest = run;
      }
      return { name, state: stateOf(latest) };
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
    const running = named((s) => s === 'running');
    if (missing.length > 0 || running.length > 0) {
      const parts = [
        missing.length > 0 && `No result yet from the expected CI app on the latest commit for: ${quoteSome(missing)}.`,
        running.length > 0 && `Still running: ${quoteSome(running)}.`,
        missing.length > 0 && 'If checks never start, push a new commit or ask a maintainer.',
        running.length > 0 && 'Wait for the checks to finish.',
      ];
      return result('required_checks', 'pending', parts.filter(Boolean).join(' '));
    }

    return result('required_checks', 'pass', `All required checks passed: ${quoteSome(checks.map((c) => c.name))}.`);
  });
}
