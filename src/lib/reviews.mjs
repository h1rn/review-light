import fs from "node:fs";
import path from "node:path";

/**
 * A sign-off that arrives faster than this is flagged, not rejected.
 * One second per line is a floor for "could have looked at it", not a
 * standard for careful review, and it tops out for very long blocks.
 */
export const SECONDS_PER_LINE = 1;
export const MAX_EXPECTED_SECONDS = 90;
export const expectedSeconds = (lines) => Math.min(lines * SECONDS_PER_LINE, MAX_EXPECTED_SECONDS);

const MAX_NAME = 80;
const MAX_COMMENT = 2000;

const reviewsFile = (gitDirPath) => path.join(gitDirPath, "review-light", "reviews.json");

/** Review state for this project: { blocks: { [blockId]: record } }. */
export function loadReviews(gitDirPath) {
  try {
    const data = JSON.parse(fs.readFileSync(reviewsFile(gitDirPath), "utf8"));
    if (data && typeof data.blocks === "object") return data;
  } catch {
    // No reviews yet.
  }
  return { v: 1, blocks: {} };
}

export function saveReviews(gitDirPath, data) {
  const file = reviewsFile(gitDirPath);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(data, null, 2) + "\n", "utf8");
  fs.renameSync(temp, file);
}

function cleanName(value) {
  const name = typeof value === "string" ? value.trim() : "";
  if (!name) throw new ReviewError("A reviewer name is required.");
  return name.slice(0, MAX_NAME);
}

export class ReviewError extends Error {}

/**
 * Apply one reviewer action to a block and return its updated record.
 *   { type: "tick", reviewer, seconds }   "I have read this block"
 *   { type: "untick", reviewer }          take the sign-off back
 *   { type: "comment", reviewer, text }   leave a comment on the block
 *
 * `identity` is { login } when the page knows the reviewer's GitHub login
 * (see identity.mjs). The login then replaces any typed name, and ticks and
 * comments record `login` and `verified: true`. A typed name is recorded with
 * `verified: false`. "Verified" means the name came from the GitHub login on
 * the reviewer's computer, not that GitHub vouches for the sign-off.
 */
export function applyAction(data, block, action, now = Date.now(), identity = null) {
  const login = identity?.login ? cleanName(identity.login) : null;
  const reviewer = login ?? cleanName(action?.reviewer);
  const who = login ? { reviewer, login, verified: true } : { reviewer, verified: false };
  const record = (data.blocks[block.id] ??= { ticked: null, comments: [] });
  record.lines = block.lines;
  record.file = block.file;

  switch (action.type) {
    case "tick": {
      const seconds = Number.isFinite(action.seconds) ? Math.max(0, Math.min(action.seconds, 86400)) : 0;
      record.ticked = {
        ...who,
        at: now,
        seconds: Math.round(seconds * 10) / 10,
        fast: seconds < expectedSeconds(block.lines),
      };
      record.tickChanged = now; // Lets two computers agree on which tick or undo is newer.
      break;
    }
    case "untick":
      record.ticked = null;
      record.tickChanged = now;
      break;
    case "comment": {
      const text = typeof action.text === "string" ? action.text.trim().slice(0, MAX_COMMENT) : "";
      if (!text) throw new ReviewError("The comment is empty.");
      record.comments.push({ ...who, at: now, text });
      break;
    }
    default:
      throw new ReviewError("Unknown action.");
  }
  return record;
}

/**
 * "discussed"  a person commented on the block
 * "read"       a named person ticked it as read
 * "unreviewed" nobody has put their name to it
 */
export function blockStatus(record) {
  if (record?.comments?.length) return "discussed";
  if (record?.ticked) return "read";
  return "unreviewed";
}
