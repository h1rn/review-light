// Sharing sign-offs as they are made: used by `serve --sync` and by the desktop
// launcher when "Share my review to GitHub" is ticked. Sign-offs go to the
// project's own remote through git, and the pull request's status follows
// through `gh`. Nothing else is contacted.
import { setCommitStatus, statusFor } from "./github.mjs";
import { loadAllReviews, sync as syncWithRemote } from "./signoffs.mjs";
import { summarize } from "./summary.mjs";
import { buildView } from "./view.mjs";

/** Work out the summary for a change and set the matching status on GitHub. */
export async function publishStatus(root, base, head, { strict = false } = {}) {
  const view = buildView(root, base, head);
  const summary = summarize(view, loadAllReviews(root));
  const status = statusFor(summary, { strict });
  const result = await setCommitStatus(root, view.head, status);
  if (result.skipped) return null;
  return result.ok ? `${status.state} (${status.description})` : `not updated (${result.error})`;
}

/**
 * Returns a function to call after each review action. It shares a moment
 * later; several quick clicks are sent as one update.
 */
export function makeSharer({ root, base, head, remote = "origin", strict = false, delay = 1500, log = console.log }) {
  let timer = null;
  return () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      try {
        const report = syncWithRemote(root, remote);
        if (report.error) return log(`Could not share sign-offs: ${report.error}`);
        const status = await publishStatus(root, base, head, { strict });
        log(`Shared sign-offs.${status ? ` GitHub status: ${status}` : ""}`);
      } catch (error) { log(`Could not share sign-offs: ${error.message}`); }
    }, delay);
  };
}
