# review-light: handoff for AI coding tools

You are helping one member of a three-person hackathon team. Read this whole
file before doing anything, then read:

1. `docs/TASKS.md`: who owns what, and a detailed spec for every task.
2. `README.md`: what the tool does for users, and its known limits.
3. `DEMO.md`: the 90-second pitch.

Then ask the person which role they have (Pitch lead, Technical lead or
Builder) if they have not said, summarise their tasks back to them in plain
language, and agree a plan before changing any code.

"review-light" is a working name.

## 1. The project in one paragraph

A warning light for AI-written code that nobody has reviewed. Coding bots now
write large amounts of code, and it is committed under the developer's name.
A pull-request approval is one click that covers the whole change, so nobody
can tell which AI-written lines a person actually looked at. review-light
records which lines a bot wrote, shows them to the reviewer block by block,
tracks which blocks a named person signed off and how long each was on
screen, and warns on the pull request while AI-written code remains
unreviewed.

**What it is not.** It is not proof of reading: it makes skipped review
visible, with a name on it. It does not detect AI code by guessing; bots report
their own edits. It never reads conversations with a bot.

## 2. Hackathon context

- Open-theme hackathon, 36 to 48 hours, team of three. Judged on creativity,
  technical impressiveness, and solving a meaningful problem.
- The research behind the idea found that 2026 winners had one specific user,
  one end-to-end flow a judge understands in seconds, a model or tool kept in
  check by deterministic code or a person, and proof a judge can check.
- **Most of the current code was written before the event.** The Pitch lead
  checks the rules on pre-built work (task P5). Whatever the rules say, be
  exact and honest about what was built when. Git history has the dates.
- The user of this AI tool may not be a programmer. Explain what you are doing
  in plain language, show results rather than claims, and keep docs readable
  by someone who does not code.

## 3. The team

| Role | Builds | Non-coding duty | Presents |
|---|---|---|---|
| Pitch lead (repository owner, GitHub `h1rn`) | P1 demo reset, P2 rename the automation's green tick, P3 review page polish | P4 pitch for three speakers, P5 rules check, P6 rehearsals | The problem and the close |
| Technical lead (a working developer) | T1 GitHub sign-in for reviewer names | T2 technical Q&A sheet, T3 backup video | How it works, technical questions |
| Builder | B1 support for a second coding bot (Gemini CLI) | B2 the five-person bug test, B3 the README | The live demo and the test result |

This is the split the team agreed; do not add work to anyone's task without
the team agreeing. Extra ideas are in `docs/TASKS.md` under "Optional
extras", owned by nobody. Inviting teammates and making the repositories
public can only be done by the owner and are not part of the split.

Code review rotates; nobody approves their own pull request:
the Pitch lead reviews the Builder, the Builder reviews the Technical lead, and
the Technical lead reviews the Pitch lead. Full specs are in `docs/TASKS.md`.

## 4. Setting up a computer

Needs Node 20 or newer, git, the GitHub command-line tool `gh` (logged in with
`gh auth login`), and access to both private repositories (the owner invites
each teammate as a collaborator).

```
git clone https://github.com/h1rn/review-light.git
cd review-light
node --test                       # all tests should pass; there is nothing to install
node src/cli.mjs install .        # record your own bot edits while working on this project
```

The `install` step is how the team uses review-light on itself. It writes
`.claude/settings.local.json` (never committed; it holds a path on your
computer) and three git hooks in your clone. Start a new Claude Code session
afterwards so the hook is picked up. To stop: `node src/cli.mjs uninstall .`

**The demo project.** Clone it separately and fetch its notes:

```
git clone https://github.com/h1rn/review-light-demo.git
cd review-light-demo
git checkout add-discount-codes
git checkout main
node ../review-light/src/cli.mjs sync --repo .       # fetches the recorder's notes
node ../review-light/src/cli.mjs serve main add-discount-codes --repo .
```

Do not run `scripts/make-demo.mjs` to get the demo. It builds a brand-new
local demo with a different history that no longer matches the one on GitHub.
It is only for building a demo from scratch.

## 5. How it works, step by step

