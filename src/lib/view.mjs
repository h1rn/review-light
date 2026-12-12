import { createHash } from "node:crypto";
import { git } from "./git.mjs";
import { parseRanges } from "./lines.mjs";
import { attributeRange } from "./range.mjs";

/** Long stretches of bot code are split so each tick covers a readable amount. */
export const MAX_BLOCK_LINES = 40;

/**
 * Everything the review page needs for one pull request: each changed file as
 * diff hunks, every added line tagged with who wrote it, and the bot-written
 * lines grouped into blocks that a reviewer signs off one at a time.
 *
 * Line kinds: "ai" (bot-written), "na" (not attributed), "unrecorded".
 */
export function buildView(root, base, head) {
  const range = attributeRange(root, base, head);
  const usedIds = new Map();
  const files = [];

  for (const [file, info] of Object.entries(range.files)) {
    const kinds = new Map();
    for (const n of parseRanges(info.ai)) kinds.set(n, "ai");
    for (const n of parseRanges(info.notAttributed)) kinds.set(n, "na");
    for (const n of parseRanges(info.unrecorded)) kinds.set(n, "unrecorded");

    const diff = git(root, [
      "diff", "--no-color", "--no-renames", "--no-ext-diff", "-U3", range.base, range.head, "--", file,
    ]);
    const hunks = parseHunks(diff, kinds);
    const blocks = [];

    for (const hunk of hunks) {
      let run = [];
      const flush = () => {
        if (run.length === 0) return;
        const id = uniqueId(usedIds, blockId(file, run.map((l) => l.text)));
        for (const line of run) line.block = id;
        blocks.push({ id, file, start: run[0].n, end: run.at(-1).n, lines: run.length });
        run = [];
      };
      for (const line of hunk.lines) {
        const isAi = line.type === "add" && line.kind === "ai";
        const continues = isAi && run.length > 0 && run.at(-1).n === line.n - 1 && run.length < MAX_BLOCK_LINES;
        if (!continues) flush();
        if (isAi) run.push(line);
      }
      flush();
    }

    files.push({
      path: file,
      counts: {
        added: info.added,
        ai: parseRanges(info.ai).size,
        notAttributed: parseRanges(info.notAttributed).size,
        unrecorded: parseRanges(info.unrecorded).size,
      },
      hunks,
      blocks,
    });
  }
  return { base: range.base, head: range.head, totals: range.totals, files };
}

/**
 * A block is identified by its file and its exact text. If anyone changes a
 * line in it, the id changes and any earlier sign-off no longer applies.
 */
function blockId(file, texts) {
  return createHash("sha256").update(file + "\0" + texts.join("\n")).digest("hex").slice(0, 16);
}

function uniqueId(used, id) {
  const count = used.get(id) ?? 0;
  used.set(id, count + 1);
  return count === 0 ? id : `${id}-${count + 1}`;
}

/** Parse a unified diff of one file into hunks of context, added and removed lines. */
function parseHunks(diff, kinds) {
  const hunks = [];
  let current = null;
  let oldNo = 0;
  let newNo = 0;
  for (const raw of diff.split("\n")) {
    const header = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(raw);
    if (header) {
      oldNo = Number(header[1]);
      newNo = Number(header[2]);
      current = { header: header[3].trim(), lines: [] };
      hunks.push(current);
    } else if (!current || raw.startsWith("\\")) {
      continue;
    } else if (raw.startsWith("+")) {
      current.lines.push({ type: "add", n: newNo, text: raw.slice(1), kind: kinds.get(newNo) ?? "na" });
      newNo++;
    } else if (raw.startsWith("-")) {
      current.lines.push({ type: "del", old: oldNo, text: raw.slice(1) });
      oldNo++;
    } else if (raw.startsWith(" ")) {
      current.lines.push({ type: "ctx", old: oldNo, n: newNo, text: raw.slice(1) });
      oldNo++;
      newNo++;
    }
  }
  return hunks;
}
