# The contract file

`.github/stackkora.yml`, read **only from the default branch**. A PR cannot
change its own rules. Every setting is optional except `version`. Unknown
settings are errors, so a typo is reported instead of ignored.
A file with a newer `version` than this StackKora supports gets one error telling
the author to update StackKora or use the supported version.

## How the app reads it

The app reads the file again before it evaluates, only from the default branch. It must be a regular file: a
**symlink**, a folder or a submodule counts as broken. If a new version is broken, the last valid one stays in
use and the problems are recorded. If the file is **deleted**, StackKora stops checking the repository. It only
works on public repositories: if one becomes private, the stored contract is deleted.

## Reading the file

`parseContractText` (in `packages/engine`) reads the bytes of the file, and
`stackkora validate <file>` runs it from the command line. A file is refused when
it:
- is larger than **32 KiB** (counted in bytes; only the start of a bigger file is read),
- is not valid UTF-8, or has a control character other than tab and line breaks,
- has more than one YAML document,
- uses **anchors, aliases or tags** (words starting with `&`, `*` or `!`),
- lists a setting twice, or uses a list or map as a setting name,
- is not valid YAML.

It is read as **YAML 1.2**, so `off`, `on`, `no` and `yes` are plain words, not
booleans, and `010` is ten. YAML mistakes are explained in plain words with a
line and column, and never by repeating the text of the file. After that the
settings are checked, as below.

`stackkora validate` exits with 0 for a valid file, 1 for an invalid one, and 2
when it cannot run (wrong usage, or a file it cannot read).

## Settings and defaults

| Setting | Default | Meaning |
| --- | --- | --- |
| `version` | none, required | Must be `1` |
| `mode` | `observe` | `observe` reports only. `enforce` comments, labels and sets the check |
| `review_slots` | `5` | Whole number 1 to 100. How many PRs may be `ready` at once |
| `exempt.merged_prs` | none | Whole number 1 to 1000. Authors with this many merged PRs skip the rules and the queue |
| `exempt.users` | none | Up to 500 GitHub user names (`dependabot[bot]` style allowed). Skip the rules and the queue |
| `exempt.vouched_file` | none | Path of one file in the repository, no wildcards |

### Who is exempt

An exempt author skips the rules and the queue and uses no slot. The reason given
is the first that applies, in this order:
1. The `intake/override` label is on the PR (capitals do not matter).
2. The author has **write access** to the repository. GitHub's own labels are
   not used: in an organisation a real maintainer can show as MEMBER, but so can a
   person with no access to the repository.
3. The author's login is in `exempt.users` (capitals do not matter). A name
   ending in `[bot]`, such as `dependabot[bot]`, matches only an account whose
   type is Bot.
4. The author has at least `exempt.merged_prs` merged PRs in the repository.
5. The author is listed in `exempt.vouched_file`.

If none applies and a fact needed for 2, 4 or 5 could not be read, the PR is
"checking" and the rules are not run: it cannot be known whether the author is
exempt, and an unreadable fact never blames the contributor. A known exemption
always wins over an unknown one.

A `vouched_file` that does not exist is an empty list: nobody is vouched. Only a
file that exists but cannot be read counts as unknown.

### The review queue

Only `eligible` PRs enter it. See "Queue rules" in `FOUNDATION.md`. In short: at
most `review_slots` PRs are `ready`; order is by the time a PR first became
eligible, then PR number; a PR that leaves frees its slot and keeps its original
time if it returns, but never pushes out a `ready` PR; changes requested stop
counting after a new commit or a re-requested review.

### Rules

Each rule is `off` (or `false`), `on` (or `true`, meaning its defaults), or a set
of settings. An empty value such as `size:` is an error, not "off".

| Rule | Default | Settings |
| --- | --- | --- |
| `accepted_issue` | on | `label` (`accepted`, 1 to 50 characters). `required_when`: an issue is needed only when the PR changes at least `min_changed_lines` lines (additions plus deletions, 1 to 100000) and/or touches one of `paths` and/or has a title starting with one of `title_prefixes`; any one is enough. Default: always needed |
| `size` | on | `max_files` (`20`), `max_lines` (`600`), each 1 to 100000. `ignore`: paths not counted (default below) |
| `protected_paths` | `[".github/workflows/**"]` | A list of up to 50 path patterns, or `off`. A match does not fail the PR: it gives `maintainer-review` (see below) |
| `required_checks` | none required | `checks`: up to 30 entries (a name means a GitHub Actions check; `{ name, app_id }` names another CI app; `{ name, status: true }` is a commit status, see below). `allow_skipped` (`false`). `when_paths`: the checks are required only if the PR changes at least one of these paths (default: always). A check can have its own `when_paths`, which wins. A plain list is shorthand for `{ checks: [...] }` |
| `tests_changed` | off (warns when on) | `test_paths`, `ignore_paths` and `source_paths`, lists of patterns |
| `ai_disclosure` | off | `marker` (`AI use:`) |
| `competing_pr` | `warn` | `warn` or `off`. It never blocks |

