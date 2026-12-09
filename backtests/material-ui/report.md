# StackKora backtest: mui/material-ui

Generated 2026-12-09. Window: PRs merged or closed since 2026-09-12. Read 100 of 640 merged PRs and 65 of 65 closed without merging (`--limit 100` means up to 100 merged plus up to 100 closed PRs, most recently updated first).

## Contract used

This contract was applied to every PR. It is a guess at the project's real practice, so other settings give other numbers.

- `accepted_issue`: off
- `size`: off
- `protected_paths`: off
- `required_checks`: ci/circleci: test\_e2e\_website \(commit status from any User account\), ci/circleci: test\_lint \(commit status from any User account\), ci/circleci: test\_static \(commit status from any User account\), ci/circleci: test\_types \(commit status from any User account\), ci/circleci: test\_bundle\_size\_monitor \(commit status from any User account\), ci/circleci: test\_browser \(commit status from any User account\), …
- `tests_changed`: code changes must come with test changes \(test paths: \*\*/\*.test.\*, \*\*/\*.spec.\*, \*\*/\*\_test.\*, \*\*/test\_\*.py, \*\*/test/\*\*, \*\*/tests/\*\*, \*\*/\_\_tests\_\_/\*\*\)
- `ai_disclosure`: off
- `competing_pr`: off
- exemptions: none

- Competing PR check is switched off in every backtest: it would need every PR that was open at the time.

<details><summary>The contract file as given</summary>

```yaml
# Held-out test. Written ONLY from mui/material-ui's CONTRIBUTING.md, its label list and its branch
# ruleset (the required checks), read on 9 December 2026, before any mui result was seen. Not an official MUI file.
# The contract is not to be changed after the run.
version: 1
mode: observe
rules:
  # CONTRIBUTING.md: "before working on a large change, it's best to open an issue first to
  #   discuss it with the maintainers." and "If your pull request addresses an open issue, make
  #   sure to link the PR to that issue." Both are advice, and no label marks an issue as
  #   approved (the closest, `ready to take`, means "Help wanted. Guidance available."),
  #   so an accepted-issue rule would invent a rule the project does not have.
  accepted_issue: off

  # CONTRIBUTING.md: "When in doubt, keep your pull requests small. For the best chances of being
  #   accepted, don't bundle more than one feature or bug fix per PR." No number is given.
  size: off

  # Nothing in CONTRIBUTING.md names a protected path.
  protected_paths: off

  # CONTRIBUTING.md: "We will only merge a PR when all tests pass." The check names in
  #   CONTRIBUTING.md are out of date (it says `test_unit-1`). The real list is the project's own
  #   branch ruleset for `master` (GET /repos/mui/material-ui/rules/branches/master, rule
  #   `required_status_checks`), read on 9 December 2026. It is configuration, not a result of any
  #   PR. Every context in it is listed here, none left out and none added:
  #   - the ten `ci/circleci: ...` contexts and `argos`, `deploy/netlify` are commit statuses;
  #   - the three `test-dev (...)` contexts are GitHub Actions check runs (integration 15368).
  #   CircleCI statuses are created by a User account (a maintainer; which one varies), so they
  #   need no `creators`. Argos and Netlify are bots, so they are named (their creator names
  #   were read from one commit's status list).
  required_checks:
    checks:
      - { name: "ci/circleci: test_e2e_website", status: true }
      - { name: "ci/circleci: test_lint", status: true }
      - { name: "ci/circleci: test_static", status: true }
      - { name: "ci/circleci: test_types", status: true }
      - { name: "ci/circleci: test_bundle_size_monitor", status: true }
      - { name: "ci/circleci: test_browser", status: true }
      - { name: "ci/circleci: test_e2e", status: true }
      - { name: "ci/circleci: test_unit", status: true }
      - { name: "ci/circleci: test_regressions", status: true }
      - { name: "ci/circleci: test_browser_legacy", status: true }
      - { name: "argos", status: true, creators: ["argos-ci[bot]"] }
      - { name: "deploy/netlify", status: true, creators: ["netlify[bot]"] }
      - { name: "test-dev (ubuntu-latest)", app_id: 15368 }
      - { name: "test-dev (macos-latest)", app_id: 15368 }
      - { name: "test-dev (windows-latest)", app_id: 15368 }

  # CONTRIBUTING.md: "If adding new features or modifying existing ones, you've included tests to
  #   confirm the new behavior." (The label `PR: needs test` exists for the same reason.)
  #   Docs, config and dotfiles are not tested by default.
  tests_changed: on

  # CONTRIBUTING.md has no AI policy.
  ai_disclosure: off

  competing_pr: off
```

</details>

## The two numbers

- Merged PRs that would have been held (false alarms): **8 of 34 judged (23.5%)**
  - Could not be judged because data was missing: **0**
  - If every one of those had been held: up to **8 of 34** judged
