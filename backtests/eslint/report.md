# StackKora backtest: eslint/eslint

Generated 2026-12-09. Window: PRs merged or closed since 2026-06-09. Read 100 of 315 merged PRs and 100 of 105 closed without merging (`--limit 100` means up to 100 merged plus up to 100 closed PRs, most recently updated first).

## Contract used

This contract was applied to every PR. It is a guess at the project's real practice, so other settings give other numbers.

- `accepted_issue`: every linked issue must be open and labelled "accepted"
- `size`: off
- `protected_paths`: changes to .github/workflows/\*\* wait for a maintainer's decision
- `required_checks`: off
- `tests_changed`: off
- `ai_disclosure`: off
- `competing_pr`: off
- exemptions: none

- Competing PR check is switched off in every backtest: it would need every PR that was open at the time.

<details><summary>The contract file as given</summary>

```yaml
# Written from eslint/eslint's CONTRIBUTING.md and its label list only. Not an official ESLint file.
# CONTRIBUTING.md only points to website pages, so every rule it does not state is off or default.
version: 1
mode: observe
rules:
  accepted_issue:             # label "accepted": "There is consensus among the team that this change meets the ..."
    label: accepted
  size: off                   # CONTRIBUTING.md states no size norm
  protected_paths:
    - ".github/workflows/**"  # default: CI files need a maintainer
  required_checks: off        # CONTRIBUTING.md names no check
  tests_changed: off          # not stated in CONTRIBUTING.md
  ai_disclosure: off          # an AI policy exists, but CONTRIBUTING.md gives no marker line to look for
  competing_pr: off
```

</details>

## The two numbers

- Merged PRs that would have been held (false alarms): **35 of 63 judged (55.6%)**
  - Could not be judged because data was missing: **0**
  - If every one of those had been held: up to **35 of 63** judged
- Closed, unmerged PRs that would have been held (likely saved review time): **52 of 79 judged (65.8%)**
  - Could not be judged because data was missing: **2**
  - If every one of those had been held: up to **54 of 79** judged
- Waiting for a maintainer's decision (protected paths): merged **0** of 63 judged, closed **0** of 79 judged. These are not holds: the author cannot fix them, and a merged one is not a false alarm.

"Held" means at least one rule failed. Missing data is never counted as a hold or a pass.

### Merged PRs that would have been held

| PRs | Rule | Reason |
| --- | --- | --- |
| 33 | `accepted_issue` | This PR does not close any issue. Link an issue labelled "…" by writing "…" in the description. |
| 2 | `accepted_issue` | Every issue this PR closes must be open and labelled "…". Problems: \#N does not have the label. Change the links in the description, or ask a maintainer. |

