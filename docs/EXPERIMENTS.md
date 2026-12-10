# GitHub experiments (Phase 2)

Five assumptions the design depends on. The scripts in `experiments/` are
throwaway; the results recorded here are what we keep.

## Setup (once)

1. **Test repository.** A new **public** repository, separate from the project,
   for example `stackkora-sandbox`, created with a README.
2. **CI workflow.** Add `.github/workflows/ci.yml` to its default branch:

   ```yaml
   name: ci
   on: pull_request
   permissions:
     contents: read
   jobs:
     test:
       runs-on: ubuntu-latest
       steps:
         - run: echo ok
   ```

3. **Fork approval.** Repository Settings → Actions → General: require approval
   for first-time contributors.
4. **Test app.** GitHub Settings → Developer settings → GitHub Apps → New.
   Any name and homepage URL. **Untick "Webhook → Active".** Install only on this
   account. Repository permissions, and nothing else:

   | Permission | Level |
   | --- | --- |
   | Metadata, Contents, Issues, Actions, Commit statuses | Read-only |
   | Checks, Pull requests | Read and write |

5. **Key.** Generate a private key. Keep the `.pem` outside the project folder
   and run `chmod 600` on it.
6. **Install** the app on the test repository only.
7. **Second account.** An account with no merged work in the test repository,
   to fork it and open pull requests.
8. **Environment**, in the terminal that runs the scripts:

   ```bash
   export APP_ID=123456                              # on the app's settings page
   export APP_KEY_PATH="$HOME/.keys/stackkora.pem" # the path, never the key
   export REPO=your-name/stackkora-sandbox
   node experiments/run.ts setup
   ```

   Expected: the repository name and exactly the permissions above.

## Exception granted on 9 December 2026

For the sandbox only (`Abhishekchill/stackkora-sandbox`), the owner allowed the
test app to edit the title, description and base branch of PR #3, and to delete
the stray `Closes #1` comment on it. Never `Abhishekchill/StackKora`. Never
merge or close PR #3. Closing issues stays a manual step: the app has no
Issues write.

## The experiments

`N` is the pull request number. Do 2 first: it needs a fork PR whose CI has not
been approved yet.

### 1. Pull requests write is enough for labels

`node experiments/run.ts labels N`

Pass: label created (201), applied (200) and comment posted (201), with Issues
read-only.

