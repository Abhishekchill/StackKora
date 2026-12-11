# StackKora: Phase 1 Foundation

8 December 2026 · Abhishek

**Build a GitHub App that turns a project's outside pull requests into a short, fair, review-ready queue.** It keeps the original idea: contributors do the checking work, and the door stays open to newcomers.

## Decisions made

Decided by the owner on 8 December 2026.

1. **AI questions.** The first release ships without them. Projects can plug in an existing quiz tool as a required check.
2. **Review budget.** A limit on how many PRs are `ready` at once, not a count of reviews per week.
3. **Time.** 15 hours a week.

## Product requirements

**Vision.** Open-source projects stay open to strangers without using up their maintainers' time.

**Problem.** AI made pull requests (PRs) almost free to write, but a person still has to review each one. Volume now exceeds review time on busy projects.

**Promise.** A maintainer opens one list and sees only outside PRs that meet the project's own rules, in a fair order. A contributor always knows what is missing or where they stand.

| User | Their problem | What they get |
| --- | --- | --- |
| Maintainer of a busy public repo | Can't tell which outside PRs deserve time | A short `ready` list |
| First-time contributor | Silence, or a rejection without a reason | Exact next steps and a queue position |
| Trusted contributor | Extra process | Skips the gate |

### First release

1. A contract file holding the project's rules.
2. Seven fixed rules, with no AI involved.
3. One comment that updates itself, one check result and one status label.
4. A review queue with a limited number of slots.
5. Exemptions and a maintainer override.
6. Observe mode, which reports without commenting or labelling.
7. A command-line backtest that tries a contract on past PRs.

### Later, when users ask

- First-party "explain your change" questions
- AI comparison of a change with its issue
- Automatic CI approval
- GitLab and Forgejo
- Security-report triage
- A web dashboard
- Stale `ready` PRs: a `ready` PR untouched for N days (`stale_after_days`) loses its slot, so an abandoned PR cannot block a slot forever

### Not planned

- **AI-authorship detection.** It penalises good AI-assisted work.
- **Shared reputation scores.** They label people across projects they never joined.
- **Closing PRs automatically.** A wrong close costs more trust than it saves time.

### Success criteria

| Measure | Target |
| --- | --- |
| Partner projects that move from observe to enforce | 2 of 3 |
| Good outside PRs wrongly held, as judged by maintainers | Under 5% |
| Time from a PR event to an updated status | 95% within 60 seconds |
| Outside projects installed 60 days after launch | 10 |
| Partner maintainers who say it saves them time after 4 weeks | 2 of 3 |

## How it behaves

Every outside PR carries one clear status, and only `ready` asks for a maintainer's review.

```text
PR opened or updated
  -> Exempt or overridden? yes -> skips rules and queue, uses no slot
  -> Rules met?
       no  -> needs-work (exact fixes listed) -> author fixes -> start again
       yes -> CI passed?
                held by GitHub -> approve-ci (maintainer clicks) -> check CI again
                failed         -> needs-work
                running or unreadable -> pending (never a pass)
                yes            -> waiting (position shown)
                                    -> slot opens -> ready (maintainer reviews)
```

Draft PRs are ignored until the author marks them ready.

**How the status is chosen.** The first line that applies wins:
1. Closed, merged or draft: `not-evaluated`.
2. An author with write access, a listed or vouched author, an author with enough merged PRs, or the `intake/override` label: `exempt`. It skips the rules and the queue and uses no slot.
3. Any rule failed: `needs-work`, listing every failing reason.
4. Any rule is `maintainer-review` (a protected path was changed): `maintainer-review`. The contributor cannot fix it, so it is not `needs-work`. It waits for a maintainer's decision, takes no slot and is not in the review queue. It comes after `needs-work` because a failure the contributor can fix comes first, and before `approve-ci` because there is no point approving CI for a PR that needs a maintainer's decision anyway.
5. Any rule is `approve-ci`: `approve-ci`.
6. Any rule is pending or unknown: `checking`, with reasons. An unknown never blames the contributor.
7. Otherwise every rule passed or only warned: `eligible`, with warnings attached. The queue then decides between `waiting` and `ready`.

`observe` and `enforce` never change the decision, only what is posted.

**The CI step matters most for newcomers.** GitHub holds a first-time contributor's CI until a maintainer approves it. The gate runs its other rules first, so maintainers only click approve for PRs that already meet them.

**How held PRs are detected.** A held fork PR has no check runs at all, so the required-checks rule reads the commit's workflow runs. A run that ends `action_required` gives `approve-ci`, never a failure. Required checks are matched by the CI app's ID (GitHub Actions is `15368`), never by name alone, because any app with checks access can post a check with the same name. (Tested on 9 December 2026; see `EXPERIMENTS.md`.)

