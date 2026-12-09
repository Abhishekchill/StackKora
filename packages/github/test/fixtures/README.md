# Fixtures

Recorded on 9 December 2026 from the public repository `fastify/fastify`, using the
same GraphQL fields and REST answers the backtest reads (see `src/past.ts`).

Only the fields the code reads are kept. Titles and descriptions are replaced with
fixed text, logins are replaced with `user-N` (a bot is `bot-1`), and a deleted
author stays `null`. `fixtures.test.ts` checks that no file holds a token, a cookie,
an email address, or a field the code does not read.

| File | Why it is here |
| --- | --- |
| `pr-2806` | Issue closed, reopened, relabelled, then closed by the merge |
| `pr-2778` | A label added to the issue two years after the merge |
| `pr-2790` | Ordinary merged PR with a labelled issue |
| `pr-2745` | The issue's own close happens at the merge moment |
| `pr-6990` | Issue closed by a commit at the merge moment |
| `pr-6907` | Recent merged PR with a link |
| `pr-7256` | Closed without merging, with an open issue |
| `pr-149` | Author deleted (`null`) |
| `pr-7171-bot` | Author is a Bot |
| `pr-7302` | Base branch is not the default; author is a MEMBER |
| `ci-6881`, `ci-7302` | Check runs and workflow runs that still exist |
| `ci-2806-expired` | What GitHub returns once results are gone: nothing |
