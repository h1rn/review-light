# Team tasks

Read `AGENTS.md` first. It explains the project, the data formats and the
rules every change must follow. This file says who does what, in what order,
and exactly what "done" means for each task.

Three roles: **Pitch lead** (the repository owner), **Technical lead** (a
working developer) and **Builder**. Each person has build work, a non-coding
duty and a part of the pitch. Estimates are rough, for a 36 to 48 hour event,
and assume AI coding tools do much of the typing.

## Overview

| ID | Task | Owner | Needs first | Estimate |
|---|---|---|---|---|
| P1 | Demo reset command | Pitch lead | nothing | 2–3 h |
| P2 | Repository automation | Pitch lead | nothing | 1–2 h |
| P3 | Review page polish | Pitch lead | nothing (coordinate with T1) | 4–6 h |
| P4 | Pitch for three speakers | Pitch lead | T1 phase 1, B2 result | 3–4 h |
| P5 | Rules check | Pitch lead | nothing, do before the event | 1 h |
| P6 | Rehearsals | Pitch lead, everyone attends | P1, P4 | 3–4 h |
| P7 | Going public | Pitch lead | B3 | 0.5 h |
| T1 | Verified reviewer identity | Technical lead | nothing (P1 for one step) | 12–16 h |
| T2 | Technical Q&A sheet | Technical lead | nothing | 2–3 h |
| T3 | Backup video | Technical lead | P1, P3, P4 frozen | 1–2 h |
| B1 | Second coding bot (Gemini CLI) | Builder | nothing | 8–12 h |
| B2 | The bug test | Builder | P1 | 5–7 h |
| B3 | The public README | Builder | B1, T1 mostly done | 2–3 h |

## Timeline

| Stretch | Pitch lead | Technical lead | Builder |
|---|---|---|---|
| Before the event | P5 rules check | Read the code | Read the code |
| First quarter | P1, then P2 | T1 phase 1 | B1 steps 1–3 |
| Middle half | P3, first P6 run at the halfway point | T1 phases 2–3, T2 | B1 steps 4–8, B2 sessions |
| Last 8 hours, code frozen | P4 final, P6 runs, P7 | T3, fix real bugs only | B2 write-up, B3 |

**Hand-offs that block someone:** P1 must be merged before the bug test
sessions (B2) and rehearsals (P6). The B2 result and T1 phase 1 feed the final
pitch (P4). B3 waits until B1 and T1 have landed. Say so in the team chat the
moment a blocking task is merged.

## Definition of done, for every build task

1. Work happens on its own branch (`p1-demo-reset`, `t1-verified-identity`,
   `b1-gemini-cli` and so on).
2. `node --test` passes on your computer, and new behaviour has new tests.
3. A pull request into `main` describes what changed in plain language and
   how you checked it, including any manual check in a browser or real bot
   session.
4. Your review partner signed off the bot-written blocks with review-light
   (see `AGENTS.md` section 11) and approved it on GitHub.
5. Merged with "Create a merge commit".
6. `AGENTS.md` is updated if commands, behaviour or files changed.

---

# Pitch lead

## P1. Demo reset command

**Goal.** One command puts the demo back to its starting state: no
sign-offs anywhere, and pull request #1 on GitHub showing the yellow warning
for 89 unreviewed lines. Rehearsals and the bug test need this many times.

**Touches.** New `scripts/reset-demo.mjs`, new `test/reset.test.mjs`, a small
addition at the top of `src/web/app.js`, and a mention in `DEMO.md` and
`AGENTS.md` section 9.

**Behaviour.**

```
node scripts/reset-demo.mjs --repo <demo clone> [--base main] [--head add-discount-codes] [--local-only]
```

1. **Refuse anything that is not the demo.** Continue only if
   `git cat-file -e <base>:.review-light-demo` succeeds in that project.
   Otherwise print "This is not the review-light demo project, so nothing was
   changed." and exit 1.
