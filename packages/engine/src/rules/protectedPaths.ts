import type { PullRequestFacts } from '../facts.ts';
import { matchesAny } from '../paths.ts';
import { quoteSome } from '../quote.ts';
import { needs, result, type RuleResult, type Settings } from '../result.ts';

export function checkProtectedPaths(patterns: Settings<'protected_paths'>, facts: PullRequestFacts): RuleResult {
  return needs('protected_paths', { files: facts.changedFiles }, ({ files }) => {
    if (patterns.length === 0) return result('protected_paths', 'pass', 'No protected paths are configured.');

    const hits = files.filter((file) => matchesAny(patterns, file));
    if (hits.length === 0) return result('protected_paths', 'pass', 'No protected files are changed.');

    const what = hits.length === 1 ? 'a protected file' : `${hits.length} protected files`;
    const remove = hits.length === 1 ? 'this change' : 'these changes';
    return result(
      'protected_paths',
      'fail',
      `This PR changes ${what}: ${quoteSome(hits)}. Protected files are changed by maintainers only. Remove ${remove} from the PR, or ask a maintainer.`,
    );
  });
}
