import { blockStatus } from "./reviews.mjs";

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * The headline numbers and the warning for one pull request.
 * level: "warn" (unreviewed bot code), "caution" (signed off very fast),
 *        "ok" (every bot-written block has a name on it), "none" (no bot code found).
 */
export function summarize(view, reviews) {
  let ai = 0;
  let reviewed = 0;
  let fast = 0;
  let blocks = 0;
  let blocksReviewed = 0;
  for (const file of view.files) {
    for (const block of file.blocks) {
      const record = reviews.blocks[block.id];
      const status = blockStatus(record);
      ai += block.lines;
      blocks++;
      if (status !== "unreviewed") {
        reviewed += block.lines;
        blocksReviewed++;
      }
      if (status === "read" && record.ticked.fast) fast += block.lines;
    }
  }
  const unreviewed = ai - reviewed;
  const { added, notAttributed, unrecorded } = view.totals;

  let level;
  let message;
  if (unreviewed > 0) {
    level = "warn";
    message = `${plural(unreviewed, "AI-written line")} ${unreviewed === 1 ? "has" : "have"} not been reviewed.`;
  } else if (fast > 0) {
    level = "caution";
    message = `${plural(fast, "AI-written line")} ${fast === 1 ? "was" : "were"} marked as read very quickly.`;
  } else if (ai > 0) {
    level = "ok";
    message = "Every AI-written block has a reviewer's name on it.";
  } else {
    level = "none";
    message = "No AI-written lines were recorded in this change.";
  }
  const notes = [];
  if (unrecorded > 0) {
    notes.push(`${plural(unrecorded, "line")} came from commits made without the recorder, so their origin is unknown.`);
  }
  if (ai > 0) notes.push("The AI-written count is a minimum: pasted or untracked bot code is not included.");

  return { added, ai, reviewed, unreviewed, fast, notAttributed, unrecorded, blocks, blocksReviewed, level, message, notes };
}
