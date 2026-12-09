import type { PullRequestFacts } from '../facts.ts';
import { matchesAny } from '../paths.ts';
import { quoteSome } from '../quote.ts';
import { needs, result, type RuleResult, type Settings } from '../result.ts';

export function checkProtectedPaths(patterns: Settings<'protected_paths'>, facts: PullRequestFacts): RuleResult {
  return needs('protected_paths', { files: facts.changedFiles }, ({ files }) => {
    if (patterns.length === 0) return result('protected_paths', 'pass', 'No protected paths are configured.');

    const hits = files.filter((file) => matchesAny(patterns, file));
    if (hits.length === 0) return result('protected_paths', 'pass', 'No protected files are changed.');

    const many = hits.length > 1;
    return result(
      'protected_paths',
      'maintainer-review',
      `This PR changes ${many ? `${hits.length} protected files` : 'a protected file'}: ${quoteSome(hits)}. A maintainer has to decide on ${many ? 'them' : 'it'}, so it waits for maintainer review. If you did not mean to change ${many ? 'them' : 'it'}, remove ${many ? 'them' : 'it'} from the PR.`,
    );
  });
}