### The seven rules

| Rule | Passes when | Default |
| --- | --- | --- |
| Accepted issue | The PR closes at least one issue, and **every** issue it closes is open and carries the `accepted` label; `required_when` can exempt small PRs | On |
| Size | Changed files and lines are within limits; `size.ignore` paths (docs, lockfiles by default) are not counted | On |
| Protected paths | No CI or other protected files are touched; if they are, the PR waits for a maintainer (`maintainer-review`) | On |
| Required checks | The named CI checks, from the expected CI app (or, for a commit status, from a trusted creator), pass on the latest commit; a check with `when_paths` is required only if the PR touches those paths | On |
| Tests changed | Source changes come with test changes; test, ignored and source paths are configurable (docs and config are ignored by default) | Off |
| AI disclosure | The description has a line starting with the project's marker (default `AI use:`) followed by a real answer, not empty and not a placeholder such as `<...>` | Off |
| Competing PR | No other open PR closes the same issue | Warn only |

Competing PRs only trigger a warning, because a hard block would let a careless PR claim an issue and shut out a better one.

### Queue rules

- The project sets a number of `ready` slots, for example 5. At most that many PRs are `ready`.
- Order follows the time a PR first became eligible, then the PR number. Later pushes keep that place.
- A PR frees its slot when it is merged, closed or a draft, fails a rule, has changes requested on its current commit, or becomes exempt. A `ready` PR whose checks are running again, or whose review state cannot be read, keeps its slot until that is known.
- Changes requested stop counting after a new commit or a re-requested review. The PR then returns to its old place.
- A returning PR never pushes out a `ready` PR. If all slots are full it goes to the front of `waiting`.
- If a project lowers `review_slots`, the latest `ready` PRs go back to `waiting`.
- Exempt PRs use no slot and never appear in the queue. PRs in `maintainer-review` are listed apart, use no slot and are not in the queue either.
- Known gap: a `ready` PR that is abandoned keeps its slot until it leaves. `stale_after_days` (see "Later") will fix this.
- The queue is a pure function: the current time is passed in, and the same input always gives the same output.

### The contract file

This is a draft of `.github/stackkora.yml`. The app always reads it from the default branch, so a PR can't change its own rules.

```yaml
version: 1
mode: observe            # observe | enforce
review_slots: 5

exempt:
  merged_prs: 2          # skip after 2 merged PRs here
  users: [trusted-dev]
  vouched_file: .github/VOUCHED.td

rules:
  accepted_issue: { label: accepted }
  size: { max_files: 20, max_lines: 600 }
  protected_paths: [".github/workflows/**"]
  required_checks: ["test", "lint"]
  tests_changed: off
  ai_disclosure: off
  competing_pr: warn
```

Status labels are `intake/ready`, `intake/needs-work` and so on, so contributors can tell what a label is about.

Authors with write access to the repository are always exempt. Anyone GitHub allows to apply labels can add `intake/override`, so the app needs no login system of its own. An overridden PR is treated like an exempt one: it skips both the rules and the queue and uses no slot, because a maintainer chose to look at it now.

## Architecture

The first release is one small service, one database and one command-line tool. GitHub is the user interface.

```text
GitHub --signed events--> Webhook receiver --job--> Worker <--> Policy engine
GitHub <--facts in, status out--------------------> Worker
Hourly repair job --queues missed PRs-------------> Worker
App service <--jobs and state--> Postgres (no source code stored)
GitHub --past PRs--> Backtest CLI <--> Policy engine (same package)
```

- **Webhook receiver:** verifies the signature, saves a job, replies at once.
- **Worker:** gathers facts, posts status, manages review slots.
- **Hourly repair job:** finds missed events and queues those PRs again.
- **Policy engine:** takes facts and a contract, returns a decision and reasons. It has no network or database access, so the same inputs always give the same decision.

### Technology choices

| Need | Choice | Why | Passed over |
| --- | --- | --- | --- |
| Language | TypeScript (strict) on Node 26 LTS | GitHub's own libraries; one language for the app and CLI | Go: smaller binary, slower to build here |
| GitHub access | Octokit | Maintained by GitHub; handles app tokens and signatures | Probot: hides details we need to control |
| Web server | Fastify | Mature, and only three routes are needed | Next.js: no web pages to serve |
| Database | Managed Postgres | Transactions keep the queue correct | SQLite: harder to host with backups |
| Job queue | pg-boss | Runs inside Postgres, with retries | Redis: a second system to run |
| Queries | Kysely with SQL migrations | Typed, and close to plain SQL | Prisma: more machinery than five tables need |
| Validation | Zod | One schema for types and error messages | Hand-written checks |
| Logs and errors | Pino and Sentry | Structured logs and alerts with little setup | Full tracing stack: too early |