1. **Record.** Claude Code runs `src/record-edit.mjs` after each file edit (a
   `PostToolUse` hook for Edit, Write, MultiEdit and NotebookEdit). It works out
   which lines the bot introduced (`src/lib/record.mjs`) and appends one line to
   `.git/review-light/edits.jsonl`: the file path and a fingerprint of each new
   line. Lines identical to text the edit replaced are not credited to the bot.
2. **Label.** Git's `post-commit` and `post-rewrite` hooks run
   `src/attribute-commit.mjs`. It compares each line the commit added with the
   recorded fingerprints for that file (`src/lib/attribute.mjs`) and saves the
   result as a git note on the commit. Merge commits are skipped.
3. **Share notes.** Git's `pre-push` hook runs `src/push-notes.mjs`, which
   fetches and merges other people's notes and pushes the notes ref.
4. **View a pull request.** `src/lib/range.mjs` runs `git blame base..head` on
   each changed file and looks up each added line in the note of the commit
   that added it. Every added line is `ai`, `na` (not attributed) or
   `unrecorded` (its commit has no note).
5. **Review.** `review-light serve <base> <head>` starts a page on the
   reviewer's own computer (`src/server.mjs`, `src/web/`). Bot-written lines
   are grouped into blocks (`src/lib/view.mjs`). The reviewer marks blocks as
   read or comments on them (`src/lib/reviews.mjs`). The name on a sign-off is
   the reviewer's GitHub login, asked once from `gh` when the page starts
   (`src/lib/identity.mjs`); if `gh` is missing or not signed in, the reviewer
   types a name, which is recorded and shown as unverified. The
   "Next unreviewed" button in the top bar, or the `n` and `p` keys, move
   between unreviewed blocks; a "Changed files" list under the progress bar
   jumps to each file.
6. **Share sign-offs.** `review-light sync` stores sign-offs in a git ref and
   pushes it (`src/lib/signoffs.mjs`). With `serve --sync` this happens
   automatically a moment after each click.
7. **Post to the pull request.** With `--github`, `sync` and `serve --sync`
   also post one comment from the reviewer's own GitHub account listing the
   blocks they signed off with their login, and update it later
   (`src/lib/prcomments.mjs`). The pull request is found from the head branch,
   or named with `--pr <number>`.
8. **Warn.** A commit status named `review-light` is set on the pull request
   (`src/lib/github.mjs`), by the GitHub Action (`action.yml`) when a pull
   request opens or changes, and by `sync --github` or `serve --sync --github`
   from a reviewer's computer. Both count only the sign-offs in those comments,
   trusting the comment's author as GitHub reports it.

## 6. Exact rules and data formats

**Fingerprint.** `sha256(line with surrounding whitespace and \r removed)`,
first 16 hex characters (`src/lib/lines.mjs`). Indentation changes do not
change it.

**Substantial line.** At least three letters or digits. A substantial added
line counts as bot-written if its fingerprint matches a recorded edit to the
same file. A short line (blank, `}`) counts only if it matches and sits
directly next to a bot-written line in the same commit. This deliberately
leans toward "needs review".

**`.git/review-light/edits.jsonl`**, one JSON object per line, kept 30 days:
`{"v":1,"ts":<ms>,"tool":"claude-code","session":"<8 hex, one-way hash>","file":"<repo-relative path>","fp":["<16 hex>", ...]}`.
No source text, no session id, no transcript path.

**Note** (git notes ref `refs/notes/review-light`), JSON:
`{"schema":"review-light/1","added":<n>,"ai_lines":<n>,"files":{"<path>":{"added":<n>,"ai":"1-3,7","by":{"claude-code":"1-3,7"}}}}`.
Line numbers are those of the file at that commit. A note with `ai_lines: 0`
still proves the recorder was running.

**Blocks.** Consecutive bot-written added lines inside one diff hunk, at most
40 lines each. Block id is `sha256(file + "\0" + the block's lines joined by "\n")`,
first 16 hex characters, with `-2`, `-3` added for duplicates. If any line
changes, the id changes and earlier sign-offs no longer apply.