2. **Clear local sign-offs.** Delete `.git/review-light/reviews.json` (find
   the folder with `gitDir()` from `src/lib/git.mjs`). Delete the refs
   `refs/review-light/signoffs` and `refs/review-light/signoffs-incoming`
   with `git update-ref -d`, ignoring ones that do not exist.
3. **Unless `--local-only`, clear them on GitHub.** If
   `git ls-remote origin refs/review-light/signoffs` prints anything, run
   `git push --no-verify origin :refs/review-light/signoffs`.
4. **Unless `--local-only`, reset the status.** Build the summary the same
   way `check` does (`buildView`, `loadAllReviews`, `summarize`), turn it into
   a status with `statusFor`, and set it with `setCommitStatus`. If `gh` is
   missing or the call fails, print why, but still exit 0: the local reset
   worked.
5. **Never touch** notes, branches, commits or files in the working tree.
6. **End with one line**, for example
   "Demo reset: 89 AI-written lines unreviewed. GitHub status: pending." or
   "Demo reset (this computer only): 89 AI-written lines unreviewed."

**Fresh page.** At the start of `src/web/app.js`, if the address contains
`?fresh`, remove `review-light.reviewer` from local storage and
`review-light.dwell` from session storage, then remove `?fresh` from the
address with `history.replaceState`. Opening
`http://127.0.0.1:4319/?fresh` then starts with an empty name box and zero
timers. Keep this to a few lines at the top, away from the reviewer-name code
that T1 changes.

**After T1 phase 2 lands**, the Technical lead extends this command to also
delete the review-light comments on the pull request (see T1). You do not
need to do that part.

**Tests** (`test/reset.test.mjs`, following the pattern in
`test/sharing.test.mjs`, with `process.env.REVIEW_LIGHT_STATUS = "off"`):

- refuses a project without `.review-light-demo`, and changes nothing;
- clears `reviews.json` and the local signoffs ref;
- with a local bare repository as `origin` holding a signoffs ref, deletes it
  there;
- with `--local-only`, leaves the remote ref alone.

**Check by hand.** Make a sign-off on your demo clone with
`serve ... --sync --github`, run the reset, and confirm pull request #1 shows
"89 AI-written lines have not been reviewed" again. Open the page with
`?fresh` and confirm the name box is empty.

**Done when** the tests pass, the manual check works, and `DEMO.md`'s
"Before you go on" list uses the command.

## P2. Repository automation

Small configuration files, no program code. Pushing changes to
`.github/workflows/` needs the `workflow` permission, which the Pitch lead's
login already has.

**A. Rename the demo's job.** In `review-light-demo`, edit
`.github/workflows/review-light.yml` and add a name to the job, so its green
tick does not read as "the code passed":

```yaml
jobs:
  check:
    name: Update review-light status
```

**B. Run the tests on every pull request** in `review-light`. Create
`.github/workflows/test.yml`:

```yaml
name: tests
on:
  push:
    branches: [main]
  pull_request:
permissions:
  contents: read
jobs:
  test:
    name: Tests (${{ matrix.os }}, Node ${{ matrix.node }})
    strategy:
      fail-fast: false
      matrix:
        os: [ubuntu-latest, windows-latest]
        node: [20, 22]
    runs-on: ${{ matrix.os }}
    steps:
      - uses: actions/checkout@v5
      - uses: actions/setup-node@v5
        with:
          node-version: ${{ matrix.node }}
      - run: git config --global user.name "CI"
      - run: git config --global user.email "ci@example.com"
      - run: node --test
```

**C. Use review-light on itself.** Create
`.github/workflows/review-light.yml` in `review-light`:

```yaml
name: review-light
on: pull_request
permissions:
  contents: read
  statuses: write
jobs:
  check:
    name: Update review-light status
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
        with:
          fetch-depth: 0
      - uses: ./
```