### How strongly a rule speaks (`level`)

Every rule except `competing_pr` takes `level: hold` or `level: warn` among its
settings, for example `tests_changed: { level: hold }` or
`protected_paths: { paths: [...], level: warn }`. At `hold` a failed rule puts the
PR in `needs-work`. At `warn` the rule never holds a PR: any result that is not a
pass (fail, unknown, pending) is shown as a warning, and the PR's status comes from
the other rules. Defaults: `tests_changed` is `warn`; all others are `hold`.
`competing_pr` always warns, and giving it a level is an error. Setting `level`
on a rule that is `off` is not possible (there are no settings to put it in).

`tests_changed` defaults when on:
- `test_paths`: `**/*.test.*`, `**/*.spec.*`, `**/*_test.*`, `**/test_*.py`, `**/test/**`, `**/tests/**`, `**/__tests__/**`
- `ignore_paths`: `**/*.md`, `docs/**`, dotfiles and dot-folders (`**/.*`, `**/.*/**`), `**/*.json`, `**/*.yml`, `**/*.yaml`, `**/*.toml`, `**/*.lock`, `**/LICENSE*` (changes to these do not count as source changes)
- `source_paths`: not set. When set, only files matching it need tests. A test file or an ignored file is never source, whatever `source_paths` says.

`size.ignore` defaults: `docs/**`, `**/*.md`, `**/*.lock`, `**/package-lock.json`,
`**/npm-shrinkwrap.json`, `**/pnpm-lock.yaml`, `**/go.sum`. Set `ignore: []` to
count everything.

### When an issue is needed (`accepted_issue.required_when`)

Many projects say that small changes (typo fixes, docs, package upgrades) need no
issue. With `required_when`, a PR that is under `min_changed_lines`, touches
none of `paths` **and** has no title starting with `title_prefixes` needs no issue, and the rule passes with a reason saying why. It is
not checked further then: a small PR that links an unlabelled issue passes, so merging
it can close that issue. A PR over the threshold or touching a listed path is checked
as always (every linked issue open and labelled). If a fact needed to decide cannot be
read, the result is "unknown", unless the other condition already makes an issue
necessary. Lines count every file, including `size.ignore` paths.

`title_prefixes` (for example `["feat"]`) are Conventional Commit types, matched
against the PR title: `feat: x`, `feat(scope): x` and `feat!: x` all have the type
`feat`; capitals do not matter; `feature: x` is a different type; a title that is not in
that form matches nothing. **A contributor can mislabel a title** (call a feature a
"fix") **to skip the issue. This stops low effort, not determined people**: a maintainer
still sees the PR and can ask for an issue. In a backtest the title is the one the PR
had when it ended, found from its rename events; if that history cannot be read, the
result is "unknown".

### Required checks that depend on paths (`when_paths`)

Many projects run CI only for some paths (a workflow with `paths:` filters).
A docs-only PR then has no such check, and waiting for it would wait forever.
With `when_paths`, a PR that changes none of those paths does not need the check,
and the rule passes with "No required check applies to the files this PR changes."
If the list of changed files cannot be read, the result is "unknown", never a pass.

### Names with `*` (a version matrix)

CI job names often carry a version (`Lint: node-26, ubuntu-latest`), so an upgrade renames the job
and every PR would wait for a check that no longer exists. In a check name, `*` stands for any run
of characters (none, one or many; slashes and spaces too), and nothing else is special: no `?`, no
regular expressions. Capitals matter. `"Lint: node-*, ubuntu-latest"` matches `Lint: node-24, ubuntu-latest`
and `Lint: node-26, ubuntu-latest`. A name that is only `*` is refused: it would match every check.
The same works for a commit status (`ci/circleci: test_*`), and `when_paths`, `creators` and `app_id` apply as before.

A pattern stands for every **different** name it matches on the PR's latest commit: the latest result
of each counts, and **all** of them must pass (a failure outranks a running one, which outranks a skipped
one, which is pending unless `allow_skipped`). None matching is pending, "No result yet". If you only
need one job of a matrix to pass, name that job.

### Commit statuses (`status: true`)

CircleCI, Jenkins and others report a *commit status* (`ci/circleci: test_unit`), not a
GitHub check run. Write `{ name: "ci/circleci: test_unit", status: true }`. A status check
has no `app_id`; it can have `when_paths` and `creators`.

