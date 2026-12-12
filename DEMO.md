# 90-second demo script

For a local preview on Windows, double-click `Open review-light.vbs` in the
project folder. It opens the existing demo in your browser without a terminal.
Opening it again reuses the running server. Double-click `Stop review-light.vbs`
when finished; closing the browser alone leaves it running until Stop or shutdown.
It does not start automatically at login. This preview saves locally and does not
update GitHub. If an error dialog appears, run `Open review-light.cmd` for details.
The demo clone must already exist in `demo/repo` or beside this project as
`review-light-demo`. The normal command with `--sync --github` below is still
needed for a take that shows the GitHub status updating.
After cloning the demo for the first time, run
`node src/cli.mjs sync --repo ../review-light-demo` from this project's folder
to fetch the recorder's attribution notes (use `demo/repo` if nested there).

About 205 spoken words. Rehearse with a timer until it fits in 90 seconds
without rushing. Two browser tabs are open before you start: the pull request
on GitHub, and the review page.

## The script

| Time | Say | Do |
|---|---|---|
| 0:00 | "A coding bot wrote this change for me. A hundred lines. It's saved under my name, so the project's history says I wrote it. And when someone approves it, the history will say it was reviewed. Often neither is true." | GitHub tab, pull request visible. Don't click yet. |
| 0:15 | "This is review-light. It's a warning light. Right here on GitHub it says: 89 AI-written lines have not been reviewed." | Point at the yellow review-light status. |
| 0:25 | "This is the review page. Red means a bot wrote it and nobody has put their name to it. Watch what happens if I approve forty lines without reading them." | Switch to the review page. Type your name. Scroll to `shop/discounts.py`, click the 40-line block and press **Mark as read** in the bar at the bottom straight away. |
| 0:40 | "It lets me. But it records my name, three seconds, forty lines." | Point at the amber block and the "Quick" flag. |
| 0:45 | "This red block has a real bug. A discount code that should work once works twice. A reviewer who is pointed at it can catch it. I leave a comment, and the block turns green." | Click the next block (lines 41 to 53). Point at `if used > discount.max_uses`. Press **Comment** in the bar, type "Should be >=, a single-use code works twice", press **Save**. |
| 1:05 | "Back on GitHub, the warning has already updated. No server did that. The record travels inside the project itself, and the tool never reads anyone's conversations with the bot." | Switch to the GitHub tab and refresh. The message now shows a smaller number. |
| 1:20 | "It can't prove someone read the code. It makes skipped review visible, with a name on it. One bot today, and it's open source." | Stop clicking. Look at the judges. |

If you have the result of the five-person test, end with it instead of the
last sentence: "We planted this bug and asked five people to review the
change. With review-light, X found it. Without it, Y did."

## Before you go on

1. Reset the demo so it shows 89 unreviewed lines and a yellow status.
2. Start the review page with live sharing:
   `node src/cli.mjs serve main add-discount-codes --repo demo/repo --sync --github`
3. Open the pull request on GitHub in one tab and the review page in another.
4. Clear the name box on the review page.
5. Zoom the browser so the back row can read the code.
6. Have the backup video ready to play, and a phone hotspot in case the wifi fails.

## If something breaks

- **GitHub or the wifi is down:** stay on the review page. It runs on your own
  computer and needs no internet. Say "the status on GitHub updates the same way".
- **The review page won't load:** play the backup video and talk over it.
- **A click does nothing:** say what it would show and move on. Never debug on stage.

## Questions judges are likely to ask

- **How is this different from tools that show who wrote the code?** Those
  stop at who wrote it. This tracks who reviewed it, block by block, during
  the review. It also never reads conversations with the bot.
- **Can't a reviewer just click through everything?** Yes, and the tool lets
  them. It records the name, the time and the "Quick" flag, so skipped review
  is visible instead of invisible. It is a warning light, not proof.
- **How does it know which lines are AI-written?** The bot reports each edit
  it makes. The tool keeps fingerprints of those lines and matches them when
  the code is saved. The count is a minimum: pasted code is not included.
- **Does it work with other coding bots?** Today only Claude Code. Each new
  bot needs its own small connector.
- **Where does the data go?** Nowhere outside the project. Notes and
  sign-offs travel in the project's own history. There is no server.
- **Is the demo real?** The bot edits in the demo project are simulated by a
  script, so the demo is repeatable. The recorder was checked separately
  with a real Claude Code session and labelled all 10 lines correctly.
- **What was built before the event?** Answer exactly and honestly, and know
  what the rules allow.
