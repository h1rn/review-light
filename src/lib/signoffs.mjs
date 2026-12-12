import { NOTES_REF } from "./attribute.mjs";
import { git, gitDir, tryGit } from "./git.mjs";
import { loadReviews, saveReviews } from "./reviews.mjs";

/**
 * Sign-offs travel with the project in their own git ref, next to the
 * recorder's notes. Nothing goes through a server: whoever can push to the
 * project can share sign-offs, and whoever can fetch it can read them.
 */
export const SIGNOFFS_REF = "refs/review-light/signoffs";
const INCOMING_SIGNOFFS = "refs/review-light/signoffs-incoming";
const NOTES_FULL = `refs/notes/${NOTES_REF}`;
const INCOMING_NOTES = `refs/notes/${NOTES_REF}-incoming`;
const FILE = "signoffs.json";

const empty = () => ({ v: 1, blocks: {} });
const refExists = (root, ref) => tryGit(root, ["rev-parse", "--verify", "--quiet", ref]) !== null;

/** Combine two sets of sign-offs made on different computers. */
export function mergeReviews(a, b) {
  const out = empty();
  for (const id of new Set([...Object.keys(a?.blocks ?? {}), ...Object.keys(b?.blocks ?? {})])) {
    const ra = a?.blocks?.[id];
    const rb = b?.blocks?.[id];
    if (!ra || !rb) {
      out.blocks[id] = structuredClone(ra ?? rb);
      continue;
    }
    // The newer tick or undo wins; comments from both sides are kept.
    const newer = (rb.tickChanged ?? 0) > (ra.tickChanged ?? 0) ? rb : ra;
    const seen = new Set();
    const comments = [...(ra.comments ?? []), ...(rb.comments ?? [])]
      .filter((c) => {
        const key = `${c.reviewer}\0${c.at}\0${c.text}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .sort((x, y) => x.at - y.at);
    out.blocks[id] = {
      ...structuredClone(newer),
      comments,
      lines: ra.lines ?? rb.lines,
      file: ra.file ?? rb.file,
    };
  }
  return out;
}

/** Sign-offs stored in a git ref, or null if the ref does not exist. */
export function readSharedReviews(root, ref = SIGNOFFS_REF) {
  const text = tryGit(root, ["show", `${ref}:${FILE}`]);
  if (!text) return null;
  try {
    const data = JSON.parse(text);
    return data && typeof data.blocks === "object" ? data : null;
  } catch {
    return null;
  }
}

function writeSharedReviews(root, data, parent) {
  const blob = git(root, ["hash-object", "-w", "--stdin"], { input: JSON.stringify(data, null, 2) + "\n" }).trim();
  const tree = git(root, ["mktree"], { input: `100644 blob ${blob}\t${FILE}\n` }).trim();
  const args = ["commit-tree", tree, "-m", "review-light sign-offs"];
  if (parent) args.push("-p", parent);
  const commit = git(root, args).trim();
  git(root, ["update-ref", SIGNOFFS_REF, commit]);
  return commit;
}

/** Everything known about sign-offs here: this computer's file plus the shared ref. */
export function loadAllReviews(root) {
  return mergeReviews(readSharedReviews(root) ?? empty(), loadReviews(gitDir(root)));
}

/**
 * Exchange notes and sign-offs with a remote (normally "origin").
 * Fetches what others pushed, merges it with what is here, and pushes the result.
 */
export function sync(root, remote = "origin") {
  const report = { remote, fetchedNotes: false, fetchedSignoffs: false, pushed: [], error: null };
  if (tryGit(root, ["remote", "get-url", remote]) === null) {
    report.error = `This project has no remote called "${remote}".`;
    return report;
  }
  const gitDirPath = gitDir(root);

  for (let attempt = 0; attempt < 2; attempt++) {
    // Notes written by the recorder on other computers.
    report.fetchedNotes = mergeRemoteNotes(root, remote) || report.fetchedNotes;

    // Sign-offs made by other reviewers.
    tryGit(root, ["update-ref", "-d", INCOMING_SIGNOFFS]);
    const fetched = tryGit(root, ["fetch", "--no-tags", "--quiet", remote, `+${SIGNOFFS_REF}:${INCOMING_SIGNOFFS}`]) !== null;
    const theirs = fetched ? readSharedReviews(root, INCOMING_SIGNOFFS) : null;
    report.fetchedSignoffs = fetched;

    const merged = mergeReviews(mergeReviews(readSharedReviews(root) ?? empty(), theirs ?? empty()), loadReviews(gitDirPath));
    saveReviews(gitDirPath, merged);

    const hasSignoffs = Object.keys(merged.blocks).length > 0;
    if (hasSignoffs) {
      const unchanged = theirs && JSON.stringify(theirs) === JSON.stringify(merged);
      if (unchanged) git(root, ["update-ref", SIGNOFFS_REF, INCOMING_SIGNOFFS]);
      else writeSharedReviews(root, merged, fetched ? git(root, ["rev-parse", INCOMING_SIGNOFFS]).trim() : null);
    }

    const refs = [];
    if (refExists(root, NOTES_FULL)) refs.push(NOTES_FULL);
    if (hasSignoffs) refs.push(SIGNOFFS_REF);
    if (refs.length === 0) return report;

    const pushed = tryPush(root, remote, refs);
    if (pushed.ok) {
      report.pushed = refs;
      report.error = null;
      return report;
    }
    report.error = pushed.error; // Someone else pushed in between: fetch, merge and try once more.
  }
  return report;
}

function tryPush(root, remote, refs) {
  try {
    // --no-verify skips git hooks, so our own pre-push hook cannot start a second push.
    git(root, ["push", "--no-verify", "--quiet", remote, ...refs]);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: String(error.stderr ?? error.message).trim().split("\n").at(-1) };
  }
}

/**
 * Fetch the remote's notes and merge them into ours. Notes on different
 * commits are combined; if both sides annotated the same commit, ours is kept.
 * Returns false when the remote has no notes yet (or cannot be reached).
 */
function mergeRemoteNotes(root, remote) {
  tryGit(root, ["update-ref", "-d", INCOMING_NOTES]);
  if (tryGit(root, ["fetch", "--no-tags", "--quiet", remote, `+${NOTES_FULL}:${INCOMING_NOTES}`]) === null) return false;
  if (!refExists(root, NOTES_FULL)) git(root, ["update-ref", NOTES_FULL, INCOMING_NOTES]);
  else tryGit(root, ["notes", `--ref=${NOTES_REF}`, "merge", "-s", "ours", "--quiet", INCOMING_NOTES]);
  return true;
}

/**
 * Push the recorder's notes. Used by the pre-push hook so developers never forget.
 * Several people push notes to the same ref, so merge theirs in first.
 */
export function pushNotes(root, remote) {
  if (!refExists(root, NOTES_FULL)) return false;
  for (let attempt = 0; attempt < 2; attempt++) {
    mergeRemoteNotes(root, remote);
    if (tryPush(root, remote, [NOTES_FULL]).ok) return true;
  }
  return false;
}
