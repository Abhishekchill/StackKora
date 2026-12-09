# StackKora backtest: fastify/fastify

Generated 2026-12-09. Window: PRs merged or closed since 2026-06-09. Read 100 of 239 merged PRs and 100 of 119 closed without merging (`--limit 100` means up to 100 merged plus up to 100 closed PRs, most recently updated first).

## Contract used

This contract was applied to every PR. It is a guess at the project's real practice, so other settings give other numbers.

- `accepted_issue`: off
- `size`: at most 20 files and 400 changed lines \(not counted: docs/\*\*, \*\*/\*.md, \*\*/\*.lock, \*\*/package-lock.json, \*\*/npm-shrinkwrap.json, \*\*/pnpm-lock.yaml, \*\*/go.sum\)
- `protected_paths`: changes to .github/workflows/\*\* wait for a maintainer's decision
- `required_checks`: test-unit \(24, ubuntu-latest\) \(app 15368\); all only when the PR changes .github/\*\*, .borp.yaml, .editorconfig, .gitattributes, .gitignore, .gitpod.yml, .markdownlint-cli2.yaml, .npmignore, .npmrc, .prettierignore, LICENSE, build/\*\*, eslint.config.js, examples/\*\*, fastify.d.ts, fastify.js, integration/\*\*, lib/\*\*, package.json, scripts/\*\*, test/\*\*, types/\*\*
- `tests_changed`: code changes must come with test changes \(test paths: \*\*/\*.test.\*, \*\*/\*.spec.\*, \*\*/\*\_test.\*, \*\*/test\_\*.py, \*\*/test/\*\*, \*\*/tests/\*\*, \*\*/\_\_tests\_\_/\*\*\)
- `ai_disclosure`: off
- `competing_pr`: off
- exemptions: none

- Competing PR check is switched off in every backtest: it would need every PR that was open at the time.

<details><summary>The contract file as given</summary>

