# StackKora backtest: vitejs/vite

Generated 2026-12-09. Window: PRs merged or closed since 2026-06-09. Read 100 of 702 merged PRs and 100 of 385 closed without merging (`--limit 100` means up to 100 merged plus up to 100 closed PRs, most recently updated first).

## Contract used

This contract was applied to every PR. It is a guess at the project's real practice, so other settings give other numbers.

- `accepted_issue`: off
- `size`: off
- `protected_paths`: off
- `required_checks`: Semantic Pull Request \(app 15368\), Build &amp; Test Passed or Skipped \(app 15368\), Lint: node-26, ubuntu-latest \(app 15368\)
- `tests_changed`: code changes must come with test changes \(test paths: \*\*/\*.test.\*, \*\*/\*.spec.\*, \*\*/\*\_test.\*, \*\*/test\_\*.py, \*\*/test/\*\*, \*\*/tests/\*\*, \*\*/\_\_tests\_\_/\*\*\) (warn only: never holds a PR)
- `ai_disclosure`: off
- `competing_pr`: off
- exemptions: none

- Competing PR check is switched off in every backtest: it would need every PR that was open at the time.

<details><summary>The contract file as given</summary>

```yaml
# Held-out test 2. Written ONLY from vitejs/vite's CONTRIBUTING.md, its pull request template and its
# branch ruleset (required checks), before any result was seen. Not an official Vite file. The
# contract is not to be changed after the run (the only edit before the run: accepted_issue set to off,
# because the docs only advise an issue).
version: 1
mode: observe
rules:
  # OFF. The only text is "Ideally, you should open a suggestion issue first, and have it approved
  # before working on it." That is advice, not a rule, and the `contribution welcome` label is not
  # documented as an approval. Treating advice as a hard requirement would hold PRs the maintainers
  # accept in practice (this is what the backtest of other projects taught us).
  accepted_issue: off

  # No size limit is stated.
  size: off

  # No protected path is named.
  protected_paths: off

  # The branch ruleset for `main` (GET /repos/vitejs/vite/rules/branches/main, rule
  # `required_status_checks`): three contexts, all GitHub Actions (integration 15368). Configuration,
  # not a result of any PR.
  required_checks:
    checks:
      - { name: "Semantic Pull Request", app_id: 15368 }
      - { name: "Build & Test Passed or Skipped", app_id: 15368 }
      - { name: "Lint: node-26, ubuntu-latest", app_id: 15368 }

  # CONTRIBUTING.md: "If adding a new feature: Add accompanying test case." and "If fixing a bug: ...
  #   Add appropriate test coverage. If not applicable, explain in the PR description why tests are not
  #   included." (The explanation cannot be checked, so a bug fix without tests counts as a hold.)
  tests_changed: on

  # CONTRIBUTING.md asks for two principles about AI but gives no marker line to look for.
  ai_disclosure: off

  competing_pr: off
```

</details>

## The two numbers

- Merged PRs that would have been held (false alarms): **0 of 53 judged (0.0%)**
  - Could not be judged because data was missing: **0**
  - If every one of those had been held: up to **0 of 53** judged
- Closed, unmerged PRs that would have been held (likely saved review time): **4 of 80 judged (5.0%)**
  - Could not be judged because data was missing: **1**
  - If every one of those had been held: up to **5 of 80** judged
- Waiting for a maintainer's decision (protected paths): merged **0** of 53 judged, closed **0** of 80 judged. These are not holds: the author cannot fix them, and a merged one is not a false alarm.
- Carrying a warning (rules set to warn): merged **17** of 53 judged, closed **16** of 80 judged. Warnings never hold a PR.

"Held" means at least one rule failed. Missing data is never counted as a hold or a pass.

### Merged PRs that would have been held

None.

### Closed, unmerged PRs that would have been held

Most common reasons:

| PRs | Rule | Reason |
| --- | --- | --- |
| 4 | `required_checks` | Required check "…" failed. Fix the problem and push a new commit. |

