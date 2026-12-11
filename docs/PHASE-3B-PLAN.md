# Phase 3b plan: the GitHub App

Written 9 December 2026. A plan only: no code, and nothing here starts until the owner says so.
Scope comes from `docs/FOUNDATION.md`, "Phase 3b needs" (ten items), and the architecture, security and
data sections there. This file puts those items in order, says what each step proves, picks hosting, and
describes the first trial.

## 0. Before any code (owner)

| Item | Why it comes first |
| --- | --- |
| ~~3 maintainers agree before 3b starts~~ | Changed on 9 December 2026 (decision 26): steps 1 to 7 start now. **Step 8 (write-back) waits for at least one maintainer who said a clear yes to "try it in observe mode for 4 weeks" (interview question 12).** No agreement is recorded yet; two discussions are posted |
| Go-ahead from the owner | Given on 9 December 2026 for step 1; each step stops for review and a commit |
| The five decisions in section 6 | Accepted on 9 December 2026 (decisions 27 to 31) |

## 1. Order of work

About 45 hours (the Phase 3b budget): 3 weeks at 15 hours a week. The hour counts are guesses.
Every step ends the usual way: tests first, typecheck, lint, tests, audit, mutation check in a temp copy
(`pnpm mutate`), docs in the same change, one commit message, owner commits.

**One change from the order in FOUNDATION.** FOUNDATION puts "write back" (item 8) before "persist and
start in observe mode" (item 9). Observe mode writes nothing to GitHub, so the trial can begin before the
comment, label and check exist. This plan therefore builds observe first (steps 1 to 7), starts the trial,
and builds write-back (step 8) while the trial runs. The gate "a fork PR completes the full flow" is still
met, at step 8, before anyone is asked to turn enforcement on.

| # | Step | Hours | FOUNDATION item |
| --- | --- | --- | --- |
| 1 | Database | 5 | 2 |
| 2 | Webhook receiver | 4 | 3 |
| 3 | App authentication | 4 | 4 |
| 4 | Contract from the default branch | 3 | 5 |
| 5 | Facts for a live PR | 8 | 6, 7 |
| 6 | Evaluate and persist, in observe mode | 7 | 9 |
| 7 | Observe report | 3 | (new) |
| | **Trial starts here (section 5)** | | |
| 8 | Write back: check, comment, label, override | 8 | 8 |
| 9 | Onboarding on install | 3 | 10 |

### Step 1. Database

Build: `apps/server` with Postgres, Kysely and SQL migrations for the five tables in FOUNDATION
(`installations`, `repositories`, `pull_requests`, `evaluations`, `webhook_deliveries`), and pg-boss.
The engine does not import any of it.

Proves:
- Every migration applies to an empty database and can be run twice safely.
- The lint rule that keeps the engine free of packages and Node APIs still passes.
- `evaluations` cannot be updated, and cannot be deleted or truncated except inside a transaction that sets `stackkora.purge` (the 90-day retention and uninstall jobs). A database trigger enforces it, not the application; a role-based rule would have blocked the retention job.
- Two jobs for the same repository never run at the same time, and keep their order; jobs for different repositories do. pg-boss's `key_strict_fifo` queue policy on the repository id does this, with no lock code of ours.

### Step 2. Webhook receiver

Built 10 December 2026 (decision 32). `POST /webhooks/github`, `GET /healthz`, `GET /readyz` on Fastify, which
keeps the raw bytes of the body. Settings come from the environment: `GITHUB_WEBHOOK_SECRET` (at least 32
characters; the server refuses to start without it), `DATABASE_URL`, `PORT`.

Order of checks for each delivery: only `application/json` (415); body at most 5 MiB (413); the signature over
the raw bytes with a constant-time compare (401, before any parsing); the delivery and event headers (400) and
the JSON (400); events or actions we do not use, and private repositories, get `200 ignored` and save nothing;
otherwise ONE transaction remembers the delivery id and queues the job (`202 queued`, or `200 duplicate` for a
repeated id; if saving fails, `500` and nothing is remembered, so a redelivery works). The database gets 3 s to
connect and 5 s per query, so a down database answers 500 in seconds.

