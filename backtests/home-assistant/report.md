# StackKora backtest: home-assistant/core

Generated 2026-12-09. Window: PRs merged or closed since 2026-06-09. Read 100 of 15033 merged PRs and 100 of 1842 closed without merging (`--limit 100` means up to 100 merged plus up to 100 closed PRs, most recently updated first).

## Contract used

This contract was applied to every PR. It is a guess at the project's real practice, so other settings give other numbers.

- `accepted_issue`: off
- `size`: off
- `protected_paths`: off
- `required_checks`: Collect information &amp; changes data \(app 15368\), Check all requirements \(app 15368\), Check hassfest \(app 15368\), ha-bot \(app 97978\)
- `tests_changed`: only files matching homeassistant/\*\* need tests \(test paths: \*\*/\*.test.\*, \*\*/\*.spec.\*, \*\*/\*\_test.\*, \*\*/test\_\*.py, \*\*/test/\*\*, \*\*/tests/\*\*, \*\*/\_\_tests\_\_/\*\*\) (warn only: never holds a PR)
- `ai_disclosure`: off
- `competing_pr`: off
- exemptions: none

- Competing PR check is switched off in every backtest: it would need every PR that was open at the time.

<details><summary>The contract file as given</summary>

```yaml
# Held-out test 3. Written ONLY from home-assistant/core's CONTRIBUTING.md, its pull request template
# and its branch ruleset (required checks), read on 9 December 2026, before any result was seen. Not
# an official Home Assistant file. The contract is not to be changed after the run.
version: 1
mode: observe
rules:
  # CONTRIBUTING.md: "If you want to suggest a new feature ... please start a discussion". Work is
  # not gated by an approved issue, and no label marks one as approved.
  accepted_issue: off

  # No size limit is stated (the template and CONTRIBUTING.md only advise small, focused PRs).
  size: off

  # No protected path is named.
  protected_paths: off

  # The branch ruleset for `dev` (GET /repos/home-assistant/core/rules/branches/dev, rule
  # `required_status_checks`). Three are GitHub Actions (integration 15368); `ha-bot` is a check run
  # of another GitHub App (integration 97978). Configuration, not a result of any PR.
  required_checks:
    checks:
      - { name: "Collect information & changes data", app_id: 15368 }
      - { name: "Check all requirements", app_id: 15368 }
      - { name: "Check hassfest", app_id: 15368 }
      - { name: "ha-bot", app_id: 97978 }

  # PR template checklist: "Tests have been added to verify that the new code works." and
  # CONTRIBUTING.md: "Ensure tests work." The template's own command, `ruff format homeassistant tests`,
  # shows where the code (`homeassistant`) and the tests (`tests`) live, so only `homeassistant/**`
  # needs tests. (Tests are matched by the default `**/tests/**`.)
  tests_changed:
    source_paths: ["homeassistant/**"]

  # CONTRIBUTING.md has an AI policy (understand what you submit), but no marker line.
  ai_disclosure: off

  competing_pr: off
```

</details>

## The two numbers

- Merged PRs that would have been held (false alarms): **0 of 82 judged (0.0%)**
  - Could not be judged because data was missing: **0**
  - If every one of those had been held: up to **0 of 82** judged
- Closed, unmerged PRs that would have been held (likely saved review time): **0 of 22 judged (0.0%)**
  - Could not be judged because data was missing: **0**
  - If every one of those had been held: up to **0 of 22** judged
- Waiting for a maintainer's decision (protected paths): merged **0** of 82 judged, closed **0** of 22 judged. These are not holds: the author cannot fix them, and a merged one is not a false alarm.
- Carrying a warning (rules set to warn): merged **7** of 82 judged, closed **2** of 22 judged. Warnings never hold a PR.

"Held" means at least one rule failed. Missing data is never counted as a hold or a pass.

### Merged PRs that would have been held

None.

### Closed, unmerged PRs that would have been held

None.

### Warnings

Rules set to `warn` found these. They did not hold any PR.

| PRs | Rule | Reason |
| --- | --- | --- |
| 6 | `tests_changed` | This PR changes source files \("…"\) but no test files. Add or update a test that covers the change. |
| 3 | `tests_changed` | This PR changes source files \("…", "…"\) but no test files. Add or update a test that covers the change. |

### PRs that would have waited for maintainer review

None.

## What happened to every PR

| Group | Merged | Closed |
| --- | --- | --- |
| eligible | 0 | 0 |
| needs-work | 0 | 0 |
| maintainer-review | 0 | 0 |
| approve-ci | 0 | 0 |
| checking | 82 | 22 |
| exempt | 0 | 0 |
| other-base | 0 | 0 |
| draft | 0 | 72 |
| excluded | 18 | 6 |

### Left out before judging

| Reason | Merged | Closed |
| --- | --- | --- |
| bot | 1 | 0 |
| owner | 0 | 0 |
| member | 17 | 6 |
| collaborator | 0 | 0 |
| deleted author | 0 | 0 |

### Exempt (skipped the rules)

None.

### Different base branch: 0 PRs

These did not target today's default branch, so they are not judged (the default may have been renamed since).

### Repeated PRs

The same author sent the same title more than once. Each PR is counted on its own above, so one person re-sending a PR counts several times.

| PRs | Title | Which |
| --- | --- | --- |
| 2 PRs | removed dead icon and dead string fwi | [#186412](https://github.com/home-assistant/core/pull/186412), [#186423](https://github.com/home-assistant/core/pull/186423) |

## Why PRs were checking

"Missing data" is something that could not be read. "Pending" is something the project does itself, such as a skipped job.

| PRs | Kind | Rule | Reason |
| --- | --- | --- | --- |
| 103 | pending | `required_checks` | No result yet from the expected CI app on the latest commit for: "…". If checks never start, push a new commit or ask a maintainer. |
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

- Requests: 365 (2 answered "not modified", 0 reused from the GraphQL cache)
- GraphQL points: 3
- REST points: 353
- Search points: unknown (a limit window reset during the run)