**Sign-offs** (`.git/review-light/reviews.json` locally, and
`signoffs.json` inside the commit at `refs/review-light/signoffs` when
shared):
`{"v":1,"blocks":{"<blockId>":{"ticked":{"reviewer":"<name>","login":"<GitHub login>","verified":<bool>,"at":<ms>,"seconds":<n>,"fast":<bool>}|null,"tickChanged":<ms>,"comments":[{"reviewer":"<name>","login":"<GitHub login>","verified":<bool>,"at":<ms>,"text":"<text>"}],"lines":<n>,"file":"<path>"}}}`.
When two computers merge, the newer tick or undo wins and comments from both
are kept.

**Reviewer identity** (`src/lib/identity.mjs`). `gh api user --jq .login`,
run once per process with a 10-second limit; anything that is not a plain
login (letters, digits, hyphens, at most 39 characters) counts as no login.
With a login, `reviewer` and `login` are both the login and `verified` is
`true`; the name the page sends is ignored. Without one, `reviewer` is the
typed name, there is no `login`, and `verified` is `false`. Records made
before this change have no `verified` field and are shown as unverified.
`verified` means "the name came from the GitHub login on the reviewer's
computer", not that GitHub vouches for the sign-off (that is T1 phase 2).
The environment variable `REVIEW_LIGHT_LOGIN` replaces the `gh` lookup (empty
means no login). It exists for tests only and must never be set outside them.

**Statuses.** A block is `unreviewed`, `read` (ticked) or `discussed` (has a
comment). A tick is `fast` when its seconds on screen are below
`min(lines × 1, 90)`. The summary level is `warn` (unreviewed bot lines),
`caution` (all signed, some fast), `ok` or `none` (no bot lines).

**Time on screen** (`src/web/app.js`). Counted every 0.5 s for blocks at least
half visible (or filling 40% of the window), only while the tab is visible and
there was activity in the last 30 s. Kept in the browser's session storage.
The reviewer name is kept in local storage.

**GitHub status.** Context `review-light`, description at most 140 characters.
`pending` for `warn`, `success` otherwise, `failure` only with `--strict`.

**Sign-off comments** (`src/lib/prcomments.mjs`, T1 phase 2). One comment per
reviewer per pull request:

```
**review-light**: @login signed off 3 of 6 AI-written blocks in this pull request.

<!-- review-light:signoffs:v1
{"v":1,"head":"<head commit>","blocks":{"<blockId>":{"seconds":40,"at":<ms>,"fast":false}}}
-->
```

It holds only block ids, numbers and the head commit, and only the poster's
own ticks made with their GitHub login (typed names and block comments are
not included). The parser returns null for anything malformed or over 64 KB
and never throws. Counting keeps comments whose `user.type` is `User` with a
valid marker, uses `user.login` as the reviewer, ignores blocks no longer in
the change, works out "quick" again from the seconds, and keeps the newest
sign-off per block. The result has the shape of `reviews.json` and goes to the
unchanged `summarize`, with the note "Only sign-offs posted from reviewers'
own GitHub accounts are counted."

- In the Action, `check --github` uses this when `PR_NUMBER` is set (passed by
  `action.yml`), reading comments through the REST API with the workflow's
  token, 100 per page, following `Link` headers on the API's own address
  only. If the comments cannot be read, nothing counts and the summary says
  why. The workflow needs `pull-requests: read`.
- On a reviewer's computer, `sync --github` and `serve --sync --github` post or
  update the reviewer's comment through `gh`, then set the status from the
  comments the same way. If that fails, the status is left alone.
- Outside both, `check` uses local and shared sign-offs as before.
- `REVIEW_LIGHT_COMMENTS_FILE` (a JSON file of comments) replaces the API in
  `check`, for tests only. `REVIEW_LIGHT_STATUS=off` also stops comments being
  posted.
- For the demo reset, `deleteSignoffComments(root, prNumber)` deletes every
  comment holding the marker. It is ready for `scripts/reset-demo.mjs` (P1)
  to call once that script exists; the owner's login can delete anyone's
  comment.

**Page server.** Listens on 127.0.0.1 only; refuses requests whose Host is not
localhost; POST requires `Content-Type: application/json` and at most 64 KB;
strict Content Security Policy (`'self'` only). Routes: `/`, `/app.js`, `/favicon.svg`,
`/style.css`, `GET /api/view` (includes `identity: {login}` or
`identity: null`), `POST /api/review` with
`{blockId, action: "tick"|"untick"|"comment", reviewer, seconds?, text?}`;
`reviewer` is ignored when a login is known.

