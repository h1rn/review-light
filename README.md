# review-light

Working name. A warning light for AI-written code that nobody has reviewed.

Two pieces are built: the **recorder**, which notes which lines a coding bot
wrote, and the **review page**, which shows a change with those lines
coloured and tracks which of them a named person has looked at.

## Try the demo

```
node scripts/make-demo.mjs
node src/cli.mjs serve main add-discount-codes --repo demo/repo
```

Then open the address it prints. The demo's bot edits are simulated, and the
bot-written code contains one planted bug (a single-use discount code can be
used twice) for reviewers to find.

## The review page

- **Red** blocks are bot-written lines nobody has put their name to.
- **Amber** blocks were marked as read by a named reviewer. If that happened
  faster than one second per line, the block is flagged as quick.
- **Green** blocks have a reviewer's comment.
- Uncoloured added lines are not attributed to a bot. Lines with a dashed
  edge came from commits made without the recorder.
- A sign-off is tied to the exact text of its block. If anyone changes a line
  in it, the block turns red again.
- Time on screen counts only while the block is visible, the window is in
  front, and there was activity in the last 30 seconds.
- The name on a sign-off is the reviewer's GitHub login, taken from the
  GitHub command-line tool (`gh`) on their computer. Without `gh`, or when it
  is not signed in, the reviewer types a name and it is shown as
  "(unverified)".
- The page runs on this computer only. Sign-offs are saved in the project's
  `.git/review-light/reviews.json`.

`check` prints the same warning as the page. It is a warning by default and
only fails when run with `--strict`.

## Using it with GitHub

Nothing passes through a server. The recorder's notes and the reviewers'
sign-offs travel inside the project itself, in two extra git refs
(`refs/notes/review-light` and `refs/review-light/signoffs`).

- **Developers:** after `install`, every `git push` also pushes the notes.
- **Reviewers:** `review-light serve <base> <head> --sync --github` shares each
  sign-off as it is made and updates the status on the pull request.
  `review-light sync <base> <head> --github` does the same in one go. With
  `--github`, your own GitHub account also posts one comment on the pull
  request listing the blocks you signed off (block ids and numbers only, no
  code), and updates it as you go. `--pr <number>` names the pull request if
  it cannot be found from the branch.
- **What counts on GitHub:** the GitHub Action counts only sign-offs posted in
  those comments, and trusts the account GitHub says posted each one, never a
  name written inside it. Comments on blocks and typed names do not count
  there.
- **The status on the pull request** is yellow ("pending") while AI-written
  lines are unreviewed and green once every block has a name on it. It never
  blocks merging unless `--strict` is used.
- **Automation:** add this workflow to a project so the status is set whenever
  a pull request opens or changes.

```yaml
# .github/workflows/review-light.yml
name: review-light
on: pull_request
permissions:
  contents: read
  statuses: write
  pull-requests: read
jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
        with:
          fetch-depth: 0
      - uses: OWNER/review-light@main
```

Setting the status from a reviewer's computer uses the GitHub command-line
tool (`gh`), so review-light never sees or stores anyone's credentials.

## What the recorder does

1. When Claude Code edits a file, a small hook saves a fingerprint of each
   line the bot wrote.
2. When the code is committed, each added line is compared with those
   fingerprints and the result is saved as a git note on the commit.
3. For a pull request, the notes of all its commits are combined into one
   view: every added line is **bot-written**, **not attributed**, or
   **unrecorded**.

## What it reads and stores

- It reads only the edit the bot just made (file path and new text).
- It never opens conversation transcripts and never stores the bot's chats.
- It stores fingerprints of lines, not the code, in the project's own `.git`
  folder (`.git/review-light/edits.jsonl`). That file is never committed.
- It sends nothing anywhere and has no background service. It runs for a
  moment when the bot edits a file and when you commit, then exits.
- Fingerprints older than 30 days are dropped.

## Commands

```
node src/cli.mjs install [project]     start recording in one project
node src/cli.mjs uninstall [project]   stop recording in that project
node src/cli.mjs status                what has been recorded here
node src/cli.mjs report [commit]       which lines of a commit a bot wrote
node src/cli.mjs range <base> <head>   the pull-request view (--json for machines)
node src/cli.mjs serve <base> <head>   open the review page on this computer
node src/cli.mjs check <base> <head>   print the warning (--strict to fail on it)
node src/cli.mjs sync [base head]      share notes and sign-offs through the remote
```

`--repo <folder>` points any command at another project. `--port <number>`
changes the page's port. `--remote <name>` picks the remote for `sync`.

`install` changes two things, both inside the one project you point it at:
the project's `.claude/settings.local.json` (so Claude Code reports its
edits; this file is never committed, because it holds a path on your
computer) and the project's git hooks (`post-commit`, `post-rewrite`,
`pre-push`). Nothing global.

## Tests

```
node --test
```

No dependencies. Needs Node 20+ and git.

## Known limits

- **One bot.** Only Claude Code's Edit, Write, MultiEdit and NotebookEdit tools.
- **Edits made through scripts are missed.** If the bot changes a file by
  running a shell command, nothing is recorded.
- **"Not attributed" does not mean "written by a person".** Pasted code and
  code from other tools land there too. Treat the bot-written count as a minimum.
- **Blank lines and lone brackets** that touch bot-written code are counted
  with it, whoever typed them.
- **A person retyping an identical line** in the same file within 30 days is
  counted as bot-written. The errors are chosen to lean toward "needs review".
- **Merge commits are skipped.**
- **The review page is not hosted.** Each reviewer runs it on their own
  computer. A hosted page is a possible later step.
- **GitHub vouches for the name only in the pull request's status.** The
  status counts sign-offs posted as comments from reviewers' own GitHub
  accounts. On the review page, names come from the GitHub login on the
  reviewer's computer, or are typed when `gh` is missing, and someone who edits
  the saved or shared sign-offs by hand can still put any name there.
- **The status follows comments only when it is recalculated:** when the
  Action runs (a pull request opens or gets new commits) or when a reviewer
  runs `sync --github` or `serve --sync --github`. A comment posted some other
  way changes nothing until then.
- **Anyone who can push to the project can push sign-offs.** They are a
  record, not a security control.
- **A tick is not proof of reading.** Time on screen shows a window was open
  and in use, not that the code was understood.
- **Lightly tested with a real bot.** The automated tests use simulated bot
  edits. One real Claude Code session (two edits, one commit) has been
  checked by hand and was labelled correctly.
- The exact shape of Claude Code's hook input for NotebookEdit and MultiEdit
  is not documented, so those two are handled on a best-effort basis.