```yaml
# Second run: the first contract (contract.yml) plus ONLY the new general settings (when_paths here;
# size.ignore uses its new default). Not an official fastify file.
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
    checks:
      - { name: "test-unit (24, ubuntu-latest)", app_id: 15368 }
    # NEW. ci.yml has `pull_request: paths-ignore: [docs/**, "*.md"]`, so the workflow runs when a PR
    # changes any file outside those. when_paths cannot say "not these", so it lists every other
    # top-level entry of the repository (read from the default branch).
    when_paths:
      - ".github/**"
      - ".borp.yaml"
      - ".editorconfig"
      - ".gitattributes"
      - ".gitignore"
      - ".gitpod.yml"
      - ".markdownlint-cli2.yaml"
      - ".npmignore"
      - ".npmrc"
      - ".prettierignore"
      - "LICENSE"
      - "build/**"
      - "eslint.config.js"
      - "examples/**"
      - "fastify.d.ts"
      - "fastify.js"
      - "integration/**"
      - "lib/**"
      - "package.json"
      - "scripts/**"
      - "test/**"
      - "types/**"
  tests_changed:
    ignore_paths: ["**/*.md", "docs/**", ".github/**", "package.json"]
  ai_disclosure: off
  competing_pr: off
```

</details>

## The two numbers

- Merged PRs that would have been held (false alarms): **1 of 32 judged (3.1%)**
  - Could not be judged because data was missing: **0**
  - If every one of those had been held: up to **1 of 32** judged
- Closed, unmerged PRs that would have been held (likely saved review time): **11 of 83 judged (13.3%)**
  - Could not be judged because data was missing: **0**
  - If every one of those had been held: up to **11 of 83** judged
- Waiting for a maintainer's decision (protected paths): merged **2** of 32 judged, closed **1** of 83 judged. These are not holds: the author cannot fix them, and a merged one is not a false alarm.

"Held" means at least one rule failed. Missing data is never counted as a hold or a pass.

### Merged PRs that would have been held

| PRs | Rule | Reason |
| --- | --- | --- |
| 1 | `tests_changed` | This PR changes source files \("…"\) but no test files. Add or update a test that covers the change. |

- [#6996](https://github.com/fastify/fastify/pull/6996) chore: npm ignore remaining agent files: This PR changes source files \(".npmignore"\) but no test files. Add or update a test that covers the change.

### Closed, unmerged PRs that would have been held

Most common reasons:

| PRs | Rule | Reason |
| --- | --- | --- |
| 6 | `tests_changed` | This PR changes source files \("…"\) but no test files. Add or update a test that covers the change. |
| 2 | `size` | This PR changes N lines \(N added, N removed\), but the limit is N. Split it into smaller pull requests. |
| 1 | `required_checks` | Required check "…" failed. Fix the problem and push a new commit. |
| 1 | `size` | This PR changes N files, but the limit is N. This PR changes N lines \(N added, N removed\), but the limit is N. Split it into smaller pull requests. N files matching the ignore list were not counted. |
| 1 | `size` | This PR changes N lines \(N added, N removed\), but the limit is N. Split it into smaller pull requests. N file matching the ignore list was not counted. |

- [#6928](https://github.com/fastify/fastify/pull/6928) Add requestLogLevel: customize the log level of automatic request logs: This PR changes 24 files, but the limit is 20. This PR changes 669 lines \(465 added, 204 removed\), but the limit is 400. Split it into smaller pull requests. 5 files matching the ignore list were not counted.
- [#7002](https://github.com/fastify/fastify/pull/7002) fix: exclude .pi/ from the published package: This PR changes source files \(".npmignore"\) but no test files. Add or update a test that covers the change.
- [#7204](https://github.com/fastify/fastify/pull/7204) perf\(route\): guard keepAliveConnections tracking on request hot path: This PR changes source files \("lib/route.js"\) but no test files. Add or update a test that covers the change.
- [#6883](https://github.com/fastify/fastify/pull/6883) Update MIEMBROS.txt and enhance APR-1 auditor workflow: This PR changes source files \("MIEMBROS.txt"\) but no test files. Add or update a test that covers the change.
- [#6885](https://github.com/fastify/fastify/pull/6885) Danos2 la venganza: This PR changes source files \("MIEMBROS.txt"\) but no test files. Add or update a test that covers the change.
- [#6884](https://github.com/fastify/fastify/pull/6884) Juanita daños1: This PR changes source files \("MIEMBROS.txt"\) but no test files. Add or update a test that covers the change.
- [#7033](https://github.com/fastify/fastify/pull/7033) fix: align request.signal cancellation with the response lifecycle: This PR changes 983 lines \(957 added, 26 removed\), but the limit is 400. Split it into smaller pull requests. 1 file matching the ignore list was not counted.
- [#6811](https://github.com/fastify/fastify/pull/6811) feat: validate route params against schema at startup: This PR changes 466 lines \(380 added, 86 removed\), but the limit is 400. Split it into smaller pull requests.
- [#7031](https://github.com/fastify/fastify/pull/7031) fix: omit trailers on bodyless status codes: Required check "test-unit \(24, ubuntu-latest\)" failed. Fix the problem and push a new commit.
- [#6815](https://github.com/fastify/fastify/pull/6815) feat: add reply.noContent\(\) and rename kRouteContext to kRouteCtx: This PR changes 511 lines \(395 added, 116 removed\), but the limit is 400. Split it into smaller pull requests.
- [#6985](https://github.com/fastify/fastify/pull/6985) fix\(types\): preserve \`this\` binding in RouteShorthandHook: This PR changes source files \("types/route.d.ts"\) but no test files. Add or update a test that covers the change.

### PRs that would have waited for maintainer review

| PRs | Rule | Reason |
| --- | --- | --- |
| 3 | `protected_paths` | This PR changes a protected file: "…". A maintainer has to decide on it, so it waits for maintainer review. If you did not mean to change it, remove it from the PR. |

- [#6966](https://github.com/fastify/fastify/pull/6966) (merged) docs: fix broken links in Style-Guide.md
- [#6877](https://github.com/fastify/fastify/pull/6877) (merged) ci\(links-check\): pin linkinator server root to the workspace
- [#7076](https://github.com/fastify/fastify/pull/7076) (closed) docs: add ecosystem tool tags for plugins/middleware

## What happened to every PR

| Group | Merged | Closed |
| --- | --- | --- |
| eligible | 29 | 43 |
| needs-work | 1 | 11 |
| maintainer-review | 2 | 1 |
| approve-ci | 0 | 0 |
| checking | 0 | 28 |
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

### Repeated PRs

No PR was sent more than once (same author, same title).

## Why PRs were checking

"Missing data" is something that could not be read. "Pending" is something the project does itself, such as a skipped job.

| PRs | Kind | Rule | Reason |
| --- | --- | --- | --- |
| 28 | pending | `required_checks` | No result yet from the expected CI app on the latest commit for: "…". If checks never start, push a new commit or ask a maintainer. |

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

- Requests: 157 (146 answered "not modified", 0 reused from the GraphQL cache)
- GraphQL points: unknown (a limit window reset during the run)
- REST points: 3
- Search points: unknown (a limit window reset during the run)