Events used: `pull_request` (opened, reopened, synchronize, edited, ready_for_review, converted_to_draft,
closed, labeled, unlabeled, review_requested, review_request_removed), `pull_request_review` (submitted,
dismissed), `check_run` (completed), `workflow_run` (requested, completed), `status`, `issues` (labeled,
unlabeled, closed, reopened, deleted, transferred), `push` to the default branch (a trigger to read the
contract again), `installation` (created, deleted, suspend, unsuspend), `installation_repositories` (added,
removed). A job holds only ids, a sha, and an action word from this list.

Proves (each is a test in `apps/server/test`):
- A wrong or missing signature is refused with 401 **before** the body is parsed: a body that is not valid JSON
  with a bad signature gets 401, not 400. Raw bytes are what is signed (odd spacing and unicode).
- A repeated delivery id is ignored, also when ten arrive at once; an oversized body is refused (and a body
  exactly at the limit is accepted).
- A valid event is saved as a job and answered at once (50 in a row, none slower than a second); GitHub allows 10
  seconds and does not resend.
- Events from a private repository, or one that does not say, are dropped (decision 29).
- Neither the secret, the signature, a body, a header, nor a query string appears in any log line, on any path.
- The signature does not cover the delivery id, so a captured body can be replayed under a new id and is queued
  again. The effect is a second run of the same job, so every job must be safe to run twice (the engine gives
  the same decision for the same inputs: tested).

Not in step 2: a rate limit (the host in front limits requests; a signature check is cheap), the worker that
runs the jobs (step 6), and the 30-day cleanup of `webhook_deliveries` (step 6, with the other retention jobs).

### Step 3. App authentication

Built 10 December 2026 (decision 33). Code: `packages/github/src/appAuth.ts` (app JWT, installation tokens,
cache), `apps/server/src/appKey.ts` (the key file), settings in `apps/server/src/config.ts`. The sandbox App
and repository from the experiments are used for the live check; the production App is registered at
deployment, when the webhook URL exists.

**Settings:** `APP_ID` (the app id or client id, used as the JWT `iss`) and `APP_KEY_PATH` (an absolute path;
the key itself is never put in a setting).

**The key file.** The server refuses to start (exit 1, a message naming the problem and never the contents) if
the file is missing, is not a regular file, cannot be read, can be read by group or others (any mode bit in
`0o077`; 600 or 400 pass), is not a private key, is not RSA, or is under 2048 bits. The file is opened once and
checked on that handle. The key is kept as a Node `KeyObject`, never as text. Start-up stays offline: a wrong
`APP_ID` shows in the live check, and in the first token request.

**App JWT.** RS256; `iat` 60 s in the past (clock drift), `exp` 8 minutes ahead (9 minutes in all; GitHub
allows 10). A new one is signed for every token request; none is kept.

**Installation tokens.** `POST /app/installations/{id}/access_tokens` with `repository_ids` (one repository)
and an explicit permission set, never the app's full set:

| Set | Permissions | Used for |
| --- | --- | --- |
| `read` | metadata, contents, issues, actions, statuses, pull_requests, checks: all read | evaluating in observe mode (steps 4 to 7) |
| `write` | the same, with checks and pull_requests raised to write | step 8 only; nothing asks for it before |

The cache is in memory only (never on disk or in the database; the package has no database import). A token is
reused until fewer than 5 minutes remain **by the `expires_at` GitHub sent**, not by an assumed hour. At most
1000 tokens are held (the oldest goes first); tokens close to expiry are dropped when there is a new one to
keep. Callers asking for the same token at the same time share one request. A failure is never cached.
`invalidate` drops one token and `forget(installationId)` drops an installation's (the suspend and delete
webhooks will call it). `request()` calls the API with the token: on a **401 with a token that came from the
cache** it drops that token, gets a fresh one and sends the request once more; a second 401 is returned, never
retried again. A 401 on a token fetched just for that request is returned at once.

