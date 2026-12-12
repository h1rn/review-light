import { readNote } from "./attribute.mjs";
import { git, tryGit } from "./git.mjs";
import { parseRanges, toRanges } from "./lines.mjs";

/**
 * The pull-request view: for every line that `head` adds on top of `base`,
 * say whether a bot wrote it.
 *
 * Each added line is one of:
 *   ai            a bot wrote it (per the recorder's note on the commit that added it)
 *   notAttributed the recorder was running and did not see a bot write it
 *   unrecorded    the commit that added it has no note, so nothing is known
 *
 * "notAttributed" does not mean "written by a person": pasted or untracked
 * bot code lands there too.
 */
export function attributeRange(root, base, head) {
  const mergeBase = tryGit(root, ["merge-base", base, head]) ?? base;
  const headSha = git(root, ["rev-parse", head]).trim();
  const changed = git(root, ["diff", "--name-only", "--no-renames", "--diff-filter=AM", mergeBase, headSha])
    .split("\n")
    .filter(Boolean);

  const notes = new Map();
  const noteFor = (sha) => {
    if (!notes.has(sha)) notes.set(sha, readNote(root, sha));
    return notes.get(sha);
  };
  const aiLinesCache = new Map();
  const aiLinesIn = (sha, file) => {
    const key = `${sha}\0${file}`;
    if (!aiLinesCache.has(key)) aiLinesCache.set(key, parseRanges(noteFor(sha)?.files?.[file]?.ai));
    return aiLinesCache.get(key);
  };

  const files = {};
  const totals = { added: 0, ai: 0, notAttributed: 0, unrecorded: 0 };
  for (const file of changed) {
    const blamed = blame(root, mergeBase, headSha, file);
    const ai = [];
    const notAttributed = [];
    const unrecorded = [];
    for (const line of blamed) {
      if (line.boundary) continue; // Already existed before this pull request.
      if (!noteFor(line.sha)) unrecorded.push(line.final);
      else if (aiLinesIn(line.sha, line.file ?? file).has(line.orig)) ai.push(line.final);
      else notAttributed.push(line.final);
    }
    const added = ai.length + notAttributed.length + unrecorded.length;
    if (added === 0) continue;
    files[file] = {
      added,
      ai: toRanges(ai),
      notAttributed: toRanges(notAttributed),
      unrecorded: toRanges(unrecorded),
    };
    totals.added += added;
    totals.ai += ai.length;
    totals.notAttributed += notAttributed.length;
    totals.unrecorded += unrecorded.length;
  }
  return { base: mergeBase, head: headSha, totals, files };
}

/**
 * git blame for the lines of `file` at `head`. Lines that already existed at
 * `base` are marked as boundary lines.
 */
function blame(root, base, head, file) {
  const out = tryGit(root, ["blame", "--line-porcelain", `${base}..${head}`, "--", file]);
  if (out === null) return [];
  const lines = [];
  let current = null;
  for (const raw of out.split("\n")) {
    if (raw.startsWith("\t")) {
      if (current) lines.push(current);
      current = null;
      continue;
    }
    const header = /^([0-9a-f]{40,64}) (\d+) (\d+)/.exec(raw);
    if (header && !current) {
      current = { sha: header[1], orig: Number(header[2]), final: Number(header[3]), boundary: false, file: null };
    } else if (current && raw === "boundary") {
      current.boundary = true;
    } else if (current && raw.startsWith("filename ")) {
      current.file = raw.slice("filename ".length);
    }
  }
  return lines;
}
