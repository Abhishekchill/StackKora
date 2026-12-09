# StackKora backtest: fastify/fastify

Generated 2026-12-09. Window: PRs merged or closed since 2026-06-09. Read 100 of 239 merged PRs and 100 of 119 closed without merging (up to 100 of each, most recently updated first).

## Contract used

This contract was applied to every PR. It is a guess at the project's real practice, so other settings give other numbers.

- `accepted_issue`: off
- `size`: at most 20 files and 400 changed lines
- `protected_paths`: no changes to .github/workflows/\*\*
- `required_checks`: test-unit \(24, ubuntu-latest\) \(app 15368\)
- `tests_changed`: code changes must come with test changes \(test paths: \*\*/\*.test.\*, \*\*/\*.spec.\*, \*\*/\*\_test.\*, \*\*/test\_\*.py, \*\*/test/\*\*, \*\*/tests/\*\*, \*\*/\_\_tests\_\_/\*\*\)
- `ai_disclosure`: off
- `competing_pr`: off
- exemptions: none

- Competing PR check is switched off in every backtest: it would need every PR that was open at the time.

<details><summary>The contract file as given</summary>

```yaml
# A guess at fastify/fastify's real practice, for a backtest. Not an official fastify file.
version: 1
mode: observe
rules:
  accepted_issue: off          # no triage label; only about a third of outside PRs link an issue
  size:
    max_files: 20              # about twice the 90th percentile of merged PRs (11 files, 207 lines)
    max_lines: 400
  protected_paths:
    - ".github/workflows/**"
  required_checks:             # CI is path-filtered: this one runs on code PRs only
    - { name: "test-unit (24, ubuntu-latest)", app_id: 15368 }
  tests_changed:
    ignore_paths: ["**/*.md", "docs/**", ".github/**", "package.json"]
  ai_disclosure: off
  competing_pr: off
```

</details>

## The two numbers

- Merged PRs that would have been held (false alarms): **3 of 32 judged (9.4%)**
  - Could not be judged because data was missing: **0**
  - If every one of those had been held: up to **3 of 32** judged
- Closed, unmerged PRs that would have been held (likely saved review time): **18 of 83 judged (21.7%)**
  - Could not be judged because data was missing: **0**
  - If every one of those had been held: up to **18 of 83** judged

"Held" means at least one rule failed. Missing data is never counted as a hold or a pass.

### Merged PRs that would have been held

| PRs | Rule | Reason |
| --- | --- | --- |
| 2 | `protected_paths` | This PR changes a protected file: "…". Protected files are changed by maintainers only. Remove this change from the PR, or ask a maintainer. |
| 1 | `tests_changed` | This PR changes source files \("…"\) but no test files. Add or update a test that covers the change. |

