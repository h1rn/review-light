# review-light: handoff for AI coding tools

Read this first, then `README.md` (what it does and its limits) and `DEMO.md`
(the 90-second pitch). "review-light" is a working name.

## What this project is

A warning light for AI-written code that nobody has reviewed.

Coding bots now write large amounts of code, and it is committed under the
developer's name. A pull-request approval is one click that covers the whole
change, so nobody can tell which AI-written lines a person actually looked at.
review-light records which lines a bot wrote, shows them to the reviewer block
by block, tracks which blocks a named person signed off, and warns on the pull
request while AI-written code remains unreviewed.

It is a warning light, not proof: it makes skipped review visible. It never
claims a reviewer understood the code.

## Context

This is a hackathon project. The event has an open theme and judges on
creativity, technical impressiveness and solving a meaningful problem. Most of
the current code was written before the event; check the event's rules on
pre-built work before presenting, and be exact about what was built when.

Not everyone on the team is a programmer. Explain changes in plain language,
and keep documentation readable by someone who does not code.

## How it works

1. **Record.** A Claude Code `PostToolUse` hook (`src/record-edit.mjs`) runs
   after each Edit or Write. It stores fingerprints (short hashes) of the lines
   the bot wrote in `.git/review-light/edits.jsonl`.
2. **Label.** Git hooks (`post-commit`, `post-rewrite`) run
   `src/attribute-commit.mjs`, which matches each added line of the commit
   against those fingerprints and saves the result as a git note in
   `refs/notes/review-light`.
3. **View.** `src/lib/range.mjs` uses `git blame` to combine the notes of all
   commits in a pull request. Every added line is `ai` (bot-written), `na`
   (not attributed) or `unrecorded` (commit has no note).
4. **Review.** `review-light serve <base> <head>` opens a page on the
   reviewer's own computer. Bot-written lines are grouped into blocks of at
   most 40 lines. A reviewer types their name, then marks blocks as read or
   comments on them. Time on screen is measured per block, and a sign-off
   faster than one second per line is flagged as quick.
5. **Share.** Sign-offs are stored in `refs/review-light/signoffs` and pushed
   with `review-light sync`. There is no server.
6. **Warn.** A commit status named `review-light` is set on the pull request:
   `pending` (yellow) while bot-written lines are unreviewed, `success` once
   every block has a name on it, `failure` only with `--strict`. It is set by
   the GitHub Action (`action.yml`) and by `sync --github` through `gh`.

## File map

| Path | Purpose |
|---|---|
| `src/cli.mjs` | All commands: install, uninstall, status, report, range, serve, check, sync |
| `src/record-edit.mjs` | Claude Code hook entry point |
| `src/attribute-commit.mjs` | Git post-commit and post-rewrite entry point |
| `src/push-notes.mjs` | Git pre-push entry point: pushes notes with the code |
| `src/server.mjs` | Local-only HTTP server for the review page |
| `src/web/` | The review page: plain HTML, CSS and JavaScript |
| `src/lib/record.mjs` | Turns a hook message into recorded fingerprints |
| `src/lib/attribute.mjs` | Labels a commit's added lines; reads and writes notes |
| `src/lib/range.mjs` | The pull-request view across several commits |
| `src/lib/view.mjs` | Diff hunks and blocks for the page |
| `src/lib/reviews.mjs` | Sign-off rules: ticks, comments, the quick flag |
| `src/lib/signoffs.mjs` | Merging and sharing sign-offs through git refs |
| `src/lib/summary.mjs` | The headline numbers and warning text |
| `src/lib/github.mjs` | Commit status and the workflow run summary |
| `action.yml` | GitHub Action wrapper around `check --github` |
| `scripts/make-demo.mjs` | Generates a local demo project in `demo/repo` |
| `test/` | 30 tests, run with `node --test` |

## Commands

```
node --test                                              run the tests
node scripts/make-demo.mjs                               build the local demo
node src/cli.mjs serve main add-discount-codes --repo demo/repo
node src/cli.mjs check main add-discount-codes --repo demo/repo
node src/cli.mjs install <project>                       switch recording on in one project
```

Needs Node 20 or newer and git. There is nothing to install.

## Rules for changing this code

- **No dependencies.** Plain Node ES modules and the standard library only.
  The page uses no frameworks and loads nothing from the internet.
- **Never read conversation transcripts.** The hook receives a
  `transcript_path`; do not open it. Store fingerprints, never source text,
  prompts or chat content. There are tests that assert this.
- **No background services and no outside network calls.** The only network
  use is git push/fetch and the GitHub commit status.
- **Do not add git-ai as a dependency.** It was evaluated and rejected: its
  background service copied all local AI chat transcripts into an upload queue
  by default.
- **Hooks must never block.** Every hook script swallows its errors and exits 0.
- **Lean toward "needs review".** When attribution is uncertain, prefer an
  error that flags code for review over one that hides bot-written code.
- **`install` touches one project only.** It writes that project's
  `.claude/settings.json` and git hooks. Nothing global.
- **Windows first.** The owner's machine is Windows with Git Bash. Watch path
  separators and line endings.
- **Every behaviour change needs a test.** Tests build throwaway git projects
  in the temp folder and never contact GitHub (`REVIEW_LIGHT_STATUS=off`).
- **State limits honestly.** "Not attributed" does not mean "written by a
  person". The bot-written count is a minimum. A tick is not proof of reading.

## Current state

Working and tested: the recorder (also checked once with a real Claude Code
session: 10 of 10 lines labelled correctly), the review page, sharing through
git refs, the GitHub status, and the GitHub Action.

Known limits: one bot (Claude Code) only; edits a bot makes through shell
commands are not recorded; the reviewer's name is typed, not verified; the
review page is not hosted; merge commits are skipped; the demo's bot edits are
simulated by a script.

## GitHub setup

- `h1rn/review-light`: this repository. Private for now.
- `h1rn/review-light-demo`: a sample shop project with one open pull request
  (#1, branch `add-discount-codes`) and the workflow that runs this Action.
  The bot-written code there contains one planted bug for reviewers to find:
  in `shop/discounts.py`, `if used > discount.max_uses` should be `>=`.
- This repository's Actions access is set so the owner's other private
  repositories can use the Action.

Be careful with the demo: `serve --sync` and `sync` upload sign-offs to
GitHub. Sign-offs made while testing will change the demo's status. To reset,
delete `.git/review-light/reviews.json` and the `refs/review-light/signoffs`
ref locally and on the remote, then run `sync <base> <head> --github`.
Re-running `scripts/make-demo.mjs` rebuilds only the local demo and breaks its
link to the GitHub demo repository.

## What is left

1. Rehearse the pitch in `DEMO.md` and record a backup video.
2. Run the five-person test: do reviewers find the planted bug more often
   with review-light than without?
3. Verify the reviewer's name through GitHub sign-in.
4. Support a second coding bot.
5. Record edits that a bot makes through shell commands.
6. Rename the workflow job so its green tick is not mistaken for a pass.
7. Optional: host the review page; rank unreviewed blocks by risk.
8. Make both repositories public before judging.