- [#24350](https://github.com/vitejs/vite/pull/24350) fix: run user resolveId plugins for CSS &#64;import: Required check "Lint: node-26, ubuntu-latest" failed. Fix the problem and push a new commit.
- [#24340](https://github.com/vitejs/vite/pull/24340) Serve large dev sourcemaps as external files above 1 MB: Required check "Semantic Pull Request" failed. Fix the problem and push a new commit.
- [#24235](https://github.com/vitejs/vite/pull/24235) Pull: Required check "Semantic Pull Request" failed. Fix the problem and push a new commit.
- [#24167](https://github.com/vitejs/vite/pull/24167) Fix environment cleanup when server startup fails: Required check "Semantic Pull Request" failed. Fix the problem and push a new commit.

### Warnings

Rules set to `warn` found these. They did not hold any PR.

| PRs | Rule | Reason |
| --- | --- | --- |
| 29 | `tests_changed` | This PR changes source files \("…"\) but no test files. Add or update a test that covers the change. |
| 2 | `tests_changed` | This PR changes source files \("…", "…", "…" and N more\) but no test files. Add or update a test that covers the change. |
| 1 | `tests_changed` | This PR changes source files \("…", "…", "…"\) but no test files. Add or update a test that covers the change. |
| 1 | `tests_changed` | This PR changes source files \("…", "…"\) but no test files. Add or update a test that covers the change. |

### PRs that would have waited for maintainer review

None.

## What happened to every PR

| Group | Merged | Closed |
| --- | --- | --- |
| eligible | 36 | 7 |
| needs-work | 0 | 4 |
| maintainer-review | 0 | 0 |
| approve-ci | 0 | 0 |
| checking | 17 | 69 |
| exempt | 0 | 0 |
| other-base | 0 | 2 |
| draft | 0 | 2 |
| excluded | 47 | 16 |

### Left out before judging

| Reason | Merged | Closed |
| --- | --- | --- |
| bot | 16 | 6 |
| owner | 0 | 0 |
| member | 31 | 10 |
| collaborator | 0 | 0 |
| deleted author | 0 | 0 |

### Exempt (skipped the rules)

None.

### Different base branch: 2 PRs

These did not target today's default branch, so they are not judged (the default may have been renamed since).

### Repeated PRs

The same author sent the same title more than once. Each PR is counted on its own above, so one person re-sending a PR counts several times.

| PRs | Title | Which |
| --- | --- | --- |
| 2 PRs | fix\(server\): deduplicate watch registrations for out-of-root files \(\#23940\) | [#23949](https://github.com/vitejs/vite/pull/23949), [#23963](https://github.com/vitejs/vite/pull/23963) |

## Why PRs were checking

"Missing data" is something that could not be read. "Pending" is something the project does itself, such as a skipped job.

| PRs | Kind | Rule | Reason |
| --- | --- | --- | --- |
| 24 | pending | `required_checks` | The required check "…" was skipped, so it didn't run. Ask a maintainer if it should be allowed to skip. |
| 18 | pending | `required_checks` | No result yet from the expected CI app on the latest commit for: "…". Still running: "…". If checks never start, push a new commit or ask a maintainer. Wait for the checks to finish. |
| 16 | pending | `required_checks` | No result yet from the expected CI app on the latest commit for: "…", "…". If checks never start, push a new commit or ask a maintainer. |
| 12 | pending | `required_checks` | No result yet from the expected CI app on the latest commit for: "…". If checks never start, push a new commit or ask a maintainer. |
| 10 | pending | `required_checks` | No result yet from the expected CI app on the latest commit for: "…". The required check "…" was skipped, so it didn't run. Ask a maintainer if it should be allowed to skip. If checks never start, push a new commit or ask a maintainer. |
| 2 | pending | `required_checks` | No result yet from the expected CI app on the latest commit for: "…", "…". Still running: "…". If checks never start, push a new commit or ask a maintainer. Wait for the checks to finish. |
| 2 | pending | `required_checks` | Still running: "…". Wait for the checks to finish. |
| 1 | missing data | `required_checks` | GitHub returned no CI results for the final commit. Either no CI ran, or GitHub no longer keeps results this old, and the two cannot be told apart. |
| 1 | pending | `required_checks` | No result yet from the expected CI app on the latest commit for: "…". Still running: "…", "…". If checks never start, push a new commit or ask a maintainer. Wait for the checks to finish. |

## How to read this

- Each PR is judged as it stood just before it was merged or closed, using facts rebuilt for that moment.
- **Held** means a rule failed. For a merged PR that is a false alarm. For a PR closed without merging it is probably review time saved.
- **Maintainer-review** means a protected path was changed: the author cannot fix that, so it is not a hold.
- **Approve-ci** and **checking** are not holds. Checking means something was unknown or pending.
- **Exempt** PRs skipped the rules. **Left out** PRs were never judged.

## Limits

- **CI expires.** GitHub drops CI results after some months (on fastify, results older than about 7 to 10 months were gone). Missing CI is unknown, never a pass, so old PRs land in "checking".
- **History is rebuilt, not recorded.** Issue state and labels come from events before the PR ended. A description edited after the end is unknown. Labels on the PR (such as the override label) and the vouched file are not rebuilt.
- **Competing PRs are not checked.** The competing PR warning would need every PR that was open at the time.
- **Who is excluded.** Bots, deleted accounts, owners, members and collaborators are excluded, so these numbers describe outside contributors only. GitHub's role label shows today's role, not the role on the day.
- **The sample is not random.** It is the most recently updated PRs in the window, up to the limit for each kind.
- **Base branch.** PRs that did not target today's default branch are not judged.

## Cost of this run

- Requests: 289 (2 answered "not modified", 0 reused from the GraphQL cache)
- GraphQL points: unknown (a limit window reset during the run)
- REST points: 273
- Search points: unknown (a limit window reset during the run)