- [#6966](https://github.com/fastify/fastify/pull/6966) docs: fix broken links in Style-Guide.md: This PR changes a protected file: ".github/workflows/links-check.yml". Protected files are changed by maintainers only. Remove this change from the PR, or ask a maintainer.
- [#6996](https://github.com/fastify/fastify/pull/6996) chore: npm ignore remaining agent files: This PR changes source files \(".npmignore"\) but no test files. Add or update a test that covers the change.
- [#6877](https://github.com/fastify/fastify/pull/6877) ci\(links-check\): pin linkinator server root to the workspace: This PR changes a protected file: ".github/workflows/links-check.yml". Protected files are changed by maintainers only. Remove this change from the PR, or ask a maintainer.

### Closed, unmerged PRs that would have been held

Most common reasons:

| PRs | Rule | Reason |
| --- | --- | --- |
| 9 | `size` | This PR changes N lines \(N added, N removed\), but the limit is N. Split it into smaller pull requests. |
| 6 | `tests_changed` | This PR changes source files \("…"\) but no test files. Add or update a test that covers the change. |
| 3 | `protected_paths` | This PR changes N protected files: "…", "…", "…". Protected files are changed by maintainers only. Remove these changes from the PR, or ask a maintainer. |
| 1 | `required_checks` | Required check "…" failed. Fix the problem and push a new commit. |
| 1 | `protected_paths` | This PR changes a protected file: "…". Protected files are changed by maintainers only. Remove this change from the PR, or ask a maintainer. |
| 1 | `size` | This PR changes N files, but the limit is N. This PR changes N lines \(N added, N removed\), but the limit is N. Split it into smaller pull requests. |

- [#6928](https://github.com/fastify/fastify/pull/6928) Add requestLogLevel: customize the log level of automatic request logs: This PR changes 29 files, but the limit is 20. This PR changes 747 lines \(535 added, 212 removed\), but the limit is 400. Split it into smaller pull requests.
- [#6971](https://github.com/fastify/fastify/pull/6971) docs: add Express to Fastify migration guide: This PR changes 691 lines \(691 added, 0 removed\), but the limit is 400. Split it into smaller pull requests.
- [#7002](https://github.com/fastify/fastify/pull/7002) fix: exclude .pi/ from the published package: This PR changes source files \(".npmignore"\) but no test files. Add or update a test that covers the change.
- [#7204](https://github.com/fastify/fastify/pull/7204) perf\(route\): guard keepAliveConnections tracking on request hot path: This PR changes source files \("lib/route.js"\) but no test files. Add or update a test that covers the change.
- [#6844](https://github.com/fastify/fastify/pull/6844) docs: add Express to Fastify migration guide: This PR changes 545 lines \(545 added, 0 removed\), but the limit is 400. Split it into smaller pull requests.
- [#6847](https://github.com/fastify/fastify/pull/6847) docs: add Express to Fastify migration guide: This PR changes 717 lines \(717 added, 0 removed\), but the limit is 400. Split it into smaller pull requests.
- [#6870](https://github.com/fastify/fastify/pull/6870) docs: add Express to Fastify migration guide: This PR changes 544 lines \(544 added, 0 removed\), but the limit is 400. Split it into smaller pull requests.
- [#6840](https://github.com/fastify/fastify/pull/6840) docs: add Express to Fastify migration guide: This PR changes 529 lines \(529 added, 0 removed\), but the limit is 400. Split it into smaller pull requests.
- [#6883](https://github.com/fastify/fastify/pull/6883) Update MIEMBROS.txt and enhance APR-1 auditor workflow: This PR changes 3 protected files: ".github/workflows/apr-1-auditor.yml", ".github/workflows/ci.yml", ".github/workflows/pull-request-title.yml". Protected files are changed by maintainers only. Remove these changes from the PR, or ask a maintainer. This PR changes source files \("MIEMBROS.txt"\) but no test files. Add or update a test that covers the change.
- [#6885](https://github.com/fastify/fastify/pull/6885) Danos2 la venganza: This PR changes 3 protected files: ".github/workflows/apr-1-auditor.yml", ".github/workflows/ci.yml", ".github/workflows/pull-request-title.yml". Protected files are changed by maintainers only. Remove these changes from the PR, or ask a maintainer. This PR changes source files \("MIEMBROS.txt"\) but no test files. Add or update a test that covers the change.
- [#6884](https://github.com/fastify/fastify/pull/6884) Juanita daños1: This PR changes 3 protected files: ".github/workflows/apr-1-auditor.yml", ".github/workflows/ci.yml", ".github/workflows/pull-request-title.yml". Protected files are changed by maintainers only. Remove these changes from the PR, or ask a maintainer. This PR changes source files \("MIEMBROS.txt"\) but no test files. Add or update a test that covers the change.
- [#7033](https://github.com/fastify/fastify/pull/7033) fix: align request.signal cancellation with the response lifecycle: This PR changes 1004 lines \(969 added, 35 removed\), but the limit is 400. Split it into smaller pull requests.
- [#6811](https://github.com/fastify/fastify/pull/6811) feat: validate route params against schema at startup: This PR changes 466 lines \(380 added, 86 removed\), but the limit is 400. Split it into smaller pull requests.
- [#7076](https://github.com/fastify/fastify/pull/7076) docs: add ecosystem tool tags for plugins/middleware: This PR changes a protected file: ".github/workflows/lint-ecosystem-order.y…". Protected files are changed by maintainers only. Remove this change from the PR, or ask a maintainer.
- [#7031](https://github.com/fastify/fastify/pull/7031) fix: omit trailers on bodyless status codes: Required check "test-unit \(24, ubuntu-latest\)" failed. Fix the problem and push a new commit.
- [#6815](https://github.com/fastify/fastify/pull/6815) feat: add reply.noContent\(\) and rename kRouteContext to kRouteCtx: This PR changes 511 lines \(395 added, 116 removed\), but the limit is 400. Split it into smaller pull requests.
- [#6721](https://github.com/fastify/fastify/pull/6721) docs: tutorials introduction: This PR changes 426 lines \(426 added, 0 removed\), but the limit is 400. Split it into smaller pull requests.
- [#6985](https://github.com/fastify/fastify/pull/6985) fix\(types\): preserve \`this\` binding in RouteShorthandHook: This PR changes source files \("types/route.d.ts"\) but no test files. Add or update a test that covers the change.

## What happened to every PR

| Group | Merged | Closed |
| --- | --- | --- |
| eligible | 14 | 13 |
| needs-work | 3 | 18 |
| approve-ci | 0 | 0 |
| checking | 15 | 52 |
| exempt | 0 | 0 |
| other-base | 0 | 1 |
| draft | 0 | 2 |
| excluded | 68 | 14 |

### Left out before judging

| Reason | Merged | Closed |
| --- | --- | --- |
| bot | 23 | 2 |
| owner | 0 | 0 |
| member | 45 | 12 |
| collaborator | 0 | 0 |
| deleted author | 0 | 0 |

### Exempt (skipped the rules)

None.

### Different base branch: 1 PRs

These did not target today's default branch, so they are not judged (the default may have been renamed since).

## Why PRs were checking

"Missing data" is something that could not be read. "Pending" is something the project does itself, such as a skipped job.

| PRs | Kind | Rule | Reason |
| --- | --- | --- | --- |
| 67 | pending | `required_checks` | No result yet from the expected CI app on the latest commit for: "…". If checks never start, push a new commit or ask a maintainer. |

## How to read this

- Each PR is judged as it stood just before it was merged or closed, using facts rebuilt for that moment.
- **Held** means a rule failed. For a merged PR that is a false alarm. For a PR closed without merging it is probably review time saved.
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

- Requests: 239 (118 answered "not modified", 8 reused from the GraphQL cache)
- GraphQL points: 0
- REST points: 119
- Search points: unknown (a limit window reset during the run)
