# StackKora

**Early development. There is nothing to install yet.**

StackKora will be a GitHub App that turns a project's outside pull requests into
a short, fair, review-ready queue.

## The problem

Pull requests have become almost free to write, but a person still has to review
each one. Busy open-source projects get more than their maintainers can read, and
newcomers get silence or a rejection without a reason.

## How it will work

1. A project writes its rules in `.github/stackkora.yml`: for example, the pull
   request closes an accepted issue, stays within a size limit and passes CI.
2. StackKora checks each outside pull request against those rules.
3. The contributor sees what is missing, or their place in the queue, in one
   comment, one check result and one label such as `intake/ready`.
4. Maintainers review the `ready` list, which has a limited number of slots.

Authors with write access and other exempt contributors skip the rules and the queue. A
maintainer can add `intake/override` to do the same for any pull request.

Three commands: `stackkora validate` checks a rules file, `stackkora doctor` checks that it fits a
repository (do its checks, labels and paths exist?), and `stackkora backtest` tries it on
a public repository's past pull requests and writes a Markdown report.

## Principles

- Never close a pull request automatically.
- Never run contributor code on our server.
- No AI-authorship detection and no reputation scores.
- Missing information is "unknown", never a pass.
- Rules are read only from the default branch, so a pull request cannot change
  its own rules.
- Ask for the smallest GitHub permissions that work.

## Running the checks

You need Node 26 (see `.nvmrc`) and pnpm 12.

```bash
nvm use
pnpm install
pnpm typecheck
pnpm test
pnpm lint
```

You can already check a contract file:

```bash
pnpm stackkora validate path/to/stackkora.yml

# Needs GITHUB_TOKEN (read-only, public data) or `gh auth login`.
# Run doctor first: it catches names, labels and paths that cannot work, with the exact fix.
pnpm stackkora doctor owner/repo --contract path/to/stackkora.yml
# Then start with --dry-run.
pnpm stackkora backtest owner/repo --contract path/to/stackkora.yml --dry-run
pnpm stackkora backtest owner/repo --contract path/to/stackkora.yml --limit 100
```

More detail: [docs/FOUNDATION.md](docs/FOUNDATION.md).
