import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { gitDir, repoRoot } from "./git.mjs";
import { fingerprint, newLinesOnly, splitLines } from "./lines.mjs";
import { appendEdit } from "./store.mjs";

const TOOL = "claude-code";

/**
 * Work out which lines a file-editing tool call wrote.
 * Only the tool's own input is used. The conversation transcript is never opened.
 * Returns { filePath, lines } or null when the call is not a file edit.
 */
export function linesWritten(toolName, input = {}, response = {}) {
  switch (toolName) {
    case "Write": {
      if (typeof input.file_path !== "string" || typeof input.content !== "string") return null;
      // If the tool reports what the file held before, do not credit the bot
      // with lines that were already there.
      const before = typeof response?.originalFile === "string" ? response.originalFile : "";
      return { filePath: input.file_path, lines: newLinesOnly(before, input.content) };
    }
    case "Edit": {
      if (typeof input.file_path !== "string" || typeof input.new_string !== "string") return null;
      return { filePath: input.file_path, lines: newLinesOnly(input.old_string ?? "", input.new_string) };
    }
    case "MultiEdit": {
      if (typeof input.file_path !== "string" || !Array.isArray(input.edits)) return null;
      const lines = [];
      for (const edit of input.edits) {
        if (typeof edit?.new_string === "string") {
          lines.push(...newLinesOnly(edit.old_string ?? "", edit.new_string));
        }
      }
      return { filePath: input.file_path, lines };
    }
    case "NotebookEdit": {
      if (typeof input.notebook_path !== "string" || typeof input.new_source !== "string") return null;
      return { filePath: input.notebook_path, lines: splitLines(input.new_source) };
    }
    default:
      return null;
  }
}

/** Nearest existing folder at or above `p`, so git can be asked about it. */
function existingDir(p) {
  let dir = path.dirname(p);
  while (!fs.existsSync(dir)) {
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
  return dir;
}

/**
 * Record one tool call from a Claude Code PostToolUse hook.
 * Returns the stored entry, or null if there was nothing to record.
 */
export function recordFromHookInput(hook, now = Date.now()) {
  if (!hook || typeof hook !== "object") return null;
  const written = linesWritten(hook.tool_name, hook.tool_input, hook.tool_response);
  if (!written || written.lines.length === 0) return null;

  const absolute = path.resolve(hook.cwd ?? process.cwd(), written.filePath);
  const dir = existingDir(absolute);
  if (!dir) return null;
  const root = repoRoot(dir);
  if (!root) return null; // Not inside a git project: nothing to track.
  const gitDirPath = gitDir(root);
  if (!gitDirPath) return null;

  const relative = path.relative(fs.realpathSync(root), realpathOrSelf(absolute)).split(path.sep).join("/");
  if (relative.startsWith("..") || path.isAbsolute(relative)) return null;

  const entry = {
    ts: now,
    tool: TOOL,
    // A short one-way tag so edits from one session can be grouped.
    // The session id itself and the transcript path are not stored.
    session: createHash("sha256").update(String(hook.session_id ?? "")).digest("hex").slice(0, 8),
    file: relative,
    fp: written.lines.map(fingerprint),
  };
  appendEdit(gitDirPath, entry);
  return entry;
}

function realpathOrSelf(p) {
  try {
    return fs.realpathSync(p);
  } catch {
    // The file may not exist yet; resolve its folder instead.
    try {
      return path.join(fs.realpathSync(path.dirname(p)), path.basename(p));
    } catch {
      return p;
    }
  }
}
