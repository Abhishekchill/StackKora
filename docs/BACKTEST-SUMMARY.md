# StackKora backtest summary

StackKora checks outside pull requests (PRs) against a project's own written rules. We replayed
the recent past of five public projects (6 months; material-ui only 3) through it, read-only, judging each PR
just before it was merged or closed. Nothing was posted to any project. The contracts are our reading
of each project's public docs and branch rules, not official files.

**False alarm** = a PR the maintainers merged that StackKora would have held. **Saved review time**
(likely) = a PR the maintainers closed without merging that StackKora would have held, so it never
needed a human. Held means a rule failed. Missing data is counted separately, never as a hold or a pass.

| Project | Status | False alarms (merged held) | Closed unmerged held | Notes |
| --- | --- | --- | --- | --- |
| fastify | seen, contract tuned twice | 0 of 34 (0%) | 5 of 83 (6%) | final contract; first contract: 3 of 32 and 18 of 83 |
| eslint | seen, contract tuned four times | 3 of 63 (4.8%) | 7 of 79 (8.9%), 1 unreadable | first contract: 35 of 63 (56%) and 52 of 79 (66%) |
| material-ui | held-out first run, now seen | 0 of 34 (0%) | 7 of 30 (23%), 5 unreadable | first run: 8 of 34 (24%) and 9 of 30 (30%) |
| vite | held-out first run, now seen | 0 of 53 (0%) | 6 of 80 (7.5%) | first run: 4 of 80. A `*` in the Lint check name (round 3) matched older Node versions and found 2 more failures; 42 of the 80 closed still have no CI result to judge |
| home-assistant | held-out, round 1 was useless | 0 of 82 (0%) | 4 of 22 (18%) | round 1 judged nothing (contract error); numbers are from round 2, which is seen |

The reports in `backtests/` are the final run of each project, regenerated from the cache: they hold
totals and reasons only and name no PR, author or title. The reports of earlier rounds listed individual
PRs and were removed from the tree; the first-run numbers quoted here come from them. A rerun also moves the
sample a little (fastify: 31 merged PRs judged then, 34 now), because the most recently updated PRs change.

Material-ui and the second round of home-assistant and vite are **not** held-out: the contract was
changed after results were seen. Only each project's first run is a held-out test, and that is
the number to trust least in our favour: material-ui's first run had 24% false alarms, and
home-assistant's first run produced no verdicts at all.

## Likely saved review time

Between 5% and 23% of the closed-unmerged PRs we could judge would have been held before a maintainer
spent time on them (the median across projects is about 9%). **We did not measure minutes.** The
honest unit is "PRs a maintainer would not have had to open". A fair guess is a few minutes per PR, so
for a busy project that is minutes per week, not hours. The larger benefit is probably the contributor
being told early and clearly, which we cannot measure here. Most closed PRs in these samples were not
rule failures (abandoned, duplicates, rejected on merit); a rules check cannot touch those.

## What each run taught us

- **fastify**: path-filtered CI left docs-only PRs "waiting" for a check that never runs, and a
  protected file was reported as the author's fault. Fixed with `required_checks.when_paths` and a
  `maintainer-review` status, not by tuning to a number.
- **eslint**: our first contract, written from the docs literally, held 56% of merged PRs. Docs say what
  contributors should do, not what maintainers enforce: an "accepted issue" is demanded only for
  features, not small changes, and tests are not needed for docs, types or comments. Three merged `feat:`
  PRs without a linked issue are still held under the final contract; they may be real exceptions.
- **material-ui**: held-out, first run held 8 of 34 merged PRs. All 8 were `tests_changed` (types, locales,
  comments, build changes). This is why `tests_changed` now **warns by default** and every rule has
  a `hold | warn` level. Its CONTRIBUTING.md names stale checks; the real required checks came from its
  branch ruleset. GitHub keeps commit statuses only about 90 days, so 5 older closed PRs could not be judged.
- **vite**: ruleset check "Build & Test Passed or Skipped" ends `skipped` on PRs that need no build, and
  GitHub counts that as passing. Our first contract treated it as pending, so 17 merged PRs sat in
  "checking". Round 2 (`allow_skipped`) fixed that, and the headline did not move. 62 closed PRs never
  got a required result at all (probably CI never ran for first-time contributors), so the 5% is a floor.
- **home-assistant**: the ruleset lists `ha-bot` with an app ID. It is a commit status, not a check run,
  so our held-out contract could never pass it and **all 104 PRs ended up "checking"**. A required-checks
  rule from a ruleset needs a check-versus-status lookup. That is a defect in how we wrote the contract,
  found only because the result was empty. 72 of the closed PRs were drafts, which are not judged.

## What this does and does not show

- Samples are the most recently updated PRs, not random, and are capped at 100 of each kind. Bots and
  maintainers (12% to 60% of PRs, depending on the project) are left out, as StackKora would leave them out.
- Facts are rebuilt as of the merge time from what GitHub still keeps; old statuses and some data
  are gone. Those PRs are reported as unreadable, not guessed.
- Every project needed its contract fixed once after the first look. A project's first contract
  will probably be wrong too, so the product starts in `observe` mode and shows the maintainer these
  numbers before it does anything.
- Most false alarms we found in first runs came from contract rules that were too strict (tests,
  skipped checks, an issue demanded for every change), not from engine mistakes. After tuning, the only
  false alarms left are the three eslint `feat:` PRs above.