Result: **passed** (9 December 2026, PR #3). With Issues read-only and Pull
requests write: create label 201, apply label 200, post comment 201.

### 2. The app can see CI waiting for approval

Open a PR from the second account's fork. Before approving, run
`node experiments/run.ts ci-waiting N`. Approve on the website, then run again.

Pass: the first output marks the run `action_required` and the second does not.
Record the exact fields.

Result: **passed** (9 December 2026, PR #3 from a fork, author association `NONE`).
Before approval, `GET /repos/{repo}/actions/runs?head_sha=SHA` returned one run
with `status: completed` and `conclusion: action_required`, and the check-runs
list for that commit was empty. After approval the run said `conclusion: success`
and one check run existed. The rule must therefore read workflow runs, not check
runs, to see a held PR.

### 3. CI results can be tied to GitHub Actions

After CI has finished: `node experiments/run.ts ci-source N`. The script also
posts its own passing check called `test`, as an impostor.

Pass: the real `test` has app slug `github-actions` and the impostor has ours.
Record the GitHub Actions app ID.

Result: **passed** (9 December 2026). The real `test` check has app ID `15368`
(slug `github-actions`). The impostor, same name and also `success`, has our
app's ID. The rule must match on app ID, not on name. A PR that edits the
workflow itself still runs as `github-actions`, which is why protected paths exist.

### 4. Linked-issue data is reliable for fork PRs

Create two issues, one labelled `accepted`. Run
`node experiments/run.ts linked-issue N` after each change:

| Case | Expected | Got |
| --- | --- | --- |
| Fork PR body says `Closes #1` | Issue 1 with its labels | Pass: issue 1, state `OPEN`, label `accepted` |
| Body says `Closes #1, closes #2` | Both | Pass: issue 1 (`accepted`) and issue 2 (no labels) |
| Body mentions `#1` without a keyword | None | Pass: empty list (body `Related to #1`) |
| Keyword removed from the body | None | Pass: going from `Closes #1, closes #2` to `Related to #1` emptied the list within a minute |
| Issue linked from the PR sidebar by the maintainer | That issue | Pass: issue 1 with `accepted`, body only said `Related to #1` |
| PR targets a non-default branch, with `Closes #1` | None (rule would hold it) | Pass: empty list with base `dev` and the saved body `Closes #1`. Control: base back to `main` gave issue 1 at once |
| Linked issue is closed | Listed with state `CLOSED` | Pass: issue 1 listed with `state: CLOSED` and its `accepted` label |

Pass: every row matches, or the difference is one the rule can handle.

Result: **passed** (9 December 2026, PR #3). All seven rows match. The data
follows body edits within a minute, sidebar links count like keywords, a PR aimed
at a non-default branch has no link, and a closed issue is still listed, so the
rule must check `state == OPEN` itself. One mistake worth remembering: a
`Closes` line typed into a comment does nothing; only the description counts.

### 5. Statuses display clearly on fork PRs

For each of `success`, `failure`, `neutral`, `action_required`, `in_progress`:
`node experiments/run.ts status N <state>`. Each state gets its own check name
(`stackkora-<state>`), so all five show together. Look at the PR as the
maintainer and as the contributor.

Pass: both can tell the result apart and read the title and summary.

Result: **passed in part** (9 December 2026, PR #3). Checked as the repository
owner: the PR summary read "1 failing, 1 needs attention, 1 pending" with a bar
in green, grey, orange and red, and the merge box said "Able to merge: some
non-required checks are failing or still in progress". Not checked: reading each
check's title and summary text, and the view of an outsider (skipped: the
repository is public and the summary is the same for everyone). Consequence: the
gate's check does not block merging unless a project makes it required, which
matches the advice to leave it optional until trusted.

## Afterwards

Update the checklist in `FOUNDATION.md`, change the design where an assumption
failed, delete `experiments/` (and its entry in `tsconfig.json`), and delete the
test app's key.

## Phase 3a: backtest experiments (9 December 2026)

Read-only, on the public repository `fastify/fastify` (private: false), with a
fine-grained read-only token that was never printed. About 25 requests; the rate
limit was at 4977 of 5000 afterwards. Scripts were throwaway, outside the project.

Why fastify: well known, medium-sized, steady outside PRs, GitHub Actions CI.

### Findings

| Question | Result |
| --- | --- |
| Do closing links survive on merged PRs? | **Yes.** `closingIssuesReferences` listed the issue on merged PRs back to 2017 (#149 → #148). |
| Is the linked issue's state today the state at merge? | **No.** Every linked issue is `CLOSED` now. The backtest must rebuild state from events. |
| Do issue events give the state at merge? | **Yes.** `timelineItems` (labeled, unlabeled, closed, reopened) has the data. PR #2806 → issue #1107: closed 2018, reopened 2021-01-17, closed again at the merge. PR #2778 → issue #2760: label `semver-minor` added in 2023, two years after the merge, so today's labels are wrong. |
| The merge's own close event | The `ClosedEvent` has the same timestamp as `mergedAt`. It is caused by the merge, so replay only events **strictly before** the merge time. |
| Event list size | `first: 50` returned `totalCount`; if it is above 50 the replay must page, else the fact is unknown. |
| Base branch | Old PRs have base `master`; the repository's default is `main` today. Merged PRs also have base `next`. Judging against today's default would hold almost every old PR, so a PR whose base is not the current default is reported as unknown for the base-dependent rules, with the reason. |
| CI results for old PRs | PRs from 2016 to 2025 and Jan 2026 have **0 check runs and 0 workflow runs**; April 2026 onward has results (33 to 41 check runs). The limit sits between 7 and 10 months ago. Empty cannot be told from "never ran", so empty is **unknown**, never a pass. |
| CI app IDs | `15368` (GitHub Actions) and `156372` (a security app) both appear, so matching by app ID works on real data. |
| Legacy commit statuses | None on any sampled PR. Not needed. |
| Edited descriptions | `lastEditedAt` is available. In the 12 sampled PRs none was edited after the merge, but several were edited before it. |
| Authors | `authorAssociation` is present (MEMBER, CONTRIBUTOR, NONE). Deleted accounts have a null author, so the author is unknown. |
| Labels | fastify has **no triage label** (`accepted` or similar). The backtest contract for it uses `accepted_issue` off. |
| Required checks | The branch-protection endpoint answers 403 (needs admin), so the required check names must come from the contract, matched against the workflow and check names seen on recent PRs. |

### Consequences for the build

- Replay issue events strictly before the merge time; unknown when the list is incomplete.
- Empty CI is unknown. Add the age at which results disappear to the report as a note.
- Base branch other than today's default: unknown for rules that depend on it.
- Null author: unknown, never exempt.
- The contract is chosen per project and printed at the top of the report.

### Step 2 checks (9 December 2026, fastify/fastify)

| Question | Result |
| --- | --- |
| Do closed, unmerged PRs keep their issue links? | **Yes.** For example #7256 and #7267 both link issue #7246, which is still open. |
| Who closes the issue on a merge? | Sometimes the PR, sometimes a **commit** (#6990 → #6987). Either way the `ClosedEvent` is at the merge moment, so "strictly before the end" is the rule; the closer is not used. |
| Search syntax | `is:merged merged:>=DATE`, `is:closed is:unmerged closed:>=DATE` and `merged:<TIMESTAMP` all work. Counting an author's earlier merged PRs with `merged:<` the merge time gave plausible numbers (1, 3, 4, 11). |
| Check-run fields | `started_at`, `completed_at`, `status`, `conclusion`, `app.id`, `head_sha`, with `filter=all` listing every attempt. `completed_at` can be a second before `started_at`, so only the start is used to drop results from after the end. |
| A run after the merge | `create_issue` on #7302's head commit started 13 seconds after the merge. Results that start after the end are dropped. |
| Workflow run conclusions | Workflow runs can end in `startup_failure`, which the engine's type does not list. It is read as a failure; any other unknown value makes the CI fact unknown. |
| Cost | 20 PRs (10 merged, 10 closed) with one required check and a merged-PR exemption: 34 requests, 1 GraphQL point and no core points on the live run. |

## Phase 3a: commit-status experiments (9 December 2026, read-only)

Why: mui/material-ui's CI is CircleCI, which reports **commit statuses** (`ci/circleci: test_unit`),
not check runs. Everything below used `GET` only: on `mui/material-ui`, and on the sandbox
`Abhishekchill/stackkora-sandbox` (its test app can read statuses but not write them, and the
instruction was read-only). Scripts are not kept; the numbers are from this day.

| Question | Result |
| --- | --- |
| Who is the creator of a status? | It depends on the CI. `argos` and `deploy/netlify` are created by one fixed account (`argos-ci[bot]`, type Bot). CircleCI's `ci/circleci: *` are created by a **User**, and not a fixed one: over 40 PRs there were 16 different accounts, all maintainers. **Within one commit, each job's status can have a different creator** (10 accounts for 10 jobs). A fork contributor (`NONE`) is never the creator of a status on the base repository. |
| Can a creator be pinned? | For a bot such as `argos-ci[bot]`, yes. For CircleCI in mui, no: it would mean listing a maintainer pool that changes. |
| Does a status set in a fork's copy of the commit show on the PR? | **Not proved by reading.** 77 fork PRs were checked: every one had 43 to 64 statuses on the base repository for its head commit and **0** on the fork's repository, so no example exists to look at. The sandbox's only PR (#3, from a fork) has 0 statuses on both sides and 7 check runs. What is known: a status belongs to one repository and one commit id, and setting one on the base repository needs write access there. The code therefore reads statuses **only from the base repository** (`/repos/{base}/commits/{sha}/statuses`), never from the fork. Proving the fork side needs a write (a status posted on a fork), which is an owner step on the sandbox. |
| States | `success`, `pending`, `failure`, `error`. A failed job showed `failure`; a running one `pending`. |
| Several statuses for one context | The list is newest first and every status has an increasing `id`, so the highest `id` for a context is its current state. |
| How long are statuses kept? | **About 90 days.** Closed PRs up to 84 days old still had all their statuses; at 93 days and older, 0, while their check runs were still there (to at least 119 days). Statuses expire much sooner than check runs, so in a backtest a commit with **no** status at all cannot be told from one whose statuses have expired. |

### How a trusted status is identified (decided before the code)

A status counts for a required status check only if all of these hold:

1. It was read from the **base repository's** list for the PR's latest commit.
2. Its `context` equals the configured `name` exactly.
3. Its creator is acceptable:
   - If the contract lists `creators`, the creator's login must be one of them (not case sensitive).
   - Otherwise the creator must be an account of type **User**. A Bot, or a deleted account, does not count unless listed.
4. Of the statuses for that context that pass 1 to 3, the one with the highest `id` decides: `success` passes, `pending` is running, `failure` and `error` fail.

Why a User by default: a workflow that runs with the repository token (and a privileged
workflow that runs outsider code) posts as `github-actions[bot]`, so a Bot creator is exactly where a
faked `success` could come from. A User creator needs a person's or an integration's own token,
which outsiders do not have on the base repository. A bot CI (Argos, Jenkins bots) is accepted
by naming it in `creators`. A status from someone else with the same context is ignored, not trusted.

In a backtest the statuses created after the end are dropped. If a contract needs statuses and
the commit has none at all, the CI fact is **unknown** (they may have expired), not a missing check.

## Phase 3b step 3: app authentication, live check (10 December 2026, sandbox)

Run by the owner with `scripts/live-check-app-auth.ts` against the sandbox App and `Abhishekchill/stackkora-sandbox`,
once read-only and once with `--write`. Both runs: every line PASS, exit 0.

| Question | Result |
| --- | --- |
| Does GitHub accept the app JWT (RS256, `iat` 60 s back, `exp` 8 minutes ahead)? | Yes. The installation of the sandbox was found with it. |
| How long is an installation token? | **390 characters.** GitHub already issues tokens far longer than the 255 the CLI once allowed, and has announced a new, longer format (about 520). The code assumes only "no whitespace". |
| Is a second request for the same token served from memory? | Yes: one request to GitHub for two calls. |
| Does the read token read what evaluating needs? | Yes (HTTP 200): the repository, its contents, pull requests, issues and workflow runs, and the latest commit. |
| Is the read token refused for writes? | Yes (HTTP 403): creating a check run, writing a file (an empty body, so nothing could have been created) and commenting on an issue. |
| Does the write token work, and is it a different token? | Yes. A neutral check run was created on the sandbox (201). |
| Is a token for one repository refused on another? | **Not checked live.** The app is installed on the sandbox only, so the cross-repository check was skipped. One-repository scoping is covered by the unit tests, which prove that the token request names exactly one `repository_ids` entry; the check that GitHub then enforces it is still open and can be run later with `OTHER_REPO=...` once the app is installed on a second repository. |

Consequence: nothing to change in the design. `docs/PHASE-3B-PLAN.md` step 3 records the same result.