- Closed, unmerged PRs that would have been held (likely saved review time): **9 of 30 judged (30.0%)**
  - Could not be judged because data was missing: **4**
  - If every one of those had been held: up to **13 of 30** judged
- Waiting for a maintainer's decision (protected paths): merged **0** of 34 judged, closed **0** of 30 judged. These are not holds: the author cannot fix them, and a merged one is not a false alarm.

"Held" means at least one rule failed. Missing data is never counted as a hold or a pass.

### Merged PRs that would have been held

| PRs | Rule | Reason |
| --- | --- | --- |
| 5 | `tests_changed` | This PR changes source files \("…"\) but no test files. Add or update a test that covers the change. |
| 2 | `tests_changed` | This PR changes source files \("…", "…"\) but no test files. Add or update a test that covers the change. |
| 1 | `tests_changed` | This PR changes source files \("…", "…", "…" and N more\) but no test files. Add or update a test that covers the change. |

- [#49954](https://github.com/mui/material-ui/pull/49954) \[material-ui\] Export the transition types from the package root: This PR changes source files \("packages/mui-material/src/index.d.ts"\) but no test files. Add or update a test that covers the change.
- [#49955](https://github.com/mui/material-ui/pull/49955) \[styled-engine\]\[styled-engine-sc\] Export StyledEngineProviderProps from the package root: This PR changes source files \("packages/mui-styled-engine-sc/src/index.…", "packages/mui-styled-engine/src/index.ts"\) but no test files. Add or update a test that covers the change.
- [#49957](https://github.com/mui/material-ui/pull/49957) \[system\] Export the compose and useThemeProps types from the package root: This PR changes source files \("packages/mui-system/src/index.ts"\) but no test files. Add or update a test that covers the change.
- [#49854](https://github.com/mui/material-ui/pull/49854) \[utils\] Mark the fastDeepAssign license notice as a legal comment: This PR changes source files \("packages/mui-utils/src/fastDeepAssign/fa…"\) but no test files. Add or update a test that covers the change.
- [#49802](https://github.com/mui/material-ui/pull/49802) \[code-infra\] Build packages with tsdown: This PR changes source files \("packages-internal/core-docs/src/AppLayou…", "packages-internal/core-docs/src/DocsApp/…", "packages-internal/core-docs/src/DocsApp/…" and 4 more\) but no test files. Add or update a test that covers the change.
- [#49833](https://github.com/mui/material-ui/pull/49833) \[l10n\] Complete Indonesian \(id-ID\) locale: This PR changes source files \("packages/mui-material/src/locale/idID.ts"\) but no test files. Add or update a test that covers the change.
- [#49806](https://github.com/mui/material-ui/pull/49806) \[internal\] Remove duplicated word in suppressFocusVisible comment in ButtonBase: This PR changes source files \("packages/mui-material/src/ButtonBase/But…"\) but no test files. Add or update a test that covers the change.
- [#49774](https://github.com/mui/material-ui/pull/49774) \[docs\]\[skeleton\] Add aria-busy guidance for loading regions: This PR changes source files \("packages/mui-material/src/Skeleton/Skele…", "packages/mui-material/src/Skeleton/Skele…"\) but no test files. Add or update a test that covers the change.

### Closed, unmerged PRs that would have been held

Most common reasons:

| PRs | Rule | Reason |
| --- | --- | --- |
| 5 | `required_checks` | Required check "…" failed. Fix the problem and push a new commit. |
| 2 | `tests_changed` | This PR changes source files \("…"\) but no test files. Add or update a test that covers the change. |
| 1 | `required_checks` | Required checks failed: "…", "…", "…" and N more. Fix the problems and push a new commit. |
| 1 | `required_checks` | Required checks failed: "…", "…". Fix the problems and push a new commit. |
| 1 | `tests_changed` | This PR changes source files \("…", "…", "…"\) but no test files. Add or update a test that covers the change. |

- [#49848](https://github.com/mui/material-ui/pull/49848) \[snackbar\] Support portaled notifications in open dialogs: Required check "argos" failed. Fix the problem and push a new commit.
- [#49815](https://github.com/mui/material-ui/pull/49815) \[tooltip\] Close when scroll moves the trigger away from the cursor: Required check "ci/circleci: test\_browser" failed. Fix the problem and push a new commit.
- [#48731](https://github.com/mui/material-ui/pull/48731) fix\(Alert\): add high contrast mode border via enhanceHighContrast: This PR changes source files \("packages/mui-material/src/styles/enhance…"\) but no test files. Add or update a test that covers the change.
- [#49055](https://github.com/mui/material-ui/pull/49055) \[typography\] Enforce type checking for responsive typography shorthand in the sx prop: Required checks failed: "ci/circleci: test\_lint", "ci/circleci: test\_static", "ci/circleci: test\_types" and 4 more. Fix the problems and push a new commit.
- [#49750](https://github.com/mui/material-ui/pull/49750) \[autocomplete\] new prop to disable clear on select: Required checks failed: "ci/circleci: test\_static", "argos". Fix the problems and push a new commit. This PR changes source files \("packages/mui-material/src/Autocomplete/A…", "packages/mui-material/src/useAutocomplet…", "packages/mui-material/src/useAutocomplet…"\) but no test files. Add or update a test that covers the change.
- [#49694](https://github.com/mui/material-ui/pull/49694) \[docs\]\[select\] Document multiple Select form submission: Required check "argos" failed. Fix the problem and push a new commit.
- [#49593](https://github.com/mui/material-ui/pull/49593) \[codemod\] Fix CLI crash with yargs 18: This PR changes source files \("packages/mui-codemod/src/codemod.js"\) but no test files. Add or update a test that covers the change.
- [#49200](https://github.com/mui/material-ui/pull/49200) \[FocusTrap\] Skip restoring focus to a node that cannot be focused: Required check "deploy/netlify" failed. Fix the problem and push a new commit.
- [#49148](https://github.com/mui/material-ui/pull/49148) \[autocomplete\] Fix crash when groupBy is set after opening the popup: Required check "ci/circleci: test\_browser" failed. Fix the problem and push a new commit.

### PRs that would have waited for maintainer review

None.

## What happened to every PR

| Group | Merged | Closed |
| --- | --- | --- |
| eligible | 26 | 14 |
| needs-work | 8 | 9 |
| maintainer-review | 0 | 0 |
| approve-ci | 0 | 0 |
| checking | 0 | 7 |
| exempt | 0 | 0 |
| other-base | 1 | 0 |
| draft | 0 | 2 |
| excluded | 65 | 33 |

### Left out before judging

| Reason | Merged | Closed |
| --- | --- | --- |
| bot | 40 | 8 |
| owner | 0 | 0 |
| member | 25 | 24 |
| collaborator | 0 | 0 |
| deleted author | 0 | 1 |

### Exempt (skipped the rules)

None.

### Different base branch: 1 PRs

These did not target today's default branch, so they are not judged (the default may have been renamed since).

### Repeated PRs

The same author sent the same title more than once. Each PR is counted on its own above, so one person re-sending a PR counts several times.

| PRs | Title | Which |
| --- | --- | --- |
| 2 PRs | \[test\]\[l10n\] Test locales through the theme | [#49679](https://github.com/mui/material-ui/pull/49679), [#49692](https://github.com/mui/material-ui/pull/49692) |

## Why PRs were checking

"Missing data" is something that could not be read. "Pending" is something the project does itself, such as a skipped job.

| PRs | Kind | Rule | Reason |
| --- | --- | --- | --- |
| 3 | missing data | `required_checks` | GitHub returned no commit statuses for the final commit. Either none were set, or GitHub no longer keeps them \(they disappear after about N days\), and the two cannot be told apart. |
| 1 | missing data | `required_checks` | GitHub returned no CI results for the final commit. Either no CI ran, or GitHub no longer keeps results this old, and the two cannot be told apart. |
| 1 | pending | `required_checks` | Still running: "…", "…", "…" and N more. Wait for the checks to finish. |
| 1 | pending | `required_checks` | Still running: "…", "…", "…". Wait for the checks to finish. |
| 1 | pending | `required_checks` | Still running: "…", "…". Wait for the checks to finish. |

## How to read this

- Each PR is judged as it stood just before it was merged or closed, using facts rebuilt for that moment.
- **Held** means a rule failed. For a merged PR that is a false alarm. For a PR closed without merging it is probably review time saved.
- **Maintainer-review** means a protected path was changed: the author cannot fix that, so it is not a hold.
- **Approve-ci** and **checking** are not holds. Checking means something was unknown or pending.
- **Exempt** PRs skipped the rules. **Left out** PRs were never judged.

## Limits

- **CI expires.** GitHub drops CI results after some months (on fastify, results older than about 7 to 10 months were gone). Missing CI is unknown, never a pass, so old PRs land in "checking".
- **Commit statuses are kept by GitHub for about 90 days**, much shorter than check runs. A required status on an older PR is missing data ("checking"), never a pass, because none set and expired cannot be told apart.
- **History is rebuilt, not recorded.** Issue state and labels come from events before the PR ended. A description edited after the end is unknown. Labels on the PR (such as the override label) and the vouched file are not rebuilt.
- **Competing PRs are not checked.** The competing PR warning would need every PR that was open at the time.
- **Who is excluded.** Bots, deleted accounts, owners, members and collaborators are excluded, so these numbers describe outside contributors only. GitHub's role label shows today's role, not the role on the day.
- **The sample is not random.** It is the most recently updated PRs in the window, up to the limit for each kind.
- **Base branch.** PRs that did not target today's default branch are not judged.

## Cost of this run

- Requests: 204 (202 answered "not modified", 7 reused from the GraphQL cache)
- GraphQL points: 0
- REST points: 0
- Search points: unknown (a limit window reset during the run)