A status counts only if **all** of these hold (the reasons are in `EXPERIMENTS.md`):

1. It is on the PR's **latest commit**, read from the **base repository** only. A status set on a
   fork's copy of the commit is never read.
2. Its context equals `name` exactly (capitals matter).
3. Its creator is trusted: one of `creators` (a list of user names, not case sensitive) if you set it,
   otherwise any **User** account. A Bot, or a deleted account, is not trusted unless you list it.
   A bot CI is named: `{ name: "argos", status: true, creators: ["argos-ci[bot]"] }`.
4. Of the trusted statuses with that name, the one with the highest id is current: `success`
   passes, `pending` is running, `failure` and `error` fail.

Why a User by default: a workflow using the repository token posts as `github-actions[bot]`,
which is where a faked "success" could come from. A status from an untrusted creator is ignored,
and the reason says so. A check run with the same name never counts for a status check, and a
status never counts for a check run.

GitHub keeps commit statuses only about 90 days (check runs last longer). In a backtest,
a commit with no status at all is "unknown" (they may have expired), not a missing check.

### Protected paths and `maintainer-review`

A contributor cannot fix a protected change by editing it: only a maintainer can
decide on it. So a PR that touches a protected path is not `needs-work`. It gets the
status `maintainer-review`, is listed separately, takes no queue slot and is not in
the review queue. If another rule also fails, `needs-work` wins, because the
contributor can act on that.

### What counts as a changed line (`size`)

- **Files** are the changed paths in the PR, as GitHub reports them. A rename
  counts as one file.
- **Lines** are additions plus deletions, as GitHub reports them for the whole
  PR. A modified line is one deletion plus one addition, so it counts twice.
- A renamed file with no edits counts as one file and no lines. A binary file
  counts as one file and no lines.
- Files matching `size.ignore` are not counted, for files or lines, and the reason
  says how many were left out. Generated files outside that list still count. If
  GitHub does not give every file's numbers, the result is "unknown", never a guess.
- The rule passes when files are **at or under** `max_files` and lines are **at
  or under** `max_lines`. If GitHub cannot report the numbers, the result is
  "unknown", never a pass.

### Path patterns

Used by `protected_paths`, `tests_changed`, `size.ignore`, `required_checks.when_paths` and the checks on `vouched_file`.
Only these are special:

- `*` matches any characters inside one folder or file name.
- `**` matches any number of folders, and must be a whole folder name
  (`docs/**`, `**/*.test.*`, never `a**b`).

Everything else, including `(`, `[` and `.`, is literal, so `src/[id]/page.ts`
and `.env` work.

How patterns match a changed file's path:
- Capital letters do not matter, so `.GitHub/Workflows/` cannot sidestep
  `.github/workflows/**`.
- Dotfiles and dot folders are matched, unlike in a shell: `*` matches `.env`
  and `**` goes into `.github`.
- `**` also matches no folders: `a/**/b` matches `a/b`, and `**/*.md` matches
  `README.md`.
- A trailing `**` needs something inside: `docs/**` matches `docs/a.md` but not a
  file named `docs`.
- A trailing `/` means the folder and everything in it: `docs/` is `docs/**`. There are no regular expressions. A pattern is rejected when it
is empty, longer than 200 characters, contains a control character or `\`,
starts with `/`, or contains a `..` folder. A list holds at most 50 patterns.

### Protected paths

Fails when any changed file matches a pattern, and names up to three of the
files. An empty list protects nothing.

### Accepted issue

- The PR must be aimed at the default branch. GitHub ignores closing words
  anywhere else, so the PR then has no linked issue and fails with "Retarget it
  to `main`".
- It must close at least one issue, and **every** issue it closes must be open
  and carry the label (capitals do not matter). Otherwise `Closes #1, closes #2`
  could close an unapproved issue when merged. A closed or unlabelled issue fails
  and is named, up to three at a time. An issue in another repository never counts.
- If GitHub's issue data cannot be read, the result is "unknown", except for the
  wrong-branch failure above, which does not need it.

### Required checks

Each entry is matched by **name and app ID**, using only results for the PR's
**latest commit**. A pass on an older commit never counts, and neither does a
check with the right name from another app. If a check ran again, the latest
result counts.
- `success` and `neutral` pass. `failure`, `cancelled`, `timed_out` and `stale`
  fail, and a failure outranks everything.
- `skipped` means the check did not run, so it is **pending**, not a pass:
  "The required check "test" was skipped, so it didn't run." A project that
  skips tests on docs-only PRs sets `allow_skipped: true`, and a skipped check
  then counts as passing. `allow_skipped` never excuses a missing, running or
  failed check.