**No assumption about the token.** Only "no whitespace or control characters". No length (GitHub is moving to
a longer format, about 520 characters) and no prefix. Tested with 20, 40, 255, 520 and 4000 characters. The CLI's
`resolveToken` lost its 255-character cap for the same reason (decision 33). A reply over 64 KiB is refused.

**Permission audit.** Metadata: implied by every call. Contents: the contract file and the changed files
(step 4, 5). Issues: accepted and linked issues (step 5). Actions: workflow runs held for approval (step 5).
Commit statuses: required checks that are commit statuses (step 5). Pull requests read: the PR, its files,
reviews and requested reviewers (step 5). Checks read: required check runs (step 5). Checks write: the gate's
check run (step 8). Pull requests write: the status comment and labels (step 8). Nothing is requested that no step
uses. Webhook events to subscribe: `pull_request`, `pull_request_review`, `issues`, `check_run`, `workflow_run`,
`status`, `push`, `installation`, `installation_repositories`.

Proves (tests in `packages/github/test/appAuth.test.ts` and `apps/server/test`):
- The JWT is RS256, verifies with the public key, and has exactly the claims above; a new one for every request.
- The token request names one repository and exactly the permissions of the set.
- The cache follows `expires_at` (tested with a 10-minute and a 2-minute token, and a one-hour token), shares
  concurrent requests, forgets failures, and is bounded.
- The 401 rule, both paths: a cached token is replaced and the request retried once; a second 401 is reported;
  other statuses are not retried.
- A canary key and token never appear in any error, stack, console or stderr output, printed object, or in the
  error of a `fetch` that itself repeats the request. The assertions are booleans, so a failure does not print the
  secret into the test output.
- The server does not start with a missing, unreadable, empty, non-RSA, short, or group/other-readable key
  (tested with real files and modes, and in a spawned server process).
- Against GitHub itself: `scripts/live-check-app-auth.ts` (below).

**Live check** (run by the owner, with the sandbox App; nothing is created unless `--write`):

```bash
export APP_ID=123456
export APP_KEY_PATH="$HOME/.keys/stackkora.pem"   # absolute, chmod 600
export REPO=Abhishekchill/stackkora-sandbox
node scripts/live-check-app-auth.ts           # read-only
node scripts/live-check-app-auth.ts --write   # also creates ONE neutral check run on the sandbox
OTHER_REPO=owner/another-repo node scripts/live-check-app-auth.ts --write   # also: a token for REPO is refused on another repo
```

Result on 10 December 2026 (sandbox, both runs): all PASS, exit 0; the installation token is 390 characters; the cross-repository line was skipped because the app is installed on the sandbox only, so one-repository scoping rests on the unit tests until the app is installed on a second repository (`docs/EXPERIMENTS.md`). Expected: every line `PASS`, the last line "All checks passed.", exit 0. The read token reads the repository,
its contents, pull requests, issues and workflow runs (200), and is refused (403) when it tries to create a
check run, write a file, or comment. With `--write`, the write token creates a check run (201).

### Step 4. Contract from the default branch

Built 11 December 2026 (decision 35). `packages/github/src/contractFile.ts` reads, `apps/server/src/contract.ts`
decides and stores (`refreshContract`), `apps/server/src/forget.ts` deletes. Migration `0002` adds
`repositories.contract_yaml` and `contract_etag`.

**Reading.** `GET /repos/{owner}/{repo}/contents/.github/stackkora.yml` with the `read` token and **no `ref`**, so
GitHub answers from the default branch and a pull request cannot change its own rules. The stored ETag is sent;
a `304` reads nothing more. The bytes go to `parseContractText`, the reader `validate` uses, so the limits are
the same. The contents API reads *through* a symlink to a file of the repository, so after any `200` the git
tree of the default branch is read as well: the mode at `.github` and `.github/stackkora.yml` says whether it is
a symlink, and the blob id must match, or the read is repeated (a push came between).