**D. Fix the README's workflow example.** Replace `OWNER/review-light@main`
with `h1rn/review-light@main` and add the job name. (B3 rewrites the README
later; keep this snippet.)

**T1 will later add** `pull-requests: read` to the `permissions` of both
review-light workflows. Leave room for it; do not add it yourself.

**Done when** a pull request in `review-light` shows four green test jobs
(two systems, two Node versions) and a `review-light` status, and pull
request #1 in the demo shows the renamed job after a re-run.

## P3. Review page polish

**Goal.** The page is quicker to use and readable from the back of a room.
Plain HTML, CSS and JavaScript only: no libraries, no fonts or images from the
internet, and the Content Security Policy stays as it is.

**Touches.** `src/web/app.js`, `src/web/style.css`, `src/web/index.html`, a
new `src/web/favicon.svg`, one route in `src/server.mjs`, one test in
`test/page.test.mjs`.

**Do not touch** the reviewer-name code in `app.js` (the `reviewer` input,
`state.reviewer`, `guarded()`): T1 changes it. Put your code in new
functions, and pull `main` before opening your pull request.

**Must have:**

1. **Next unreviewed block.** A "Next unreviewed" button next to the progress
   bar, and keyboard shortcuts `n` (next) and `p` (previous). They move
   through blocks whose status is unreviewed, in page order, wrapping around.
   Scroll so the block's header sits just below the sticky top bar and file
   header (subtract their heights; plain `scrollIntoView` hides it behind
   them), then focus its "Mark as read" button. Ignore the shortcuts while
   typing in an input or text box. Show a small hint: "Press n for the next
   unreviewed block". When none are left, the button says "All reviewed" and
   is disabled.
2. **File overview.** Under the progress bar, a list of the changed files:
   name, AI-written lines, unreviewed lines, or "all reviewed" in green.
   Clicking a name scrolls to that file. It updates after every action
   (reuse the logic in `fileChips`).
3. **Projector check.** At 150% browser zoom in a 1280 × 720 window, nothing
   overlaps, code is readable, and the sticky top bar never covers a file
   header. Fix what is not.
4. **Contrast.** In both light and dark mode, every text colour has a
   contrast ratio of at least 4.5:1 against its background. Check with any
   contrast checker; pay attention to amber text on the amber background and
   the coloured chips. Change only the colour variables at the top of
   `style.css`.
5. **Favicon.** A simple round lamp as `src/web/favicon.svg`, served by
   adding `"/favicon.svg": ["favicon.svg", "image/svg+xml"]` to `STATIC` in
   `src/server.mjs`, and linked in `index.html` with
   `<link rel="icon" href="/favicon.svg" type="image/svg+xml">`. Add a test
   that `GET /favicon.svg` returns 200 with that content type.
6. **Loading and errors.** Show "Loading the change…" until the first data
   arrives. If loading fails, show the message and a "Try again" button.

**Only if there is time:** collapse files whose blocks are all reviewed, with
a toggle to show them.

**Check by hand,** in light and dark mode, using the demo: the shortcuts, the
overview, both zoom levels and the error state (stop the server and reload).

**Done when** the must-haves work in the browser and `node --test` passes.

## P4. Pitch for three speakers

**Goal.** `DEMO.md` becomes a 90-second script for three voices.

1. Add a **Speaker** column to the script table:
   - Pitch lead: the problem (about 0:00–0:20) and the close (1:20–1:30).
   - Builder: the live demo, on the Builder's laptop and GitHub login
     (0:20–1:00), and the bug-test result.
   - Technical lead: how it works (1:00–1:20), and technical questions.
