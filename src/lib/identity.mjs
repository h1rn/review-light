import { execFileSync } from "node:child_process";

/**
 * Who is reviewing, according to GitHub.
 *
 * The answer comes from the GitHub command-line tool (`gh`), which the
 * reviewer has already signed in to. review-light only asks it for the login
 * name; it never sees, prints or stores a token.
 *
 * What this proves: the name came from the GitHub login on the computer that
 * ran the review page, not from a text box. What it does not prove: anyone
 * who can push to the project can still edit shared sign-offs by hand.
 * GitHub itself vouching for a sign-off is phase 2 of this task.
 */

/** A plain GitHub login: letters, digits and hyphens, at most 39 characters. */
const LOGIN = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;

export const isLogin = (value) => typeof value === "string" && LOGIN.test(value);

/**
 * FOR TESTS ONLY. When this variable is set, its value is used as the login
 * and `gh` is never run, so tests never contact GitHub. An empty value means
 * "not signed in". Never set it outside tests: it would put any name on
 * sign-offs as if it came from GitHub.
 */
const TEST_LOGIN = "REVIEW_LIGHT_LOGIN";

const GH_TIMEOUT_MS = 10_000;

let cached; // undefined until asked, then the login or null

/**
 * The GitHub login of the person at this computer, or null if `gh` is
 * missing, not signed in, slow to answer, or says something unexpected.
 * Asked once per process.
 */
export function githubLogin(root) {
  const override = process.env[TEST_LOGIN];
  if (override !== undefined) return isLogin(override.trim()) ? override.trim() : null;
  if (cached !== undefined) return cached;
  try {
    const out = execFileSync("gh", ["api", "user", "--jq", ".login"], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: GH_TIMEOUT_MS,
      windowsHide: true,
    }).trim();
    cached = isLogin(out) ? out : null;
  } catch {
    cached = null;
  }
  return cached;
}