**Every refresh first asks whether the repository is still public** (`GET /installation/repositories` with the
repository's token). If it is private, or does not say, nothing is read, the stored contract is cleared and
nothing is evaluated. The same call creates and updates the `installations` and `repositories` rows.

| GitHub answers | Stored | Evaluation uses |
| --- | --- | --- |
| A new valid file | text, blob sha as version, ETag; error cleared | the new contract |
| 304 | unchanged | the stored state |
| A broken file (also a symlink, folder, submodule, or over 32 KiB), a valid one before | error, ETag; the last valid text stays | the last valid contract |
| A broken file, none before | error, ETag | nothing: not set up |
| No file (404) | contract, version, ETag, error cleared | nothing: not set up (deleting turns the repository off) |
| Private repository | contract, version, ETag, error cleared | nothing |
| 403, 5xx, network error | unchanged | nothing: the call fails and the job is retried |

**Reporting.** `contract_error` holds the parser's messages (line and column, never the file's text); the log
holds the repository id and the number of problems. Observe mode posts nothing to GitHub (decision 28), so a
maintainer sees the error in the observe report (step 7) and, from step 8, in a check run.

**Wiring is step 6.** Repository jobs now carry `installationId`. No worker runs yet: step 6 starts it, calls
`refreshContract` before every evaluation and on `contract` jobs, calls `forgetInstallation` (and
`auth.forget`) when the app is uninstalled and `forgetRepositories` when repositories are removed, and its
hourly repair job refreshes every repository, because a repository that turns private sends us no event we use.

Known limit: replacing the file with a symlink to a file with **exactly the same bytes** gives the same ETag, so
it is noticed only when those bytes change. The rules applied are identical until then.

Proves (tests in `packages/github/test/contractFile.test.ts` and `apps/server/test/contract.test.ts`):
- No request carries a `ref`.
- Each row of the table, against a real database; broken, then 304, then fixed.
- A repository that turned private is not read and loses its stored contract; one never seen gets no row.
- Uninstall and removal delete the contract, pull requests and evaluations (inside a purge transaction).
- The file's text and the token appear in no log line or error.

**Live check** (run by the owner): `scripts/live-check-contract.ts`, against a scratch database, after each change
to the sandbox's contract: valid, broken, symlink, deleted.

### Step 5. Facts for a live PR

The biggest step. Build the live reader on `packages/github`, the same readers the backtest uses, plus what
the backtest could not do.

| Fact | Open question to settle by experiment |
| --- | --- |
| `authorHasWriteAccess` | Endpoint (candidate: `GET /repos/{owner}/{repo}/collaborators/{username}/permission`), which app permission it needs, and how it treats organisation members, team-granted access and outside collaborators. Threshold: write, maintain and admin count; decide triage. Lacking the permission gives unknown, never exempt (decision 13) |
| Vouched file | Define the format of `.github/VOUCHED.td`. A missing file is a known empty list; one that exists but cannot be read is unknown |
| Held fork CI (`approve-ci`) | Workflow runs with `action_required`, read live |
| Competing PRs | Open PRs that close the same issue (a warning only) |
| Fork commit status | Whether a status set on a fork's copy of a commit shows on the PR (decision 21, not yet proved) |

Proves:
- **Parity test:** the live reader and the backtest reader, given the same closed PR, produce the same facts.
  Differences are listed and explained, not hidden.
- Every fact that cannot be read is `unknown` with a reason, never a pass.
- The write-access experiment is recorded in `docs/EXPERIMENTS.md` with the real results, like experiments 1 to 5.

### Step 6. Evaluate and persist, in observe mode

Build: a job per PR event: gather facts, run the engine, append an `evaluations` row (decision, reasons,
contract version, engine version), update `pull_requests` and the review slots. The hourly repair job
compares our records with GitHub and queues anything missed. **Observe mode posts nothing to GitHub.**

Proves:
- Same facts and contract give the same decision (replay a stored evaluation).
- Two events for the last slot never give it twice (a test with concurrent jobs against a real database).
- A dropped event is found by the repair job within the hour.
- Latency from event to stored decision: measure it; target 95% within 60 seconds (FOUNDATION).
- Nothing in observe mode calls a write endpoint on GitHub (the client used in observe has no write methods).

### Step 7. Observe report

