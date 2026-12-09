# StackKora

StackKora checks outside pull requests against a project's own written rules, and gives maintainers
a short, fair queue of the ones worth reviewing.

**Early development. The GitHub App does not exist yet.** What exists today is a command-line
tool that tries a set of rules on a public repository's past pull requests, so a maintainer can
see what the rules would have done before anything is switched on.

Feedback: [GitHub Discussions](https://github.com/Abhishekchill/StackKora/discussions).

## The problem

Pull requests are now almost free to write, but a person still has to read each one. Busy projects
get more outside pull requests than their maintainers can review, and newcomers get silence, or a
rejection without a reason.

## What StackKora will do

1. A project writes its rules in `.github/stackkora.yml`: for example, a pull request must close an
   accepted issue, stay within a size limit and pass the required CI checks.
2. StackKora checks each **outside** pull request against those rules. Maintainers and other
   exempt people skip them.
3. The contributor sees what is missing, or their place in the queue, in one comment, one check
   result and one label.
4. Maintainers review a short `ready` list with a limited number of slots.

It never closes a pull request, never runs contributor code, and treats missing information as
"unknown", never as a pass. It starts in `observe` mode, where it blocks nobody.

## What exists today

| Part | State |
| --- | --- |
| The rules engine (seven rules, one decision, the queue) | Built and tested |
| `stackkora validate`: is the rules file well formed? | Works |
| `stackkora doctor`: does the rules file fit this repository? | Works |
| `stackkora backtest`: what would the rules have done to past PRs? | Works |
| The GitHub App (webhooks, status checks, labels, database) | **Not started** |

## Backtest results

We replayed recent merged and closed outside PRs of five public projects. Nothing was posted to any
project, and none of them has seen this. The rules are our reading of each project's public docs
and branch rules, not their files.

*False alarm*: a PR the maintainers merged that StackKora would have held. *Closed held*: a PR the
maintainers closed without merging that StackKora would have held, so it might not have needed a
human.

| Project | Status of the run | False alarms | Closed held | Notes |
| --- | --- | --- | --- | --- |
| fastify | seen, rules tuned twice | 0 of 34 (0%) | 5 of 83 (6%) | first rules: 3 of 32 and 18 of 83 |
| eslint | seen, rules tuned four times | 3 of 63 (4.8%) | 7 of 79 (8.9%) | first rules: 35 of 63 (56%) |
| material-ui | held-out first run, now seen | 0 of 34 (0%) | 7 of 30 (23%) | first run: 8 of 34 (24%) |
| vite | held-out first run, now seen | 0 of 53 (0%) | 6 of 80 (7.5%) | first run: 4 of 80; 42 of the 80 closed still have no CI result to judge |
| home-assistant | held-out; the first run judged nothing | 0 of 82 (0%) | 4 of 22 (18%) | numbers are from a second, seen run |

Maintainers of these projects: if you'd like your project removed or corrected, open an issue.
The reports in [backtests/](backtests/) name no individual pull request, author or title: only totals
and reasons.

What to take from it, honestly:

- **Every first set of rules had a mistake.** Most were found only by looking at the results: a check
  that is skipped on some PRs, a check that is really a commit status, a test rule that held type-only
  and docs changes. The final rules look good because they were fixed after we saw the numbers.
  Only the first runs were held-out, and those were worse.
- **`stackkora doctor` exists because of that.** It catches names, types, labels, paths and skipped
  checks that can never work. It cannot tell whether your project really enforces a rule.
- **We did not measure saved review time.** "Closed held" is the share of closed PRs that
  would not have waited for a human. Many closed PRs are abandoned or rejected on merit, which no rule can catch.
- Samples are the most recently updated PRs, not random. More in [docs/BACKTEST-SUMMARY.md](docs/BACKTEST-SUMMARY.md).

## Try it on your project

You need Node 26 (see `.nvmrc`), pnpm 12 and a GitHub token that can read public data
(`GITHUB_TOKEN`, or `gh auth login`). Everything below is read-only and public repositories only.

```bash
nvm use && pnpm install
```

Write a rules file, for example:

```yaml
version: 1
mode: observe
rules:
  accepted_issue:          # a new feature needs an accepted issue; a bug fix does not
    label: accepted
    required_when:
      title_prefixes: ["feat"]
  size:
    max_files: 20
    max_lines: 600
  required_checks:         # a * matches any run of characters, so a version bump
    - Lint                 # in the name does not break the rule
    - "Test: node-*"
```

Then, in this order:

```bash
pnpm stackkora validate stackkora.yml                      # is the file well formed?
pnpm stackkora doctor owner/repo --contract stackkora.yml  # does it fit the repo? prints the exact fix
pnpm stackkora backtest owner/repo --contract stackkora.yml --dry-run   # cost, no requests
pnpm stackkora backtest owner/repo --contract stackkora.yml --limit 100 # writes a Markdown report
```

If most PRs could not be judged, the report says so at the top: run `doctor` and fix the rules
first. The report names no individual PR. To get one for your own use, add `--private-details`:
it writes every held, warned and waiting PR to `interviews/` (which must be gitignored). All settings are in
[docs/CONTRACT.md](docs/CONTRACT.md).

## Rules that never change

- Never close a pull request automatically.
- Never run contributor code on our server.
- Rules are read only from the default branch, so a pull request cannot change its own rules.
- Pull request titles, descriptions, branch names and file names are treated as hostile input.
- No AI-authorship detection and no reputation scores.
- Ask for the smallest GitHub permissions that work.

## Development

```bash
pnpm typecheck && pnpm test && pnpm lint
```

Plans, decisions and the roadmap: [docs/FOUNDATION.md](docs/FOUNDATION.md). Experiments that
tested GitHub's behaviour: [docs/EXPERIMENTS.md](docs/EXPERIMENTS.md).

## Licence

[Apache-2.0](LICENSE).