### Data model

| Table | Holds | Linked to |
| --- | --- | --- |
| `installations` | GitHub account and suspension status | none |
| `repositories` | Name, mode, contract version, errors, the last valid contract's text (a settings file, not source code) and the file's ETag | `installations` |
| `pull_requests` | Number, author ID, latest commit, status, first-passed time | `repositories` |
| `evaluations` | Each decision, its reasons, and the contract and engine versions | `pull_requests` |
| `webhook_deliveries` | Delivery IDs, to ignore duplicates | none |

`evaluations` is append-only, so it doubles as the audit log: a database trigger refuses every update, and refuses a delete or truncate unless the transaction has set `stackkora.purge` (the 90-day retention job and the uninstall job do). `pull_requests` also holds the queue place (`queue_state`, `queue_position`). Bigint columns are read as JavaScript numbers (GitHub ids are far below 2^53; a larger one is an error). pg-boss manages its own tables, in its own `pgboss` schema, and orders jobs per repository with its `key_strict_fifo` policy.

### Interfaces

| Interface | Purpose |
| --- | --- |
| `POST /webhooks/github` | Receives signed GitHub events |
| `GET /healthz` | Shows the process is alive |
| `GET /readyz` | Shows the database is reachable |
| `stackkora backtest owner/repo` | Tries a contract on past PRs |
| `stackkora validate` | Checks a contract file for mistakes |

There is no public API, login or cache in the first release. Nothing needs them yet.

### GitHub permissions

| Permission | Level | Used for |
| --- | --- | --- |
| Metadata, Contents, Issues | Read | Contract file and linked issues |
| Actions, Commit statuses | Read | CI results and runs awaiting approval |
| Checks | Write | The gate's own result |
| Pull requests | Write | Status comment and labels |