## 7. File map

| Path | Purpose |
|---|---|
| `src/cli.mjs` | All commands: install, uninstall, status, report, range, serve, check, sync |
| `src/record-edit.mjs` | Claude Code hook entry point |
| `src/attribute-commit.mjs` | Git post-commit and post-rewrite entry point |
| `src/push-notes.mjs` | Git pre-push entry point |
| `src/server.mjs` | The review page's local server |
| `src/web/index.html`, `app.js`, `style.css`, `favicon.svg` | The review page. Plain browser code, no libraries. Every text colour is at least 4.5:1 against its background in light and dark mode |
| `src/lib/git.mjs` | Running git |
| `src/lib/lines.mjs` | Fingerprints, line ranges, "new lines only" |
| `src/lib/record.mjs` | Turning a hook message into a recorded edit |
| `src/lib/store.mjs` | The edits log |
| `src/lib/attribute.mjs` | Labelling a commit; reading and writing notes |
| `src/lib/range.mjs` | The pull-request view across commits |
| `src/lib/view.mjs` | Diff hunks and blocks for the page |
| `src/lib/reviews.mjs` | Ticks, comments, the quick flag |
| `src/lib/identity.mjs` | The reviewer's GitHub login, from `gh` |
| `src/lib/prcomments.mjs` | Sign-off comments on the pull request: format, parse, post, count |
| `src/lib/signoffs.mjs` | Merging and sharing sign-offs and notes through git refs |
| `src/lib/summary.mjs` | Headline numbers and warning text |
| `src/lib/github.mjs` | Commit status and the Action's run summary |
| `action.yml` | The GitHub Action |
| `scripts/make-demo.mjs` | Builds a demo project from scratch (see section 4) |
| `test/recorder.test.mjs`, `page.test.mjs`, `sharing.test.mjs`, `identity.test.mjs`, `prcomments.test.mjs` | 45 tests |
| `DEMO.md`, `README.md`, `docs/TASKS.md`, `docs/QA.md` | Pitch, user docs, team tasks, answers to technical questions |

## 8. Commands

```
node src/cli.mjs install [project]       switch recording on in one project
node src/cli.mjs uninstall [project]     switch it off
node src/cli.mjs status                  what has been recorded here
node src/cli.mjs report [commit]         which lines of one commit a bot wrote (--json, --recompute)
node src/cli.mjs range <base> <head>     the pull-request view (--json)
node src/cli.mjs serve <base> <head>     the review page (--port, --sync, --github, --remote)
node src/cli.mjs check <base> <head>     the warning (--strict exits 1 on warn, --json, --github)
node src/cli.mjs sync [base head]        share notes and sign-offs (--github posts your sign-off comment and sets the status; --pr <number>)
```

`--repo <folder>` runs any command against another project.

## 9. GitHub setup

- `h1rn/review-light`: this repository, private. Its Actions access is set so
  the owner's other private repositories can use the Action.
- `h1rn/review-light-demo`: a sample shop project. Pull request #1
  (`add-discount-codes` into `main`) has 100 added lines, 89 bot-written,
  6 from an unrecorded commit. Its workflow
  (`.github/workflows/review-light.yml`) runs this Action on every pull request.
- The demo's bot edits were simulated by `scripts/make-demo.mjs`. The recorder
  was separately checked with one real Claude Code session: 10 of 10 lines
  labelled correctly.
- **The planted bug.** In the demo's `shop/discounts.py`,
  `if used > discount.max_uses:` should be `>=`, so a single-use code works
  twice. Never reveal this to people taking part in the bug test, and keep
  `DEMO.md`, this file and `docs/TASKS.md` closed while they are at the
  laptop.
- Pushing changes to files in `.github/workflows/` needs the `workflow`
  permission on your GitHub login (`gh auth refresh -h github.com -s workflow`).