Build: one command that reads the database and prints, per repository and week: PRs seen, decisions by group,
reasons (as in the backtest report), the share that could not be judged, and **what the maintainers actually did**
(merged, closed, still open) next to what the rules said. Per-PR lists go only to `interviews/`, gitignored, as
in decision 24. The public form has totals and reasons only.

Proves:
- Live false alarms can be measured: merged PRs the rules would have held. This is the success measure
  "good outside PRs wrongly held, under 5%".
- The "Most PRs could not be judged" warning also appears here.

### Step 8. Write back (built during the trial)

Build, for `mode: enforce` only: one check run, one self-updating comment, one `intake/` status label,
`intake/override`. Nothing can close a PR.

Proves:
- A fork PR goes end to end on our own test repository: opened, checked, labelled, commented, CI approved,
  made `ready`, merged.
- The comment is edited, never duplicated; it is posted only when the text changes (rate limits).
- A hostile title, branch name or file name is escaped and cannot mention anyone or break the Markdown.
- The client used for writing has no way to close or merge a PR (a test lists its methods).
- The check text is read as a maintainer and as an outsider (the experiment 5 gap) and is understandable to both.
- `observe` and `enforce` give the same decision; only what is posted differs.

### Step 9. Onboarding on install

Build: when the app is installed, run what `doctor` does against that installation and show the result to the
maintainer before enforcement. First test which permissions it needs to read the branch ruleset (required
checks), and whether a private repository would need more. Do not assume.

Proves:
- Run on the first contracts of vite and home-assistant, it finds the two mistakes it found in 3a.
- Reading the ruleset makes the required-check advice stronger, or the plan says why it did not.

## 2. Hosting

The service is small: one Node process, three routes, one Postgres, pg-boss inside Postgres. Nothing needs
more than one small instance. It must be always on, because GitHub does not resend failed deliveries, so a
host that puts the service to sleep is out.

Prices below come from a web search on 9 December 2026 and were not read from the providers' own price pages
in full. Confirm each before paying.

| Option | Monthly cost (service + database) | For | Against |
| --- | --- | --- | --- |
| **A. Render: Starter web service + Basic Postgres** | About $7 + $6 (small plan) + storage at $0.30 per GB: roughly $13 to $15 | One dashboard; secret files; deploys from the repository; cheapest all-in | The smallest database plan is only 256 MB and its backup and restore limits are unverified |
| B. Fly.io machine + Fly Managed Postgres | About $2 to $4 + $38: roughly $41 | Backups and high availability included; small machine | About three times the price of A for a trial of three repositories |
| C. Fly.io or Render service + Neon Postgres | About $2 to $7 + Neon pay-as-you-go ($0.106 per compute-hour, $0.35 per GB): $0 to about $20 | Database cost near zero if idle | Scale-to-zero does not suit pg-boss, which polls: the database would never sleep, so assume the always-on price (about $19 for a quarter-CPU) |
| D. A VPS with Postgres installed by us | About $5 to $10 | Cheapest | We would run, patch and back up the database ourselves, on 15 hours a week. Rejected |

**Recommendation: A, Render, for the trial.** It is the smallest bill and the fewest moving parts. Two things
decide whether it stays: (1) a backup is made and **restored once** on the chosen database plan, against the
targets (lose at most 24 hours, recover within 4); (2) the private key can be supplied as a secret file whose
path goes in `APP_KEY_PATH`. If either fails, move the database to the Neon or Fly option; the app does not
change, because it only needs a Postgres connection string.

Other costs: the app's URL on the host's own domain (no domain bought for the trial), Sentry free tier
(confirm), GitHub free. Expected bill for the 4-week trial: about $15. CLAUDE.md says to ask before
deploying: the owner approves the first deployment, and the first deployment has only observe mode.

Deployment hardening (monitoring, backup restore test, key rotation steps, runbook) is Phase 5 and takes
its own 20 hours; this plan only needs enough of it to run the trial safely.

## 3. Risks that shape the order

- **Write-access fact (step 5).** If it cannot be read reliably, exemptions are wrong in both directions.
  The experiment comes before any code that depends on it, and the fallback is `unknown`.