Automatic CI approval would need [Actions write](https://docs.github.com/en/rest/actions/workflow-runs), so it stays out of the first release.

## Security and reliability

The service never runs contributor code, never stores source code, and works only on public repos in the first release.

| Risk | Control |
| --- | --- |
| Forged webhook | Verify GitHub's signature on the raw request; limit body size; ignore repeated delivery IDs. The signature covers the body, not `X-GitHub-Delivery`: a captured delivery could be sent again under a new id. The only effect is a harmless second evaluation, so every job must be safe to run twice (the engine is pure: the same inputs give the same decision, tested in `decision.test.ts`) |
| Stolen app key | Keep it in the host's secret store; the server refuses to start unless the key file is private to its user (mode 600 or 400); short-lived tokens limited to one repo and to a named permission set, kept in memory only; written rotation steps |
| PR edits its own rules | Read the contract from the default branch only |
| PR edits CI to fake a pass | Hold PRs that touch protected paths; accept results only from the expected CI app |
| Tests written to always pass | Not fully preventable. The gate stops low effort, not determined attackers, and the docs will say so |
| `accepted` label applied by an issue template | Warn the project at setup, because outsiders could use it to skip approval |
| Malicious text in titles or comments | Escape Markdown and mentions; never pass text to a shell |
| Slow or hostile contract file | Limit file size; allow simple path patterns only, with no custom regular expressions |
| Two events claim the last slot | Process each repo's queue one job at a time |
| Compromised dependency | Lockfile, few dependencies, pinned Actions, automated alerts, signed releases |
| Event floods | Combine repeated events per PR; cap work per repo |

### When things fail

- **Lost database connections.** A database restart or failover closes connections the server holds. Every `pg` pool and pg-boss has an `error` listener that logs the message only (no connection settings) and reconnects, so this never crashes the process (tested with `pg_terminate_backend`). A connection that is checked out has its own listener too. The pool can hand out a dead connection before it has noticed, so the webhook's save and the contract refresh are retried **once** after a lost connection (57P01, 57P02, 57P03, 08006, ECONNRESET, EPIPE, or pg's "connection terminated" messages) and after no other error. A webhook whose first commit was saved but not acknowledged answers "duplicate" on the retry.
- **Missed events.** GitHub allows 10 seconds to respond and [does not resend failed deliveries](https://docs.github.com/webhooks/using-webhooks/handling-failed-webhook-deliveries). The hourly repair job compares our records with GitHub and fixes gaps.
- **GitHub limits.** An installation gets [at least 5,000 requests an hour, with content creation capped at 500](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api). Editing one comment and posting only on change keeps us well below that.
- **Our outage.** Statuses go stale, but nothing is closed. The docs will advise against making the check mandatory for merging until a project trusts it.
- **Broken contract file.** The gate keeps the last valid version and reports the error.
- **Data loss.** Daily backups and a tested restore. Targets: lose at most 24 hours of data and recover within 4 hours.

### Data kept

The database holds GitHub IDs, PR numbers, statuses and decision reasons. Decisions are deleted after 90 days and delivery IDs after 30. Uninstalling removes a project's data within 30 days.

## Engineering standards

The code lives in one repository with four parts, and dependencies point one way: towards the engine.

```text
packages/engine    rules and queue logic, no network or database
packages/github    reads facts from GitHub, writes status back
apps/server        webhooks, jobs, database
apps/cli           backtest and validate
docs/              setup, contract reference, decision records
```

| Test type | What it proves |
| --- | --- |
| Unit | Every rule passes, fails and reports "unknown" correctly |
| Generated cases | The queue never exceeds its slots or loses a PR |
| Integration | Recorded GitHub events produce the right state in a real Postgres |
| End to end | A real fork PR on a test repo moves from opened to `ready` |
| Security | Bad signatures, repeats, oversized bodies and hostile text are rejected |

A change merges only when type checks, linting, tests and the dependency scan pass. The engine keeps at least 95% branch coverage. Any behaviour change updates its documentation in the same PR.

## Roadmap

The work is estimated at 190 hours. In calendar time that is about 16 weeks at 15 hours a week, including the one-week run (Phase 5) and the 4-week partner trial (Phase 6). A phase starts only when the one before it passes its gate.

| Phase | Work | Hours | Gate to move on |
| --- | --- | --- | --- |
| 1. Foundation | This document; maintainer interview script | 15 | The three decisions are made |
| 2. Infrastructure | GitHub experiments, repository, CI, test app | 20 | All five GitHub assumptions are tested; CI is green |
| 3a. Engine and backtest | Contract, rules, queue logic, CLI | 35 | Under 5% of merged outside PRs held across 5 repos, and every one explained |
| 3b. GitHub App | Database first, then webhooks, jobs, status, queue, exemptions | 45 | Steps 1 to 7 (up to a working observe mode) may start now; step 8, write-back, waits for at least one maintainer to agree to a trial (decision 26); a fork PR then completes the full flow |
| 4. Testing | Load, failure and security testing; fixes | 30 | No open high-severity issue; restore tested |
| 5. Deployment | Hosting, secrets, monitoring, backups, runbook | 20 | One week on our own repo without manual repair |
| 6. Community | Partner trials, docs, backtest study, launch | 25 | 2 of 3 partners turn on enforcement |

Interviews run alongside Phases 2 and 3a, where the backtest gives maintainers something concrete to react to. If fewer than 3 of 10 want a trial, stop before 3b and rethink.

**Engine stages (Phase 3a).** 1 contract schema, 2 facts and results, 3 the seven rules, 4 combining rules into one decision, then queue logic and the CLI. Stage 4 handles bots through the one `exempt.users` list: dependency updates change lockfiles by thousands of lines and would always fail the size rule, so a project lists `dependabot[bot]` or `renovate[bot]` there. A name ending in `[bot]` matches only when the author's GitHub account type is Bot, so a person cannot take a bot's name. There is no separate `exempt.bots` list.

**Phase 3b task: the write-access fact.** `authorHasWriteAccess` must be verified against GitHub before it is trusted: which endpoint gives it (a candidate is `GET /repos/{owner}/{repo}/collaborators/{username}/permission`), which app permission it needs, and how it treats organisation members, team-granted access and outside collaborators. Also decide the threshold (write, maintain and admin; and whether triage counts) and what happens when the app lacks the permission (unknown, never exempt).

**Also for Phase 3b.** A vouched file that does not exist is a known empty list, not unknown; only a file that exists but cannot be read is unknown. The format of the vouched file (`.github/VOUCHED.td`) is not defined yet. The engine receives a plain list of user names, so the reader must define and parse the format.

**Carried to Phase 3b.** Experiment 5 left a gap: read each check's title and summary text as a maintainer and as an outsider, and confirm they are readable. The status check does not block merging unless a project makes it required.

**Backtest limits.** Old PRs were never asked to follow new rules. Each test contract will therefore copy the project's written rules from that period. Missing history is reported as "unknown", never as a pass.

**Phase 3a is done (9 December 2026).** The gate was "under 5% of merged outside PRs held across 5 repos, and every one explained". With each project's final contract: fastify 0 of 34, eslint 3 of 63, material-ui 0 of 34, vite 0 of 53, home-assistant 0 of 82, so 3 of 266 (1.1%). The three are eslint `feat:` PRs merged without a linked accepted issue. The caveat is in `docs/BACKTEST-SUMMARY.md`: only each project's first run was held-out, and the first runs were worse (material-ui 8 of 34 held, home-assistant judged nothing). The gate is met with tuned contracts, not with first guesses.

**What we learned about onboarding.** Every one of the five first contracts had a mistake, so the first contract of a real project will too, and onboarding is the biggest risk.
1. *The mistakes were different each time:* path-filtered CI (fastify); an accepted issue demanded for every change, and a tests rule that held type, locale and comment changes (eslint, material-ui); a required check that ends `skipped` (vite); a required check written as a check run that is really a commit status (home-assistant).
2. *A project's documents are not its rules.* CONTRIBUTING files name stale checks, and say "ideally" where a rule would be. The branch ruleset gives the real required checks, but it lists a check and an integration id without saying whether it is a check run or a commit status.
3. *Some mistakes a machine can find, some only a person can.* `stackkora doctor` finds names, types, app ids, creators, labels, paths and skipped checks. It cannot tell that a project does not really enforce an accepted issue. That needs the backtest and the maintainer going through the held PRs.
4. *An empty result is not a good result.* The first home-assistant run held 0 PRs because all 104 were "checking", not because 104 passed. The backtest report counts "checking" PRs as judged; a report where fewer than half of the PRs the rules apply to were judged now says so at the top, and on the terminal: "Most PRs could not be judged. Run stackkora doctor on this contract."
5. *Start in `observe` mode,* and run `doctor` then a backtest before anything is switched on. Commit statuses expire after about 90 days, so a project that uses them cannot be backtested far back.

**Phase 3b needs.** Steps 1 (database), 2 (webhook receiver), 3 (app authentication) and 4 (contract from the default branch) are built; the rest is in `docs/PHASE-3B-PLAN.md`. In order:
1. The gate, changed on 9 December 2026 (decision 26): steps 1 to 7 of `docs/PHASE-3B-PLAN.md` (up to a working observe mode) are built without waiting for maintainer agreements. Write-back (item 8) waits for at least one maintainer to agree to a trial. Interviews are in `docs/INTERVIEW.md`; no agreements are recorded yet. The plan is `docs/PHASE-3B-PLAN.md`.
2. Database first: Postgres, Kysely SQL migrations, pg-boss; the engine stays free of it.
3. The webhook receiver: verify the signature on the raw body before parsing; the app's private key only through `APP_KEY_PATH`.
4. GitHub App authentication (installation tokens), with the smallest permissions that work, checked against experiments 1 to 5.
5. Read the contract from the default branch only; report an invalid contract to maintainers as a check, never fall back to defaults silently.
6. The write-access fact and the vouched-file format (the two tasks above), and how `exempt` decides who skips the rules.
7. Rebuild facts for a live PR from the same readers the backtest uses (`packages/github`), plus what the backtest could not do: workflow runs for fork PRs held for approval (`approve-ci`), the open PRs needed by `competing_pr`, and whether a status set on a fork's copy of a commit shows on the PR (decision 21).
8. Write back: one check run, one comment, one `intake/` label; `intake/override`; never close a PR. Read the check text as a maintainer and as an outsider (the experiment 5 gap).
9. Persist the queue and the review slots; start in `observe` mode, so nothing blocks anyone until a maintainer turns it on.
10. Onboarding on install: run what `doctor` does against the installation (the app can read private repositories, so which permissions it needs for check runs, statuses and the ruleset must be tested first, not assumed), and show the result to the maintainer before enforcement. Reading the branch ruleset for required checks would make `doctor` stronger; it was not added in 3a.

## Decision records

| # | Decision | Reason | Cost accepted | Status |
| --- | --- | --- | --- | --- |
| 1 | GitHub App, not a GitHub Action | Gates built on `pull_request_target` are [now blocked by default in public repos](https://github.com/londonaicentre/FLIP/issues/2257) | We must host a service | Proposed |
| 2 | No AI in the first release | Predictable decisions, no model cost, no prompt injection | Can't judge whether a change truly fits its issue | Accepted |
| 3 | A fixed number of open slots, not N reviews a week | Slots adjust when maintainers are away; weekly quotas pile up | Differs from the original concept | Accepted |
| 4 | Never close a PR automatically | Mistakes stay cheap and reversible | Open PR count doesn't fall by itself | Proposed |
| 5 | GitHub as the interface | Nothing new to learn or secure | No charts or cross-repo view | Proposed |
| 6 | Apache-2.0 licence, self-hostable | Easy for companies and foundations to adopt | Others may run a competing copy | Proposed |
| 7 | Override and exemption skip both rules and queue | A maintainer chose to look at the PR now | Slots do not count this review work | Accepted |
| 8 | Unfinished or unreadable CI shows `pending` | Missing information is never a pass | One more status to explain | Accepted |
| 9 | The product is named StackKora; labels keep the `intake/` prefix | The prefix tells contributors what a label means | Labels do not carry the product name | Accepted |
| 10 | Every linked issue must be open and accepted | Otherwise `Closes #1, closes #2` would close an unapproved issue on merge | Stricter than "at least one" | Accepted |
| 11 | One exempt list; a `[bot]` name matches only a Bot account | Bots need an exemption from the size rule, and one list is simpler | A person cannot be named like a bot to get in | Accepted |
| 12 | A skipped required check is pending; `rules.required_checks.allow_skipped` allows it | A skipped check did not run, so it proves nothing | Projects that skip tests on docs-only PRs must opt in | Accepted |
| 13 | Write access exempts, not the GitHub role: MEMBER and COLLABORATOR alone do not; an exemption that cannot be read gives `checking` | In an organisation real maintainers show as MEMBER, but MEMBER also covers people with no repository access. Never blame a possibly trusted author for an unreadable fact | Needs a fact that may cost an extra GitHub request per author | Accepted |
| 14 | The contract is read as YAML 1.2, at most 32 KiB, one document, with no anchors, aliases or tags | A contract is tiny. Aliases and tags are how parser attacks and surprises are built, and YAML 1.1 would turn `no` into `false` and quietly switch a rule off | Authors cannot reuse a block with an anchor | Accepted |
| 15 | The backtest reads public repositories only, through one read-only client: GET, and GraphQL queries (mutations are refused); it never follows redirects, caches by ETag in `~/.cache/stackkora` (mode 0700, no token inside), waits for rate-limit resets and reports its cost | A backtest must be safe to run on anyone's public project with a read-only token | A wrong guess costs time, not data. GraphQL answers are reused for one hour | Accepted |
| 16 | A backtest judges each PR as it stood just before it was merged or closed. Anything that cannot be proved for that moment is unknown with a reason: issue state and labels are replayed from events before the end, CI results that started after the end are dropped, a description or links edited after the end are unknown, and empty CI is unknown. The description became a fact (`body`) so it can be unknown. Bots, deleted authors and owners, members and collaborators are left out and counted by reason | Today's issue state, labels and CI are not what the maintainers saw. A guess would produce false alarms | Role labels reflect today, so a former contributor who is a member now is left out. Competing PRs are not rebuilt (it only warns). The vouched file is unknown for past dates. A PR whose base is not today's default branch is flagged, not judged on that rule | Accepted |
| 17 | The backtest report leads with two numbers: merged PRs that would have been held (false alarms) and closed, unmerged PRs that would have been held (likely saved review time). "Held" means a rule failed; missing data is counted separately and never as a hold or a pass. `--limit N` means up to N of each kind. A PR whose base is not today's default branch, and a draft, are their own groups. The competing PR check is always off. Exempt PRs are broken down by reason, and `--no-exemptions` judges every non-excluded PR by the rules alone. Every report states the contract used, how to read it, and its limits | The tool must not flatter itself: false alarms are the cost a maintainer feels first | Percentages use PRs judged, so heavy exclusion or checking makes them describe few PRs | Accepted |
| 18 | General settings instead of per-project tuning: `required_checks.when_paths`, `tests_changed.source_paths`, `size.ignore` (default docs and lockfiles), and a new status `maintainer-review` for protected paths, ordered after `needs-work` and before `approve-ci`. The backtest report flags repeated PRs (same author, same title) and says `--limit` means up to N merged plus N closed | The first fastify backtest showed rules that were right for the project but wrong in the tool: path-filtered CI left docs-only PRs waiting for a check that never runs, and a contributor was told to "fix" a protected file only a maintainer can decide on. Fixing the contract to hit a number would hide that | A PR that changes a protected path and fails another rule shows only `needs-work`; more settings to document | Accepted |
| 19 | `rules.accepted_issue.required_when` (`min_changed_lines` and/or `paths`): below the threshold and outside the paths no issue is needed. The backtest flag `--seen` marks a report as a project whose earlier results were looked at | The eslint backtest showed that a hard issue requirement does not match projects whose own rules exempt small changes. A contract written after seeing results is not a held-out test, and the report must say so | A small PR that links an unaccepted issue is not checked, so merging it can close that issue | Accepted |
| 20 | `rules.accepted_issue.required_when.title_prefixes`: an issue is needed when the PR title is a Conventional Commit of a listed type; any one of lines, paths or title is enough | Projects such as eslint say "small changes, such as bug fixes, documentation updates, or package upgrades don't require an issue", and their titles already carry the kind of change | A contributor can mislabel a title to skip the issue; this stops low effort, not determined people | Accepted |
| 21 | Required checks can be commit statuses (`status: true`), trusted by context name plus creator: one of `creators`, or by default any User account (not a Bot). Statuses are read from the base repository only, the highest id per context wins, and in a backtest none at all is unknown (statuses expire after about 90 days) | CircleCI and Jenkins report statuses, not check runs. A workflow token posts as `github-actions[bot]`, so a Bot is where a faked success could come from. CircleCI's creator is a maintainer account that varies per job, so it cannot be pinned | Whoever has write access to the base repository can post a status and is trusted. Whether a fork's copy of a commit can show a status on the PR was not proved by reading | Accepted |
| 22 | Per-rule severity: `rules.<rule>.level: hold \| warn`. A rule at `warn` never holds a PR: any result that is not a pass (fail, unknown, pending) becomes a warning shown to the maintainer. Defaults: `tests_changed` warns, every other rule holds (`competing_pr` only ever warns and has no level) | Across fastify, eslint and material-ui, `tests_changed` held type-only, locale, comment and build changes: PRs the maintainers merged. A test rule is a good prompt but a poor gate | A project that wants tests enforced must say `level: hold`. A warning can be ignored | Accepted |
| 23 | `stackkora doctor <owner/repo> --contract <file>`: a read-only onboarding check on the 20 most recent PRs, the labels and the file list. It reports required checks (run, status, wrong app, bot creator, never seen, often skipped, on only some PRs), missing labels and unmatched paths, each with the exact fix. What it cannot tell is `[unknown]`, never ok. Exit 0 none, 1 problems, 2 could not run | Every first contract had a mistake. Proved on the first vite contract (a skipped check) and the first home-assistant contract (`ha-bot` is a status, not a check run): it caught both, and reports both fixed contracts as clean | 20 PRs is a small sample; "often" is a guess (2 PRs and a quarter); public repositories only; a very large repository's file list is unknown, so its paths are not checked | Accepted |
| 24 | Public reports name no PR, author or title: totals and reasons only. `--private-details` writes the per-PR lists to `interviews/<owner>-<repo>-details.md`, and the command refuses to run unless git ignores that folder. Check names in required-check reasons are shown (they come from the contract); text from a PR stays hidden. Earlier-round reports, which listed PRs, were removed from the tree | The reports are published, and they would name real contributors as "held" or "warned" on projects that have not seen them | The first-round reports are only in git history, and the numbers quoted from them cannot be rechecked from the tree | Accepted |
| 25 | A `*` in a check name matches any run of characters, for run and status checks (no other wildcard, no regular expression). A pattern stands for every different name it matches, and all must pass. `stackkora doctor` gives `[advice]` for a name that looks versioned | CI names carry versions (`Lint: node-26`) and change on upgrade. The vite rerun with `Lint: node-*` moved 20 closed PRs from "checking" to judged (62 to 42) and found 2 more failures, because older PRs ran the job under another Node version | A pattern can also match an optional job that fails; the project must write it narrowly. A literal name that contains `*` is now a pattern | Accepted |
| 26 | Phase 3b gate changed: steps 1 to 7 of `docs/PHASE-3B-PLAN.md` (database, webhook receiver, app authentication, contract from the default branch, live facts, evaluate and persist in observe mode, observe report) are built now, without waiting for maintainer agreements. Step 8, write-back (check, comment, label, override), still waits for at least one maintainer to agree to a trial | Keep momentum, and have a live observe-mode demo to show when contacting maintainers. Two discussions are posted and pending (9 December 2026) | Work is done before any maintainer has said yes: if nobody agrees, steps 1 to 7 are effort without a user. Observe mode posts nothing to GitHub, so building it harms nobody | Accepted |
| 27 | Hosting for the trial: Render, a Starter web service plus a small Postgres, about $13 to $15 a month (prices from a web search on 9 December 2026, to be confirmed). Conditions: a backup is made and restored once on the chosen plan, and the private key can be a secret file read through `APP_KEY_PATH`. If either fails, only the database moves (Neon or Fly Managed Postgres), because the app needs only a connection string | Smallest bill and fewest moving parts for a one-developer service that must be always on | The smallest database plan is small and its backup limits are unverified. Ask the owner before the first deployment | Accepted |
| 28 | Observe mode shows nothing on GitHub: no comment, no label, no check. Results live in the database and in the observe report | Observe is "no comments, no labels". A neutral check run would be visible to contributors | Maintainers need the observe report to see anything | Accepted |
| 29 | The first release works on public repositories only; events from private repositories are dropped. Private repositories are removed from the onboarding item until a partner needs them | The security section already says public only; reading private code needs more care and more permissions | A partner with a private repository must wait | Accepted |
| 30 | Write access means GitHub permission write, maintain or admin. Triage does not count. The step 5 experiment confirms the endpoint and how it treats organisation members, teams and outside collaborators | Triage can label and close issues but cannot push; exempting it would skip the rules for people who are not maintainers of the code | A triager's PRs are checked like anyone's | Accepted |
| 31 | Order of Phase 3b: observe mode first (steps 1 to 7), write-back (step 8) while a trial runs, onboarding on install (step 9) last. Differs from FOUNDATION's earlier item order, which had write-back before persistence | Observe writes nothing to GitHub, so a trial can start before the comment, label and check exist | Write-back is built after the trial has begun | Accepted |
| 32 | Step 2 of Phase 3b, the webhook receiver (10 December 2026): body limit 5 MiB (GitHub does not resend a refused event, so the limit is generous); one queue with a job union (`pr`, `commit`, `issue`, `contract`, `installation`), ordered per repository (per installation for installation events); `push` to the default branch is accepted only as a trigger to read the contract again (evaluation always reads it fresh with an ETag, so a missed push is harmless); also accepted: `pull_request_review` (submitted, dismissed) and the `pull_request` actions `review_requested` and `review_request_removed`, which the queue's "changes requested" and "re-requested" rules need | A real event lost to a size limit is lost until the repair job; one queue keeps the order per repository across every kind of event; the review events are inputs to rules we already have | The queue holds jobs of different kinds, so the worker (step 6) must handle each; a 5 MiB body can be read from an unauthenticated sender before the signature is checked (a host in front limits that; there is no rate limit in step 2) | Accepted |
| 33 | Step 3 of Phase 3b, app authentication (10 December 2026): installation tokens are requested per repository with one of two named permission sets (`read` for evaluating, `write` for step 8 only) and kept in memory only; the cache follows the `expires_at` GitHub sends and refreshes when under 5 minutes remain; a 401 with a cached token drops it, fetches a fresh one and retries the request once, and a second 401 is reported; no assumption is made about token length or prefix (only no whitespace), and the CLI's 255-character cap is removed; the server refuses to start if the key file is missing, unreadable, not an RSA key of 2048 bits or more, or readable by group or others; settings `APP_ID` and `APP_KEY_PATH`; the sandbox App is used for the live check (all PASS on 10 December 2026; tokens are already 390 characters; the cross-repository refusal is not yet checked live) | Least privilege; GitHub is changing the token format; a leaked file mode is the most likely way a key is lost | Reading pull requests and check runs needs `pull_requests: read` and `checks: read` in the read set (found while writing the permission audit); a host that mounts secret files readable by others (to be checked on Render at the first deployment) would need another location or host, not a weaker check | Accepted |
| 34 | Mutation testing (10 December 2026): each step runs `pnpm mutate --changed` (mutants of files changed since the last commit); the full run is done once at the end of each phase and before any release | A full or many-file run took 30 to 60 minutes per step | A change that weakens a test, or breaks a mutant of an unchanged file, is found only at the next full run | Accepted |
| 35 | Step 4 of Phase 3b, the contract (11 December 2026): a deleted contract turns the repository off; a broken one (also a symlink, folder, submodule or over 32 KiB) keeps the last valid one, whose text is stored in the database and deleted on uninstall; every refresh checks that the repository is still public, and if not clears the stored contract and evaluates nothing; repository jobs carry `installationId`; the worker starts in step 6. A broken contract is shown in the observe report and, from step 8, as a check | Deleting is deliberate, unlike a typo; the stored text survives a force-push; a symlink points somewhere a reviewer of the contract does not see | Two or three GitHub calls per refresh (repository, file, and the tree when the file changed); in observe mode a maintainer is not told on GitHub that the contract is broken, which is narrower than "report it as a check" in Phase 3b needs item 5 | Accepted |

## GitHub assumptions to test

- [x] Pull requests write is enough to create and apply labels (also comments; Issues stays read-only)
- [x] The app can see when a fork's CI is waiting for approval (workflow run, `action_required`)
- [x] CI results can be tied to GitHub Actions, not just to a check name (app ID 15368)
- [x] The linked-issue data is reliable for fork PRs (closed issues stay listed with their state; a PR aimed at a non-default branch has none)
- [x] Passing and failing statuses display clearly on fork PRs (owner view; the check does not block merging unless required)