**Handle the demo with care.** `sync` and `serve --sync` upload sign-offs to
GitHub and change pull request #1's status, which the pitch relies on. When
trying things, use `serve` without `--sync`. Until task P1 adds a reset
command, reset by hand: delete `.git/review-light/reviews.json` and the
`refs/review-light/signoffs` ref locally and on `origin`, then run
`sync main add-discount-codes --github`.

## 10. Rules for changing this code

- **No dependencies.** Plain Node ES modules and the standard library. The
  page loads nothing from the internet and keeps the Content Security Policy.
- **Never read conversation transcripts.** Bot hooks receive a transcript
  path; never open it. Store fingerprints, never source text, prompts or chat
  content. Tests assert this.
- **No background services, no outside network calls** beyond git push and
  fetch and the GitHub API through `gh` or the Action's token.
- **Never handle credentials.** Use `gh` on a person's computer and the
  Action's `GITHUB_TOKEN` in GitHub. Never write, log or commit a token.
- **Do not add git-ai.** It was tried and rejected: its background service
  copied all local AI chat transcripts into an upload queue by default.
- **Hooks never block.** Every hook entry point swallows its errors, prints
  nothing and exits 0.
- **Lean toward "needs review".** When attribution is uncertain, flag code
  rather than hide it. The bot-written count is a minimum.
- **`install` touches one project only.** Nothing global.
- **Windows first.** The owner's computer is Windows with Git Bash. Use
  `path.join`, normalise to forward slashes for repo paths, handle `\r\n`.
- **Every behaviour change needs a test.** Tests build throwaway git projects
  in the temp folder, clean up after themselves, never contact GitHub
  (`REVIEW_LIGHT_STATUS=off`, and `REVIEW_LIGHT_LOGIN` set before any review
  page server starts), and must pass on Windows. Run `node --test`
  before every pull request.
- **Say limits plainly** in code comments, docs and the pitch.

## 11. Working together

- **One branch per task**, named after the task: `p1-demo-reset`,
  `t1-verified-identity`, `b1-gemini-cli`. Small pull requests into `main`.
- **Review with review-light itself.** To review a teammate's pull request:
  `git fetch`, then `node src/cli.mjs sync` (fetches their notes), then
  `node src/cli.mjs serve origin/main origin/<their-branch> --sync --github`.
  Sign off the bot-written blocks, then approve on GitHub. Follow the rotation
  in section 3.
- **Merge with "Create a merge commit".** Squash and rebase merges create new
  commits without notes, which loses the record on `main`.
- **Files more than one task touches:** `src/cli.mjs` (P1, T1, B1),
  `src/web/app.js` (P3 and T1), `src/server.mjs` (P3 and T1), `README.md`
  (P2 and B3). Pull from `main` often, keep changes in these files small and
  in their own sections, and merge whoever is ready first.
- **Update this file** when behaviour, commands or file layout change.
- **Stop adding features eight hours before the end.** Only real bug fixes
  after that.

## 12. Current state and known limits

Working and tested: the recorder, labelling, the pull-request view, the review
page, sharing through git refs, the GitHub status and the Action.

Known limits:
- One bot only (Claude Code). Task B1 adds Gemini CLI.
- Edits a bot makes by running shell commands are not recorded.
- On the review page, the name on a sign-off comes from the GitHub login on
  the reviewer's own computer, or is typed and marked unverified when `gh` is
  missing. Anyone who can push can still edit shared sign-offs by hand, so the
  page is a record, not a security control.
- The pull request's status counts only sign-off comments from reviewers' own
  GitHub accounts (T1 phase 2). It is recalculated only when the Action runs or
  a reviewer runs `sync --github` / `serve --sync --github`.
- Block comments ("discussed") and typed names count on the page but not in
  the pull request's status.
- T1 phase 2 has not yet been checked end to end on the real demo (needs
  access to `h1rn/review-light-demo` and a real Action run).
- The review page runs on each reviewer's computer; it is not hosted.
- Merge commits are skipped; squash merges on GitHub lose the notes.
- Code pasted in by hand, or written by a bot without the recorder, is "not
  attributed" or "unrecorded".
- The `.claude/settings.local.json` location for the hook follows Claude
  Code's documented settings scopes but has not yet been checked in a real
  session. If recording seems not to work, check this first.
