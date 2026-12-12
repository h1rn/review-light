# Technical questions and answers

For the judges' questions after the pitch. Each answer is at most three
sentences and was checked against the code on 12 December 2026 (`main` at
`84ff8e0`, plus pull requests #1 and #2 for questions 11, 16, 22 and 30). File
names say where to look if someone asks for proof.

★ marks the eight questions judges are most likely to ask. Learn those first.

Lines in [square brackets] are notes for the team, not part of the answer.

## How it knows what the bot wrote

**1. ★ How does it know which lines are AI-written?**
Claude Code reports every file edit it makes to a small hook, which saves a
fingerprint (a short hash) of each new line (`src/lib/record.mjs`). When the
code is committed, the added lines are matched against those fingerprints and
the result is saved as a git note on the commit (`src/lib/attribute.mjs`).
Nothing is guessed: if the bot did not report a line, it is not labelled.

**2. ★ How accurate is it?**
We checked it once with a real Claude Code session, and all 10 lines were
labelled correctly. That is one small check, not a measurement; the automated
tests and the demo use simulated bot edits. The AI-written count is a minimum,
because uncertain cases lean toward "needs review".

**3. Why not detect AI code with a classifier?**
A classifier guesses from how code looks, and it can be wrong either way with
no way to tell which lines it got wrong. Here the bot's own tool reports each
edit, so the answer is deterministic and can be checked. The cost is that each
bot needs its own small connector.

**4. ★ What about pasted code, or edits a bot makes by running shell commands?**
Neither is recorded today. Pasted code shows as "not attributed", and the page
and README say plainly that this does not mean "written by a person". Shell
commands are a known gap; recording them is listed as an optional extra (S1 in
`docs/TASKS.md`), not built.

**5. What is the difference between "not attributed" and "unrecorded"?**
"Not attributed" means the recorder was running and did not see a bot write
the line. "Unrecorded" means the commit that added the line has no note at
all, so nothing is known about it; the page gives those lines a dashed edge
(`src/lib/range.mjs`).

**6. What if a person edits a line the bot wrote?**
If the text changes, the line no longer matches its fingerprint and is no
longer labelled as bot-written. Indentation-only changes keep the label,
because fingerprints ignore spaces at the start and end of a line
(`src/lib/lines.mjs`). Both cases have tests.

**7. What about blank lines and closing brackets?**
Lines like `}` or blank lines appear everywhere, so they only count as
bot-written when they match and sit right next to a bot-written line. A
person's blank line next to bot code can therefore be counted with it, which
again errs toward "needs review".

**8. What if a developer never installed the recorder?**
Their commits have no notes, so their lines show as "unrecorded, origin
unknown", and the warning says how many there are. review-light never claims
those lines were written by a person.

## Reviewing

**9. ★ Can a reviewer just click through everything?**
Yes, and the tool lets them. It records who signed off and how long the block
was on screen, and flags a sign-off as "Quick" when it took less than one
second per line, capped at 90 seconds (`src/lib/reviews.mjs`). It makes
skipped review visible; it does not prove anyone read the code.

**10. How is "time on screen" measured?**
A block counts while at least half of it is visible (or it fills 40% of the
window), the browser tab is in front, and there was mouse or keyboard activity
in the last 30 seconds (`src/web/app.js`). That shows a window was open and in
use, not that anyone understood the code.

**11. ★ Can someone fake a reviewer's name?**
Not on GitHub: the warning there counts only sign-offs posted as comments from
reviewers' own GitHub accounts, and GitHub guarantees who posted a comment
(`src/lib/prcomments.mjs`). On the review page, the name comes from the
reviewer's GitHub login and typed names are marked "(unverified)". Someone
with push access could still edit the page's shared record by hand, but that
no longer changes the warning on GitHub.
[True once pull requests #1 and #2 are merged. Until then: names are typed and
anyone can type any name.]

**12. Can the author approve their own bot's code?**
Yes, today. Ignoring sign-offs by the pull request's author is an optional
extra (E3 in `docs/TASKS.md`), not built.

**13. What happens to a sign-off if the code changes afterwards?**
Each sign-off is tied to the exact text of its block. If any line in the block
changes, the block gets a new identity and turns red again
(`src/lib/view.mjs`).

**14. What if two reviewers sign off at the same time?**
Sign-offs from different computers are merged: the newer tick or undo wins,
and comments from both are kept (`src/lib/signoffs.mjs`). There is a test for
exactly this case.

**15. Why blocks of at most 40 lines?**
A small block can actually be read, so signing it off means something
specific. A block is a run of consecutive bot-written lines in one part of the
change, split every 40 lines.

## GitHub and git

**16. ★ Does it block merging?**
No. The status on the pull request is yellow while AI-written lines are
unreviewed and green once every block has been marked as read by someone's
GitHub account. A team that wants a lock can run it with `--strict`, which
turns the warning into a failure.

**17. What does the GitHub Action do?**
On every pull request it fetches the notes and sign-offs, works out the
summary, sets the `review-light` status and writes a short table on the
workflow run's page (`action.yml`, `src/lib/github.mjs`). It only needs
permission to read the code and write statuses.

**18. What happens with amends, rebases and force pushes?**
After an amend or rebase, git runs a hook that labels the new commits again
from the fingerprints saved on that computer; amending is covered by a test. A
rebase done on another computer, or more than 30 days later, loses the labels,
because the fingerprints stay on the computer where the bot worked. A force
push simply publishes whatever commits and notes you have.

**19. What about squash merges and merge commits?**
Merge commits are skipped. A squash merge on GitHub creates a brand-new commit
without a note, so the record does not reach `main`; that is why the team
merges with "Create a merge commit". Keeping the record through squash merges
is an optional extra (S3), not built.

**20. How does it cope with a very large pull request?**
It runs `git blame` on each changed file and splits bot-written code into
blocks of at most 40 lines; the tests cover a 100-line file. We have not
measured very large pull requests, so we cannot promise how fast it is there.

**21. Which bots and which code hosts does it support?**
One bot today: Claude Code. A second, Gemini CLI, is being added during the
event (task B1). The record itself is plain git and works with any host, but
the warning on the pull request and the Action are GitHub-only.
[Update when B1 is merged, with the Builder's answer.]

## Privacy and security

**22. ★ Where does the data go? Is anything uploaded?**
Fingerprints stay in the project's own `.git` folder on the developer's
computer and are never committed (`src/lib/store.mjs`). The notes (file names
and line numbers, no code) and the sign-offs travel inside the project through
ordinary git push and fetch, and each reviewer's sign-offs also appear as one
comment on the pull request (block ids and numbers, no code). There is no
review-light server.

**23. ★ Does it read my chats with the bot?**
No. Claude Code tells the hook where the conversation is saved, and the hook
never opens it. It stores no source code, prompts or chat text, and tests
check this (`test/recorder.test.mjs`).

**24. Can the fingerprints be turned back into code?**
A fingerprint is a short hash of one line, not encryption, so someone who
guesses a line's exact text could confirm the guess. Fingerprints never leave
the developer's computer and are deleted after 30 days.

**25. Is the review page safe to run?**
It runs on the reviewer's own computer and only answers requests addressed to
that computer. It refuses anything that is not sent as JSON, so another website
cannot quietly submit sign-offs, and it loads nothing from the internet
(`src/server.mjs`).

**26. Why not use git-ai?**
We tried it and rejected it: its background service copied all local AI chat
transcripts into an upload queue by default. review-light has no background
service and never opens transcripts.
[This is what the owner found when trying git-ai before the event. git-ai is
changing quickly, so say "when we tried it", not "it does".]

## Compared with other tools

**27. How is it different from GitHub's "Viewed" checkbox?**
GitHub's checkbox works per file, is only visible to the person who ticked it,
and says nothing about which lines a bot wrote. review-light works per block of
bot-written lines, puts a name and a time on each sign-off, and shows the
result to everyone on the pull request.

**28. How is it different from git-ai, Cursor Blame, GitClear, LineageLens,
or "rubber-stamp" metrics in tools like Waydev?**
Recording which lines an AI wrote is not new: git-ai does it the same way we
do (agents report their edits, stored as git notes), Cursor Blame shows it
inside Cursor, and GitClear and LineageLens report on it for teams. What
review-light adds is the review step: a named GitHub account signs off each
block of AI-written code during the review, and the pull request stays yellow
until every block has one. Waydev's "rubber-stamped" metric counts approvals
without comments after the fact, without knowing which lines an AI wrote, and
LineageLens tracks a review status too but captures prompts and runs as a
self-hosted service, while review-light never reads chats and has no server.
[Checked on 12 December 2026 from public pages, not by using the products:
git-ai's README, Cursor's docs, GitClear's site, LineageLens' homepage and its
author's posts, Waydev's docs. git-ai's founders joined OpenAI's Codex team in
2026. LineageLens is the closest to our idea: never claim nobody else tracks
review of AI code.]

## The project

**29. What was built before the event, and what during it?**
[Fill in with the Pitch lead once the rules check (P5) is done. Answer exactly:
`git log` has the date of every change.]

**30. What would you build next? Could this be a business?**
Next: more coding bots, recording edits made through shell commands, and
keeping the record through squash merges. It stays a free, open tool; a paid
hosted view for teams could come later.
