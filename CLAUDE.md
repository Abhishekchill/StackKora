# StackKora

A GitHub App that checks outside pull requests against a project's own rules, then
gives maintainers a short, fair, review-ready queue. Built by one developer.

Full requirements, architecture, security and roadmap: `docs/FOUNDATION.md`.
Read it before planning any work. It is the source of truth for scope.

## Current status

- Phase: 3a (Engine and backtest) is DONE; the gate is met (3 of 266 merged outside PRs held across five repos with final contracts, each explained; see `docs/BACKTEST-SUMMARY.md`). Phase 3b (GitHub App) is under way by `docs/PHASE-3B-PLAN.md`: steps 1 to 7 (up to a working observe mode) are built without waiting for maintainer agreements (decision 26, 9 December 2026); step 8, write-back, waits for at least one maintainer to agree to a trial. Step 1 (database: `apps/server` migrations, pg-boss queue) is committed; step 2 (webhook receiver, decision 32) is committed; step 3 (app authentication, decision 33) is committed and passed the live check; step 4 (contract from the default branch, decision 35) is built and waits for the owner's commit and live check; step 5 (facts for a live PR) is next. What 3b needs: `docs/FOUNDATION.md`, "Phase 3b needs".
- Decided on 8 December 2026: no AI-written questions in the first release; limit
  PRs that are `ready` at once; 15 hours a week.
- Engine stages: 1 contract schema (done), 2 facts and results (done), 3 the seven
  rules (done), 4 combining rules into a decision
  (done), 5 the queue (done), 6 the CLI: `validate` (done), then `backtest` in three steps: (1) GitHub client
  with disk cache and rate limits (done), (2) rebuilding facts as of the merge time (done), (3) classification, report, `--dry-run` and `--no-exemptions` (done; first fastify run done). Then general settings (decision 18): `required_checks.when_paths`, `tests_changed.source_paths`, `size.ignore`, status `maintainer-review` (done); `accepted_issue.required_when` and the `--seen` flag added; fastify rerun and eslint done; eslint rewritten from its website rules; `required_when.title_prefixes` and commit-status checks (decision 21) added; mui/material-ui held-out contract (real status names from its branch ruleset) waits for the owner's OK. Then per-rule `level: hold | warn` (decision 22; `tests_changed` defaults to warn); vite and home-assistant held-out runs and `docs/BACKTEST-SUMMARY.md` (done). Last item: `stackkora doctor` (decision 23, done; it catches both first-contract mistakes on vite and home-assistant). Then reports with no per-PR detail and `--private-details` (decision 24), `*` in check names and doctor advice for versioned names (decision 25). The database
  starts Phase 3b.

Update this section when a decision is made or a phase ends. Record decisions in
`docs/FOUNDATION.md` too.

## How to work with me

- Work in small stages. Before writing code, explain in simple language what we
  are building and why, then wait for my go-ahead.
- Inspect existing files before changing them. Never assume that a dependency,
  API or setting exists; check it.
- After each stage, tell me how to run and test it, and what result to expect.
- Do not start the next phase until its gate in the roadmap has passed.
- If there are real alternatives, compare them briefly and recommend one.
- Challenge my ideas when you see a better option. Ask before major decisions.
- Do not add features outside the first-release list without asking.
- Update the docs in the same change as the behaviour.
- The owner does all commits, pushes and GitHub website steps. Never do them;
  give the exact steps, and a commit message after each stage.
- Ask before deploying.

## Planned stack

TypeScript (strict), Node 26 LTS, pnpm workspaces, Octokit, Fastify, Postgres,
pg-boss, Kysely with SQL migrations, Zod, Vitest, ESLint, Pino, Sentry.

Check current stable versions before installing. Keep dependencies few.

## Planned layout

- `packages/engine`: rules and queue logic. No network, database or clock access.
- `packages/github`: reads facts from GitHub and writes status back
- `apps/server`: webhooks, jobs, database
- `apps/cli`: `backtest` and `validate`

Dependencies point towards the engine, never away from it.

## Rules that must never be broken

- Never run contributor code on our server.
- Never close a pull request automatically.
- Read the contract file only from the default branch.
- Verify the webhook signature on the raw request body before parsing it.
- Treat all PR titles, descriptions, branch names and file names as hostile input.
- Never commit secrets. Keep `.env` and `*.pem` in `.gitignore`, and never print
  the app's private key.
- Missing information is "unknown", never a pass.
- Ask for the smallest GitHub permissions that work.

## Commands

Run `nvm use` first (Node 26, from `.nvmrc`).

- `pnpm install`
- `pnpm typecheck`
- `pnpm test` (the server tests need Postgres: a local one on port 5432, or `TEST_DATABASE_URL` with a user who
  may create databases; each test file makes and drops its own database. They fail, not skip, when none answers;
  `STACKKORA_SKIP_DB_TESTS=1` skips them on purpose, and CI never does)
- `pnpm lint`
- `pnpm mutate` mutation check: breaks the code on purpose, one small change at a time, and the tests must fail
  each time (`scripts/mutate.ts`, mutants in `scripts/mutants.ts`; `--changed`, `--only=<text>`, `--keep`). Exit 1
  if a mutant survives. **Per step, run only `pnpm mutate --changed`** (mutants of files changed since the last
  commit, so run it before the owner commits; add mutants for new code first, and it names changed source files
  that have none). **Run the full `pnpm mutate` once at the end of each phase and before any release** (it takes
  over an hour). **Mutation testing runs only in a temporary copy, never in the working tree** (a mutant once reached
  a commit). Never apply a mutant by hand in the repo. The script ends by checking the working tree is untouched.
  A test for code that could loop forever must run it in a child process with a timeout (a Vitest timeout cannot
  stop a loop that blocks the thread; see `names.test.ts`). CI has `timeout-minutes: 10`; Vitest `testTimeout` is 10 s.
- `pnpm stackkora validate <file>` checks a contract file (exit 0 valid, 1 invalid,
  2 could not run).
- `pnpm stackkora doctor owner/repo --contract <file>` checks a contract against the 20 most recent PRs, labels and
  files of a public repository, and prints the exact fix for each problem (exit 0 none, 1 problems or invalid
  contract, 2 could not run). Read-only.
- `pnpm stackkora backtest owner/repo --contract <file> [--limit N] [--since DATE] [--out FILE]
  [--force] [--dry-run] [--no-exemptions] [--seen] [--private-details]` judges past PRs of a public repository and writes a
  Markdown report with totals and reasons only (no PR, author or title). `--private-details` also writes the per-PR
  lists to `interviews/` (gitignored; refuses otherwise). Never publish those. Needs `GITHUB_TOKEN` (or `gh auth token`). Read-only.

The server (`apps/server`) needs `GITHUB_WEBHOOK_SECRET` (32+ characters), `DATABASE_URL`, `APP_ID`, `APP_KEY_PATH` (absolute path to the App's private key, mode 600 or 400; the server refuses to start otherwise) and optionally `PORT`; it has no worker yet. `node scripts/live-check-app-auth.ts` checks app authentication against the sandbox repository (read-only unless `--write`). TypeScript stays on 6.0 until typescript-eslint
supports 7.