- **Private repositories.** FOUNDATION says public repositories only in the first release, while onboarding
  (item 10) says the app can read private ones. This plan keeps public only; see decision C.
- **Statuses on fork PRs** (decision 21) are unproved. If they do not show, status-based required checks go
  to `unknown` for fork PRs, and the first trial avoids projects that depend on them.
- **First contracts are always wrong** (3a lesson). So no trial starts without `doctor` clean and a backtest the
  maintainer has gone through.

## 4. What each milestone lets us say

| After step | We can say, with evidence |
| --- | --- |
| 2 | A forged or repeated webhook does nothing |
| 3 | The app reads with the smallest permissions and never leaks its key |
| 5 | A live PR gets the same facts as the backtest gave it |
| 6 | The service decides every PR event within a minute and loses none |
| 7 | On live PRs, the share of good PRs it would have wrongly held |
| 8 | A fork PR completes the whole flow, and nothing can close a PR |

## 5. First trial: observe mode

**Who.** The first run is our own repository (the Phase 5 gate: one week without manual repair), then one
maintainer who said yes to question 12, on one public repository. Not three at once: the first partner finds
the problems.

**Before the trial, for each project.**
1. `stackkora doctor` is clean on their contract; no `[unknown]` left unexplained.
2. A backtest ran with their contract, and the maintainer went through the held PRs with us. The per-PR lists
   stay in `interviews/`. Only totals and reasons are shared.
3. The maintainer, not us, commits `.github/stackkora.yml` to the default branch with `mode: observe`.
4. They install the app on **selected repositories**, one repository, public only.
5. A written note says what is collected (GitHub IDs, PR numbers, statuses, decision reasons; no source code),
   that decisions are deleted after 90 days and delivery IDs after 30, that uninstalling removes their data
   within 30 days, and that nothing is ever posted or closed in observe mode.

**What the PR page shows in observe mode: nothing.** No comment, no label, no check. Contributors see no
difference. Results live in our database and in the observe report (step 7).

**During the 4 weeks.**
- Weekly, 15 minutes: the maintainer reads the observe report: what the rules said against what they did.
- Per PR the maintainer disagrees with, we record why. That becomes a contract change or an engine fix.
- Contract changes are made by the maintainer on the default branch, never by us.
- Step 8 is built and tested on our own repository meanwhile. It is not switched on for the partner.

**Stop or fix conditions.**

| Signal | Threshold | Action |
| --- | --- | --- |
| Good PRs wrongly held (merged PRs the rules would hold) | 5% or more | Fix the contract or the rule before going on; do not ask to enforce |
| Share of PRs that could not be judged | More than half | Run `doctor`; the contract is probably wrong |
| Event to stored decision | Under 95% within 60 seconds | Fix before more projects join |
| A held PR we cannot explain | Any | Stop and explain it |
| Any write call to GitHub, any leaked secret | Any | Stop, rotate, tell the maintainer |

**Kill switch.** The maintainer can suspend or uninstall the app at any time; the service then does nothing for
that repository. Our own off switch is to remove the repository from the database.

**End of trial.** A short written result with the observe numbers. The maintainer decides whether to move to
`enforce`. The target is 2 of 3 partners enforcing. We do not ask for enforcement until step 8 has passed its
end-to-end test.

## 6. Decisions (accepted on 9 December 2026, recorded as decisions 27 to 31 in FOUNDATION)

| | Decision | Accepted as |
| --- | --- | --- |
| A | Hosting | Render (option A), with the backup restore test as the condition |
| B | What observe shows on GitHub | Nothing. A neutral check run would be visible to contributors, and observe is "no comments, no labels" |
| C | Private repositories | Refuse them in the first release, as FOUNDATION's security section says. Drop private repositories from item 10 until a partner needs them |
| D | Triage permission counts as write access? | No. Write, maintain and admin only; the experiment in step 5 confirms |
| E | Order | Observe first, write-back during the trial (the change in section 1) |

Steps 1 to 7 need no maintainer. Deployment still needs the owner's OK (CLAUDE.md), and step 8 still needs the agreement in section 0.