- A check that has not started while GitHub holds a workflow run for approval
  (`action_required`) gives `approve-ci`, never a failure. A check run that itself
  waits for someone to act gives `approve-ci` too.
- A check that has not finished, or has no result and no hold, gives `pending`
  with a reason. Only a full set of finished passing checks gives `pass`.
- With no required checks, the rule passes.

### Competing PR

Warns when another **open** PR in the repository closes an issue this PR closes
(closed and merged PRs do not count). It names at most three. It never fails. If
GitHub's data cannot be read it warns that nothing was checked, so it neither
passes nor holds the PR.

### Tests changed

A changed file is a **test** when it matches `test_paths`, except that a `.md`
file is never a test, even in a `tests` folder, so notes cannot satisfy the rule.
A **source** file is any changed file that is neither a test nor matched by
`ignore_paths`.
- No source files changed: passes (nothing needs a test).
- Source files and at least one test file changed: passes.
- Source files and no test file: fails.

### AI disclosure marker

The description must contain a line starting with the marker (default
`AI use:`) followed by an answer on **the same line**.
- Capitals, list and quote marks, and bold (`**AI use:** none`) are ignored.
- Lines inside `<!-- ... -->` do not count, so instructions left in a PR template
  are not an answer. An unclosed comment hides the rest of the description.
- The answer fails when it is empty, or has no letter or digit once `<...>`
  placeholders are removed, or is only `TODO` or `TBD`. `AI use: none` and
  `AI use: N/A` pass.
- With several marker lines, one real answer is enough.

## What a backtest report shows, and what it does not

A report has totals and reasons only: it names **no** PR number, title or author, because it may be
published. The reasons are grouped, and the check names in a required-check reason are shown as written in
the contract (`Required check "Lint: node-*" failed`). Text from a PR (file names, branch names) never appears.
`--private-details` also writes every held, warned, waiting and checking PR, with links and titles, and the
repeated PRs, to `interviews/<owner>-<repo>-details.md`. That folder must be in `.gitignore`: the command
refuses to run otherwise. Do not publish that file.

## Check a contract before using it (`stackkora doctor`)

```
pnpm stackkora doctor owner/repo --contract path/to/stackkora.yml
```

`validate` only proves the file is well formed. `doctor` proves it fits the repository, using
the 20 most recently updated PRs (any state), the labels and the file list. It is read-only and
public repositories only. It reports, each with the exact fix:

- **Each required check**: found as a check run (with its app), found as a commit status (and
  who made it), or never seen. It spots a check written as a run that is really a status (or the
  reverse), the wrong app id, a status made only by a Bot that is not in `creators`, a name that is
  close but not exact, a check **skipped often** (suggests `allow_skipped`, and `when_paths` when
  top-level folders tell the PRs apart), and a check that appears on only some PRs (suggests `when_paths`).
  "Often" means at least 2 PRs and at least a quarter of them.
- **Labels** in `accepted_issue` that do not exist in the repository.
- **Path patterns you wrote** (not the defaults) that match no file, and a `vouched_file` that is not there.

- **Names that look versioned** (`Lint: node-26`, `test (22.x)`): an `[advice]` finding, not a problem, with the
  name written with `*` (`Lint: node-*`), and the other versions seen if there are any. A number between two
  letters (`e2e`, `k8s`) is not a version.

What it cannot tell is reported as `[unknown]`, never as ok: no recent PR has CI results, none touched
the paths a check is limited to, more than 500 labels, or a repository too large for GitHub to list
every file. It does not judge whether a rule is a good idea: whether the project really enforces
an accepted issue, or tests, only a backtest and the maintainers can tell.

## Example

Errors for entries in the shorthand list are reported under `checks`, for
example `rules.required_checks.checks.0`.

```yaml
version: 1
mode: observe
review_slots: 5

exempt:
  merged_prs: 2
  users: [trusted-dev]
  vouched_file: .github/VOUCHED.td

rules:
  accepted_issue: { label: accepted }
  size: { max_files: 20, max_lines: 600 }
  protected_paths: [".github/workflows/**"]
  required_checks: ["test", "lint"]   # or { checks: [...], allow_skipped: true }
  tests_changed: off
  ai_disclosure: off
  competing_pr: warn
```

YAML 1.1 reads a bare `off` as `false`. Both spellings are accepted.

## Reasons contributors see

Every failing rule will return a reason a contributor can act on. For example:
"This PR targets `dev`. Retarget it to `main` so it can close its issue." These
come with the rules in Stage 3.