2. Write one short hand-off line per change of speaker ("Over to [the
   Builder's name] for the demo"). Hand-offs cost time; keep them to the
   minimum the order needs.
3. Stay at or under about 210 spoken words in total.
4. After T1 phase 1, add that the name on a sign-off comes from the
   reviewer's GitHub account, not a text box.
5. The person who signs off on stage must not be the author of pull request
   #1 (that is the Pitch lead's account), because T1 phase 3 does not count
   self-review. This is why the Builder drives the demo.
6. After B2, end with its result in one sentence.
7. Write a 30-second version for walk-up judging at a table.
8. Link `docs/QA.md` (T2) instead of repeating its answers.

**Done when** the script has been read aloud with a timer three times by all
three speakers and fits.

## P5. Rules check (before the event)

Read the event's rules and FAQ, and ask the organisers about anything unclear.
Write the answers in `docs/RULES.md`, each with a link or a short quote:

- Is code written before the event allowed? Must it be declared?
- Are AI coding tools allowed? Must they be declared?
- Team size and registration.
- What must be submitted: a repository link, a description page, a video?
  Must the repository be public? Video length limits?
- Judging criteria and any weights.
- Demo format: stage or table, time limit, own laptop, projector, internet.
- Licence or ownership rules.
- Sponsor or special prize tracks this project could enter.
- All deadlines, with times and time zones.

**If pre-built code is not allowed or must be limited, stop and agree a plan
with the team before the event starts.** Whatever the rules say, the team
answers "what did you build here?" exactly and honestly; git history has the
dates.

## P6. Rehearsals

- One full run at the halfway point, three on the last day, each timed.
- Before every run: `node scripts/reset-demo.mjs --repo <demo clone>`, and
  open the page with `?fresh`.
- Follow `DEMO.md` "Before you go on" exactly.
- Practise one failure each time: switch the wifi off, or close the page, and
  recover using `DEMO.md` "If something breaks".
- Five minutes of questions after each run, using `docs/QA.md`.
- Record one run on a phone and watch it back together.

## P7. Going public (last)

1. Wait until B3 is merged.
2. Search both repositories for things that should not be public:
   `git grep -n -i -E "C:/Users|AppData|token|secret|password"` and look at
   each hit.
3. **Commit history is public too.** Commits in `review-light` carry the
   owner's normal email address, by the owner's earlier choice. Confirm you
   are fine with it becoming public before switching.
4. On GitHub: Settings, General, Danger Zone, Change visibility, Public. Do it
   for `review-light-demo` and `review-light`.
5. Open a new pull request in the demo (or re-run #1's workflow) and confirm
   the Action still runs.

---

# Technical lead

## T1. Verified reviewer identity

**Goal.** The name on a sign-off comes from the reviewer's GitHub account,
the pull-request warning counts only sign-offs that GitHub itself vouches for,
and the person who opened a pull request cannot sign off their own bot's
code. Three phases; each must leave the project working and tested, so the
team can stop after any of them.

**Touches.** New `src/lib/identity.mjs` and `src/lib/prcomments.mjs`;
changes to `src/lib/reviews.mjs`, `src/server.mjs`, `src/web/app.js`
(reviewer-name code only), `src/cli.mjs` (`check`, `sync`, `serve`),
`action.yml`, the two review-light workflow files, `scripts/reset-demo.mjs`
(phase 2), tests.

### Phase 1: the name comes from GitHub

1. `src/lib/identity.mjs` exports `githubLogin(root)`. It runs
   `gh api user --jq .login` with `execFileSync` (no shell, `windowsHide`,
   a 10-second timeout, `cwd: root`), returns the login or `null`, and caches
   the answer per process. For tests only, the environment variable
   `REVIEW_LIGHT_LOGIN` overrides it; document that it must never be used
   outside tests.
2. `src/server.mjs` resolves the login once at start. `GET /api/view` adds
   `identity: { login }` or `identity: null`. When a login is known,
   `POST /api/review` ignores the `reviewer` sent by the page and uses the
   login.
3. `applyAction` in `src/lib/reviews.mjs` takes an optional identity. Tick
   and comment records gain `login` and `verified: true` when it is set, and
   `verified: false` when the name was typed.
4. `src/web/app.js`: when `identity` is present, replace the name box with
   read-only text, "Signed in as @login (GitHub)", and let `guarded()` accept
   it. Keep the typed name only as the fallback when `gh` is missing. Show
   "(unverified)" after typed names on blocks.
5. Tests: `applyAction` with and without identity; the server with
   `REVIEW_LIGHT_LOGIN` set returns the identity and ignores a `reviewer`
   in the request.

### Phase 2: sign-offs that GitHub vouches for

Each reviewer's own GitHub account posts one comment per pull request
listing the blocks they signed off. GitHub guarantees who wrote a comment,
so the Action trusts only the comment's author, never a name inside it.

1. **Comment format** (`src/lib/prcomments.mjs`):

   ```
   **review-light**: @login signed off 3 of 6 AI-written blocks in this pull request.

   <!-- review-light:signoffs:v1
   {"v":1,"head":"<head commit>","blocks":{"<blockId>":{"seconds":40,"at":1797035702429,"fast":false}}}
   -->
   ```

   Only block ids, numbers and the head commit. Never code, comment text or
   other people's names. Export `formatComment` and `parseComment`; the
   parser returns `null` for anything malformed, ignores markers over 64 KB,
   and never throws.
2. **Posting** (on a reviewer's computer, with `sync --github` and
   `serve --sync --github`): find the pull request number with
   `gh pr list --head <branch> --state open --json number,author`, where
   `<branch>` is the head without a leading `origin/`; allow `--pr <number>`
   to override. List comments with
   `gh api --paginate repos/{owner}/{repo}/issues/<n>/comments`. If one by
   this login contains the marker, update it with
   `gh api -X PATCH repos/{owner}/{repo}/issues/comments/<id> --input -`,
   otherwise create one with
   `gh api -X POST repos/{owner}/{repo}/issues/<n>/comments --input -`. Pass
   the body as JSON on standard input to avoid quoting problems. Include only
   this login's own ticks.
3. **Counting** (in the Action): `action.yml` passes
   `PR_NUMBER: ${{ github.event.pull_request.number }}` and
   `PR_AUTHOR: ${{ github.event.pull_request.user.login }}`. When `check
   --github` runs with `PR_NUMBER` and `GITHUB_TOKEN`, it reads the comments
   through the REST API (following `Link` pagination, 100 per page), keeps
   those whose `user.type` is `User` and that contain a valid marker, and
   builds the sign-offs from them, using `user.login` as the reviewer. Turn
   them into the same shape as `reviews.json` and pass them to the existing
   `summarize`, so the summary code does not change. Add a note to the
   summary: "Only sign-offs posted from reviewers' own GitHub accounts are
   counted." Outside the Action, `check` keeps using local and shared
   sign-offs.
4. **Permissions.** Add `pull-requests: read` to `permissions` in the demo's
   and `review-light`'s review-light workflows, and in the README example.
   Confirm with a real run that reading comments works; if GitHub refuses,
   add `issues: read` too and note it.
5. **Reset.** After P1 is merged, extend `scripts/reset-demo.mjs` to delete
   every comment on the pull request that contains the marker
   (`gh api -X DELETE repos/{owner}/{repo}/issues/comments/<id>`). The Pitch
   lead owns the repository, so their login can delete anyone's comment.
6. **Tests, with no network.** Format and parse round-trip; hostile and
   malformed markers are ignored; counting uses only `user.login`; a
   pagination helper tested with an injected fetch function; the summary in
   verified mode. For a command-level test, the environment variable
   `REVIEW_LIGHT_COMMENTS_FILE` (tests only) can point `check` at a JSON
   file of fake comments.
7. **Check end to end on the demo.** The Builder signs off a block from
   their computer with `serve --sync --github`; their comment appears on pull
   request #1; re-running the workflow updates the status; the reset removes
   the comment.

### Phase 3: no self-review

1. Sign-offs by the pull request's author are not counted: `PR_AUTHOR` in
   the Action, `author.login` from `gh pr list` on a computer. An Action input
   `allow-self-review` (default `"false"`) turns this off.
2. On the page, when the signed-in login is the author, show: "You opened
   this pull request, so your sign-offs won't count toward the warning."
3. Test both.

**Security rules for T1.** Never print or store tokens. Trust only
`comment.user.login` from GitHub's API. Parse defensively. Keep using `gh` on
computers and `GITHUB_TOKEN` in the Action.

**Out of scope.** OAuth apps, hosted sign-in, signed commits.

**Done when** each finished phase passes its tests and the end-to-end check,
and `AGENTS.md`, `README.md` and `DEMO.md` describe the new behaviour.

## T2. Technical Q&A sheet

Write `docs/QA.md`: 25 to 30 likely questions, each answered in at most three
sentences, checked against the code (name the file where it helps). Mark the
eight most likely with a star. Rehearse them with the Pitch lead. Include at
least:

- How does it know which lines are AI-written, and how accurate is it? (The
  bot reports its edits; one real session labelled 10 of 10 lines; the count
  is a minimum.)
- What about pasted code, or edits a bot makes through shell commands?
- Can a reviewer just click through everything? Can someone fake a name?
  (T1.) Can the author approve their own bot's code? (T1 phase 3.)
- Where does the data go? Is anything uploaded? Does it read my chats?
- Why not detect AI code with a classifier?
- Why not use git-ai? (Its background service copied all local chat
  transcripts into an upload queue by default.)
- What happens with rebases, amends, force pushes, squash merges and merge
  commits?
- How does it cope with a very large pull request?
- What if two reviewers sign off at the same time?
- What if a developer never installed the recorder?
- Which bots and which code hosts does it support?
- How is it different from git-ai, Cursor Blame, GitClear, Lineage Lens and
  "rubber-stamp" metrics in tools like Waydev?
- What was built before the event, and what during it? (Use P5's answer.)
- What would you build next? Could this be a business? (Keep it honest and
  short: a free open tool, perhaps a paid hosted team view later.)

## T3. Backup video

Record once the code is frozen and P4 is final.

1. Reset the demo (P1) and open the page with `?fresh`.
2. Close personal tabs, hide the bookmarks bar, turn on Do Not Disturb.
3. Record the screen with Windows' Snipping Tool (record mode) or OBS Studio,
   at 1920 × 1080 or 1280 × 720, with the browser at 150% zoom.
4. Follow `DEMO.md` exactly, with all three voices or one narrator. At most
   90 seconds, or the limit in `docs/RULES.md` if a video must be submitted.
5. Save as `review-light-demo-backup.mp4` on the presenting laptop's desktop,
   on a USB stick and in one cloud folder. Check it plays with the wifi off.
6. Take two screenshots for the README (B3): the review page mid-review, and
   pull request #1 with the review-light status.

---

# Builder

## B1. Second coding bot: Gemini CLI

**Why Gemini CLI.** Its hooks look closest to Claude Code's: an `AfterTool`
event whose input carries the tool name and its arguments, with editing tools
named `write_file` and `replace`. It also has a free tier with a personal
Google account. Cursor's `afterFileEdit` hook has a reported bug where the
old text arrives empty, and Codex's edit hooks are reported to be
intermittent, so they are the fallbacks, in that order. Verify all of this
against the current official documentation before relying on it:
<https://geminicli.com/docs/hooks/reference/>.

**Step 1 (first hour, unblocks the team): check the new hook location.**
`install` now writes Claude Code's hook to `.claude/settings.local.json`.
That follows Claude Code's documented settings scopes but has not been
checked in a real session. In a throwaway project (`git init`, one file, one
commit), run `node <your clone>/src/cli.mjs install .`, start a new Claude
Code session there, ask it to create a small file and commit it, then run
`node <your clone>/src/cli.mjs report`. Every line of the new file should be
bot-written, and `git status` must not list `.claude/settings.local.json`.
Tell the team the result. If the hook does not fire, tell the Technical lead
at once; the team cannot use review-light on itself until it is fixed.

**Step 2: read the documentation.** Write down, in the pull request: the
project settings file (`.gemini/settings.json`) and whether a local,
uncommitted variant exists; whether hooks must be switched on by a setting;
the event name and matcher syntax; every field on standard input; the exact
tool names and `tool_input` fields of each editing tool; whether the
response includes the old file content; what Gemini expects on standard
output (nothing, or JSON); exit-code meanings; time limits; how commands run
on Windows.

**Step 3: capture one real payload, safely.** In a throwaway project, a
temporary hook script writes to a temporary file only the tool name, the key
names inside `tool_input` and `tool_response`, and the length of each string
value. Never the values themselves, never the transcript. Make one edit with
Gemini, read the file, then delete the script and the file.

**Step 4: split the recorder into adapters.**

- `src/lib/adapters/claude-code.mjs`: `name = "claude-code"` and
  `linesWritten(hook)`, moved from `src/lib/record.mjs` with no change in
  behaviour.
- `src/lib/adapters/gemini-cli.mjs`: the same interface. For `replace`, use
  `newLinesOnly(old_string, new_string)`. For `write_file`, credit only lines
  that were not already in the file: use the old content if the payload has
  it, otherwise the committed version from `git show HEAD:<path>`, otherwise
  treat every line as new.
- `recordFromHookInput(hook, { bot = "claude-code" } = {})` in
  `src/lib/record.mjs` picks the adapter and stores `tool: adapter.name`.
  Every existing test must pass unchanged.
- `src/record-edit.mjs` reads `--bot <name>` from its arguments (default
  `claude-code`). If Gemini requires JSON on standard output, print exactly
  that, and only for Gemini.

**Step 5: install and uninstall.**
`install [project] [--bot claude-code|gemini-cli|all]`, defaulting to
`claude-code` so nothing changes for existing users. For Gemini, add an
`AfterTool` hook matching its editing tools, running
`node "<absolute path>/src/record-edit.mjs" --bot gemini-cli`, to the
project's Gemini settings file. Keep every other key, make it safe to run
twice, and recognise our hook by `record-edit.mjs` in its command. If the
file did not exist before, add it to `.git/info/exclude` (as `install` does
for Claude's local settings); if the team already commits that file, print a
warning instead. `uninstall` removes our hook and deletes the file only if it
becomes empty and we created it.

**Step 6: tests.** Adapter tests with fixtures shaped like the real payload
but with made-up content; `recordFromHookInput` with `bot: "gemini-cli"`
stores `tool: "gemini-cli"`; a commit containing lines from both bots gets a
note whose `by` lists both; Gemini install and uninstall keep other settings
and are safe to repeat; the hook script with `--bot gemini-cli` exits 0 and
prints only what Gemini expects, even on garbage input.

**Step 7: real check.** In a throwaway project with both bots installed, let
Gemini create and edit a file, commit, and run `report --json`. The note's
`by` must show `gemini-cli` for exactly those lines.

**Step 8: documentation.** Update `AGENTS.md` (commands, limits), the
README's supported bots, and give the Technical lead the answer for
`docs/QA.md`.

**Only if there is time, and agreed with the Pitch lead first:** show which
bot wrote each block on the review page. This means carrying the note's `by`
data through `src/lib/range.mjs` and `src/lib/view.mjs` into `app.js`.

**Rules that matter most here:** never open the transcript; print nothing
except what Gemini requires; the hook always exits 0; Windows paths and
quoting.

**Done when** steps 1 to 8 are complete, or, if Gemini's hooks prove
unusable, when the findings are written up and the team has agreed whether
to try Cursor.

## B2. The bug test

**Question.** Do reviewers find the planted bug more often with review-light
than with GitHub's normal view of the pull request?

**Never reveal the bug** before a participant finishes. Keep `DEMO.md`,
`AGENTS.md` and this file closed during sessions.

**Participants.** At least six people at the event who are not on the team
and can read some code; ten is better. Alternate groups: the first person
uses GitHub's view, the second review-light, and so on.

**Setup** (needs P1):

- Control group: pull request #1's "Files changed" tab on GitHub, nothing
  else open.
- review-light group: on the demo clone run
  `node <clone>/src/cli.mjs serve main add-discount-codes --repo <demo clone>`
  **without `--sync`**, so nothing reaches GitHub, and open
  `http://127.0.0.1:4319/?fresh`.
- Before each review-light participant:
  `node <clone>/scripts/reset-demo.mjs --repo <demo clone> --local-only`.
- A stopwatch, and the results sheet below.

**What to say**, read the same way to everyone:

> "Thanks for helping. This takes about seven minutes, it's anonymous, and
> you can stop at any time. This change adds discount codes to a small online
> shop. Please review it as if you had to approve it for a real shop. You
> have five minutes. Tell us anything you think is wrong; thinking aloud is
> welcome."

For the review-light group, add: "Red highlights show code a coding bot
wrote. Please type the code we give you, like P3, instead of your name."

**Found it** means they point at the comparison
`if used > discount.max_uses` or say that a single-use code can be used
twice. Write down the time when they do.

**Record** in `docs/bug-test/results.csv`, one row per person, no names:
`id, group, found, seconds_to_find, blocks_marked_read, quick_flags, other_issues_raised`.
For the review-light group, copy `.git/review-light/reviews.json` from the
demo clone to `docs/bug-test/raw/P<n>.json` before the next reset. Ask
before writing down a quote.

**Afterwards,** show each participant the bug and thank them.

**Pilot** once with a teammate first, only to check timing; do not count it.

**Report** in `docs/bug-test/results.md`: "With review-light, X of N found
the bug; without it, Y of M", median times, and anything notable such as
quick flags. Then the caveats, stated plainly: a small sample, one change and
one bug, people knew they were being tested, so this is not statistically
significant. Give the Pitch lead the one-sentence result for the pitch.

## B3. The public README

Rewrite `README.md` for a developer who finds the repository on GitHub.
Keep it under about 250 lines and check every command in it by running it.

1. One-line description, then two screenshots from T3, saved as
   `docs/images/review-page.png` and `docs/images/pull-request-status.png`
   (crop away browser bars and anything personal).
2. The problem, in three sentences.
3. Quick start for a developer: install the recorder in a project.
4. Quick start for a reviewer: `sync`, then `serve --sync --github`.
5. Adding the GitHub Action: the final workflow example, including the
   permissions from T1.
6. How it works, in five numbered steps.
7. Privacy: what is stored, where, and what is never read or uploaded.
8. Supported bots (after B1).
9. Known limits, copied faithfully from `AGENTS.md`.
10. Commands.
11. Contributing: run `node --test`; follow `AGENTS.md`.
12. A one-line note on where it was built and when, agreed with the Pitch
    lead (P5).
13. Licence (MIT).

**Done when** the Pitch lead has read it and approved it, before P7.

---

# Stretch tasks

Only after the core tasks are merged, and only if the team agrees.

- **S1. Edits made through shell commands.** Compare the files before and
  after a bot's shell command and record the new lines. Risky: it can credit
  the bot with lines a build tool wrote.
- **S2. Risk ranking.** Sort unreviewed blocks by simple, explainable rules
  (paths or words such as auth, payment, password, token, sql, discount).
- **S3. Keep the record through squash merges.** The Action re-labels the
  squashed commit on `main` from the pull request's notes.