- [#21643](https://github.com/eslint/eslint/pull/21643) test: cover \`SourceCode\#getTokenBefore\(\)\` and \`getTokensBefore\(\)\`: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21649](https://github.com/eslint/eslint/pull/21649) chore: update the default visitor keys in \`Traverser\` JSDoc: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21609](https://github.com/eslint/eslint/pull/21609) fix: handle AccessorProperty in astUtils: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21642](https://github.com/eslint/eslint/pull/21642) chore: update ecosystem plugins (one of 8 PRs with the same author and title): This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21568](https://github.com/eslint/eslint/pull/21568) perf: merge only new config entries in rules and languageOptions: Every issue this PR closes must be open and labelled "accepted". Problems: \#21538 does not have the label. Change the links in the description, or ask a maintainer.
- [#21367](https://github.com/eslint/eslint/pull/21367) fix: show whole astral character in \`no-useless-escape\` message: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21636](https://github.com/eslint/eslint/pull/21636) chore: update \`source-code\` paths in \`eslint.config.js\`: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21612](https://github.com/eslint/eslint/pull/21612) ci: update \`source-code\` path in labeler: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21627](https://github.com/eslint/eslint/pull/21627) test: fix \`getFirstTokens\` type assertions: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21604](https://github.com/eslint/eslint/pull/21604) fix: add missing semicolon in \`logical-assignment-operators\` autofix: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21605](https://github.com/eslint/eslint/pull/21605) docs: preserve message placeholders in formatter examples: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21611](https://github.com/eslint/eslint/pull/21611) chore: update ecosystem plugins (one of 8 PRs with the same author and title): This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21595](https://github.com/eslint/eslint/pull/21595) test: cover \`SourceCode\#getLoc\(\)\` and \`getRange\(\)\`: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21594](https://github.com/eslint/eslint/pull/21594) docs: fix typo in Node.js API documentation: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21570](https://github.com/eslint/eslint/pull/21570) fix: handle trailing commas in no-unused-vars suggestions: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21591](https://github.com/eslint/eslint/pull/21591) chore: use spaces for YAML indentation in .editorconfig: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21536](https://github.com/eslint/eslint/pull/21536) fix: handle heritage and qualified types in \`no-use-before-define\`: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21577](https://github.com/eslint/eslint/pull/21577) feat: suggest comparing with both \`null\` and \`undefined\` in \`eqeqeq\`: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21579](https://github.com/eslint/eslint/pull/21579) chore: update ecosystem plugins (one of 8 PRs with the same author and title): This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21540](https://github.com/eslint/eslint/pull/21540) fix: handle TS assertions on callees in \`no-invalid-this\`: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21566](https://github.com/eslint/eslint/pull/21566) chore: update ecosystem plugins (one of 8 PRs with the same author and title): This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21531](https://github.com/eslint/eslint/pull/21531) fix: skip type parameters in \`getOpeningParenOfParams\`: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21527](https://github.com/eslint/eslint/pull/21527) fix: preserve inline \`type\` modifier in \`no-useless-rename\` autofix: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21511](https://github.com/eslint/eslint/pull/21511) chore: update ecosystem plugins (one of 8 PRs with the same author and title): This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21492](https://github.com/eslint/eslint/pull/21492) fix: require \`minimatch&#64;11.0.1\` or higher to avoid CVE-2026-118764: Every issue this PR closes must be open and labelled "accepted". Problems: \#21463 does not have the label. Change the links in the description, or ask a maintainer.
- [#21469](https://github.com/eslint/eslint/pull/21469) feat: update error location to head for \`default-case\`: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21478](https://github.com/eslint/eslint/pull/21478) chore: update ecosystem plugins (one of 8 PRs with the same author and title): This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21472](https://github.com/eslint/eslint/pull/21472) docs: fix typo in custom rules documentation: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21449](https://github.com/eslint/eslint/pull/21449) fix: \`no-restricted-globals\` crash on global objects as property values: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21452](https://github.com/eslint/eslint/pull/21452) docs: replace \`--rulesdir\` with a virtual plugin in custom rules docs: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21442](https://github.com/eslint/eslint/pull/21442) fix: \`no-invalid-this\` crash on \`accessor\` fields without initializer: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21445](https://github.com/eslint/eslint/pull/21445) chore: update ecosystem plugins (one of 8 PRs with the same author and title): This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21400](https://github.com/eslint/eslint/pull/21400) feat: fix property descriptor handling in \`func-name-matching\`: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21374](https://github.com/eslint/eslint/pull/21374) docs: update loadESLint\(\) documentation for v10: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21420](https://github.com/eslint/eslint/pull/21420) chore: update ecosystem plugins (one of 8 PRs with the same author and title): This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.

### Closed, unmerged PRs that would have been held

Most common reasons:

| PRs | Rule | Reason |
| --- | --- | --- |
| 37 | `accepted_issue` | This PR does not close any issue. Link an issue labelled "…" by writing "…" in the description. |
| 14 | `accepted_issue` | Every issue this PR closes must be open and labelled "…". Problems: \#N does not have the label. Change the links in the description, or ask a maintainer. |
| 1 | `accepted_issue` | Every issue this PR closes must be open and labelled "…". Problems: \#N is closed and does not have the label. Change the links in the description, or ask a maintainer. |

- [#21621](https://github.com/eslint/eslint/pull/21621) chore: bump cross-spawn: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21625](https://github.com/eslint/eslint/pull/21625) docs: add related rules to arrow-parens: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21596](https://github.com/eslint/eslint/pull/21596) fix: handle TS assertions in no-constant-binary-expression: Every issue this PR closes must be open and labelled "accepted". Problems: \#21590 does not have the label. Change the links in the description, or ask a maintainer.
- [#21601](https://github.com/eslint/eslint/pull/21601) fix: match AST node type selectors case-insensitively: Every issue this PR closes must be open and labelled "accepted". Problems: \#21584 does not have the label. Change the links in the description, or ask a maintainer.
- [#21350](https://github.com/eslint/eslint/pull/21350) feat: add \`ecmaVersion: 2027\`, fix globals: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21435](https://github.com/eslint/eslint/pull/21435) fix: avoid unsafe eqeqeq autofix for typeof vs non-string: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21384](https://github.com/eslint/eslint/pull/21384) fix: ignore function expressions with a TS this parameter in prefer-arrow-callback: Every issue this PR closes must be open and labelled "accepted". Problems: \#21155 does not have the label. Change the links in the description, or ask a maintainer.
- [#21366](https://github.com/eslint/eslint/pull/21366) docs: remove stale Tidelift references: Every issue this PR closes must be open and labelled "accepted". Problems: \#21242 does not have the label. Change the links in the description, or ask a maintainer.
- [#21334](https://github.com/eslint/eslint/pull/21334) Update configuration-files.md: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21327](https://github.com/eslint/eslint/pull/21327) docs: remove duplicate examples of correct code: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21326](https://github.com/eslint/eslint/pull/21326) docs: Duplicates of examples with correct code: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21317](https://github.com/eslint/eslint/pull/21317) perf: index previous tests in no-duplicate-case: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21298](https://github.com/eslint/eslint/pull/21298) fix: no-unreachable reports false positives on module export declarations: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21241](https://github.com/eslint/eslint/pull/21241) fix: avoid false positives in consistent-return for shadowed undefined: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21088](https://github.com/eslint/eslint/pull/21088) feat: enable new option tsconfigPaths in jiti 2.7.0: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21284](https://github.com/eslint/eslint/pull/21284) fix: detect control character escapes in no-control-regex: Every issue this PR closes must be open and labelled "accepted". Problems: \#21281 does not have the label. Change the links in the description, or ask a maintainer.
- [#21278](https://github.com/eslint/eslint/pull/21278) chore: update dependency file-entry-cache to v11 \[17733\]: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21205](https://github.com/eslint/eslint/pull/21205) docs: update moved compat-table links in Further Reading: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21206](https://github.com/eslint/eslint/pull/21206) test: add error locations to \`no-extra-boolean-cast\`: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21240](https://github.com/eslint/eslint/pull/21240) docs: add inspect.software health badge: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21237](https://github.com/eslint/eslint/pull/21237) feat: report references inside IIFEs in \`no-use-before-define\`: Every issue this PR closes must be open and labelled "accepted". Problems: \#21224 does not have the label. Change the links in the description, or ask a maintainer.
- [#21234](https://github.com/eslint/eslint/pull/21234) docs: warn that --cache can go stale if files change mid-run: Every issue this PR closes must be open and labelled "accepted". Problems: \#21188 does not have the label. Change the links in the description, or ask a maintainer.
- [#21236](https://github.com/eslint/eslint/pull/21236) fix: use-isnan should detect globalThis.NaN: Every issue this PR closes must be open and labelled "accepted". Problems: \#20854 does not have the label. Change the links in the description, or ask a maintainer.
- [#21232](https://github.com/eslint/eslint/pull/21232) Rename index.md to index.md: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21227](https://github.com/eslint/eslint/pull/21227) feat: add merge-friendly suppressions format: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21225](https://github.com/eslint/eslint/pull/21225) fix: detect globalThis.NaN in use-isnan rule: Every issue this PR closes must be open and labelled "accepted". Problems: \#20854 does not have the label. Change the links in the description, or ask a maintainer.
- [#21222](https://github.com/eslint/eslint/pull/21222) docs: note that --cache can serve stale results for cross-file rules: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21211](https://github.com/eslint/eslint/pull/21211) docs: Added spacing and slightly Updated wording: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21195](https://github.com/eslint/eslint/pull/21195) chore: Pin Action Version for Supply Chain Attack: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21177](https://github.com/eslint/eslint/pull/21177) docs: replace deprecated semi rule in examples: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21161](https://github.com/eslint/eslint/pull/21161) fix\(getter-return\): avoid false positives with shadowed Object: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21153](https://github.com/eslint/eslint/pull/21153) fix: treat imports with different attributes as distinct modules: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21154](https://github.com/eslint/eslint/pull/21154) docs: include TypeScript config names in CLI help: Every issue this PR closes must be open and labelled "accepted". Problems: \#21111 does not have the label. Change the links in the description, or ask a maintainer.
- [#21142](https://github.com/eslint/eslint/pull/21142) chore: format JSDoc variable names with backticks: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21135](https://github.com/eslint/eslint/pull/21135) fix: detect loop condition updates in arrow and function expressions: Every issue this PR closes must be open and labelled "accepted". Problems: \#21085 does not have the label. Change the links in the description, or ask a maintainer.
- [#21125](https://github.com/eslint/eslint/pull/21125) fix: do not clutter output with "0 errors": This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21127](https://github.com/eslint/eslint/pull/21127) fix: detect undeclared global objects in no-restricted-globals (one of 2 PRs with the same author and title): Every issue this PR closes must be open and labelled "accepted". Problems: \#21121 is closed and does not have the label. Change the links in the description, or ask a maintainer.
- [#21126](https://github.com/eslint/eslint/pull/21126) fix: detect undeclared global objects in no-restricted-globals (one of 2 PRs with the same author and title): Every issue this PR closes must be open and labelled "accepted". Problems: \#21121 does not have the label. Change the links in the description, or ask a maintainer.
- [#21100](https://github.com/eslint/eslint/pull/21100) chore: update HTTP URLs to HTTPS in JSDoc and comments: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21075](https://github.com/eslint/eslint/pull/21075) feat: add checkTernaryOperands option to no-unmodified-loop-condition: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#20864](https://github.com/eslint/eslint/pull/20864) fix: detect unmodified variables in ternaries in no-unmodified-loop-c…: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21072](https://github.com/eslint/eslint/pull/21072) feat: link rule IDs to docs URLs in stylish formatter: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#20975](https://github.com/eslint/eslint/pull/20975) fix: honor maximum option when set to zero: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21064](https://github.com/eslint/eslint/pull/21064) test: add regression test for globalThis.NaN in use-isnan rule: Every issue this PR closes must be open and labelled "accepted". Problems: \#20854 does not have the label. Change the links in the description, or ask a maintainer.
- [#20952](https://github.com/eslint/eslint/pull/20952) chore: add ignore-scripts=true to .npmrc: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21028](https://github.com/eslint/eslint/pull/21028) feat: suggest Object.is\(\) in no-compare-neg-zero: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21023](https://github.com/eslint/eslint/pull/21023) fix: require descriptions for globalThis Symbol: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21020](https://github.com/eslint/eslint/pull/21020) fix: check globalThis native nonconstructors: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21024](https://github.com/eslint/eslint/pull/21024) fix: check globalThis wrapper constructors: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- [#21022](https://github.com/eslint/eslint/pull/21022) fix: check globalThis Promise executor returns: This PR does not close any issue. Link an issue labelled "accepted" by writing "Closes \#123" in the description.
- and 2 more

### PRs that would have waited for maintainer review

None.

## What happened to every PR

| Group | Merged | Closed |
| --- | --- | --- |
| eligible | 28 | 25 |
| needs-work | 35 | 52 |
| maintainer-review | 0 | 0 |
| approve-ci | 0 | 0 |
| checking | 0 | 2 |
| exempt | 0 | 0 |
| other-base | 0 | 0 |
| draft | 0 | 4 |
| excluded | 37 | 17 |

### Left out before judging

| Reason | Merged | Closed |
| --- | --- | --- |
| bot | 15 | 7 |
| owner | 0 | 0 |
| member | 22 | 10 |
| collaborator | 0 | 0 |
| deleted author | 0 | 0 |

### Exempt (skipped the rules)

None.

### Different base branch: 0 PRs

These did not target today's default branch, so they are not judged (the default may have been renamed since).

### Repeated PRs

The same author sent the same title more than once. Each PR is counted on its own above, so one person re-sending a PR counts several times.

| PRs | Title | Which |
| --- | --- | --- |
| 8 PRs | chore: update ecosystem plugins | [#21420](https://github.com/eslint/eslint/pull/21420), [#21445](https://github.com/eslint/eslint/pull/21445), [#21478](https://github.com/eslint/eslint/pull/21478), [#21511](https://github.com/eslint/eslint/pull/21511), [#21566](https://github.com/eslint/eslint/pull/21566), [#21579](https://github.com/eslint/eslint/pull/21579), [#21611](https://github.com/eslint/eslint/pull/21611), [#21642](https://github.com/eslint/eslint/pull/21642) |
| 2 PRs | fix: detect undeclared global objects in no-restricted-globals | [#21126](https://github.com/eslint/eslint/pull/21126), [#21127](https://github.com/eslint/eslint/pull/21127) |

## Why PRs were checking

"Missing data" is something that could not be read. "Pending" is something the project does itself, such as a skipped job.

| PRs | Kind | Rule | Reason |
| --- | --- | --- | --- |
| 2 | missing data | `accepted_issue` | The description was edited after the pull request ended, so what it said then cannot be known. The issues it linked may have changed. |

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

- Requests: 26 (1 answered "not modified", 8 reused from the GraphQL cache)
- GraphQL points: 3
- REST points: 0
- Search points: unknown (a limit window reset during the run)
