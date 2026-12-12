import { git, gitDir, isMerge, tryGit } from "./git.mjs";
import { fingerprint, isSubstantial, toRanges } from "./lines.mjs";
import { fingerprintsByFile, loadEdits } from "./store.mjs";

export const NOTES_REF = "review-light";
export const SCHEMA = "review-light/1";

/**
 * Lines a commit added, as Map<file, Array<{ n, text }>> where n is the line
 * number in the file as it stands at that commit.
 */
export function addedLines(root, sha) {
  const diff = git(root, ["show", "--format=", "--no-color", "--no-renames", "--no-ext-diff", "-U0", sha]);
  const out = new Map();
  let file = null;
  let next = 0;
  for (const line of diff.split("\n")) {
    if (line.startsWith("+++ ")) {
      file = line === "+++ /dev/null" ? null : line.slice(4).replace(/^b\//, "").replace(/\t$/, "");
      if (file && !out.has(file)) out.set(file, []);
    } else if (line.startsWith("@@")) {
      const m = /\+(\d+)(?:,(\d+))?/.exec(line);
      next = m ? Number(m[1]) : 0;
    } else if (file && line.startsWith("+")) {
      out.get(file).push({ n: next++, text: line.slice(1) });
    }
  }
  return out;
}

/**
 * Decide which of a commit's added lines a bot wrote.
 *
 * A line counts as bot-written when its fingerprint matches a recorded bot
 * edit to the same file AND it either has real content, or sits directly next
 * to a bot-written line (so the closing brace of a bot-written block counts,
 * but a lone brace somewhere else does not).
 */
export function attributeLines(added, recorded) {
  const files = {};
  let totalAdded = 0;
  let totalAi = 0;
  for (const [file, lines] of added) {
    totalAdded += lines.length;
    const fps = recorded.get(file);
    if (!fps) continue;

    const byNumber = new Map(lines.map((l) => [l.n, l]));
    const ai = new Map(); // line number -> tool
    for (const l of lines) {
      const tool = fps.get(fingerprint(l.text));
      if (tool && isSubstantial(l.text)) ai.set(l.n, tool);
    }
    // Grow outward over matching short lines (blank lines, braces) that touch a bot line.
    const grow = (start, step) => {
      for (let n = start + step; byNumber.has(n) && !ai.has(n); n += step) {
        const tool = fps.get(fingerprint(byNumber.get(n).text));
        if (!tool) break;
        ai.set(n, tool);
      }
    };
    for (const n of [...ai.keys()]) {
      grow(n, 1);
      grow(n, -1);
    }
    if (ai.size === 0) continue;

    const byTool = {};
    for (const [n, tool] of ai) (byTool[tool] ??= []).push(n);
    files[file] = {
      added: lines.length,
      ai: toRanges([...ai.keys()]),
      by: Object.fromEntries(Object.entries(byTool).map(([tool, ns]) => [tool, toRanges(ns)])),
    };
    totalAi += ai.size;
  }
  return { schema: SCHEMA, added: totalAdded, ai_lines: totalAi, files };
}

/** Work out the note for one commit. Returns null for merge commits. */
export function attributeCommit(root, sha, now = Date.now()) {
  if (isMerge(root, sha)) return null;
  const gitDirPath = gitDir(root);
  const recorded = fingerprintsByFile(loadEdits(gitDirPath, now));
  return attributeLines(addedLines(root, sha), recorded);
}

/** Save the note on the commit. A note with ai_lines 0 still proves the recorder ran. */
export function writeNote(root, sha, note) {
  git(root, ["notes", `--ref=${NOTES_REF}`, "add", "-f", "-F", "-", sha], { input: JSON.stringify(note) + "\n" });
}

/** Read a commit's note, or null if the recorder was not running for it. */
export function readNote(root, sha) {
  const text = tryGit(root, ["notes", `--ref=${NOTES_REF}`, "show", sha]);
  if (!text) return null;
  try {
    const note = JSON.parse(text);
    return note?.schema === SCHEMA ? note : null;
  } catch {
    return null;
  }
}
