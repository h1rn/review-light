import fs from "node:fs";
import path from "node:path";

/**
 * The recorder's log lives inside the project's own .git folder, so it is
 * never committed, never uploaded, and disappears if the project is deleted.
 */
const STORE_DIR = "review-light";
const STORE_FILE = "edits.jsonl";

/** How long a recorded edit can still be matched to a commit. */
export const RETENTION_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export const storeFile = (gitDirPath) => path.join(gitDirPath, STORE_DIR, STORE_FILE);

/** Append one recorded edit: { ts, tool, session, file, fp: [fingerprints] }. */
export function appendEdit(gitDirPath, entry) {
  const file = storeFile(gitDirPath);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, JSON.stringify({ v: 1, ...entry }) + "\n", "utf8");
}

/** All recorded edits still inside the retention window. */
export function loadEdits(gitDirPath, now = Date.now()) {
  let text;
  try {
    text = fs.readFileSync(storeFile(gitDirPath), "utf8");
  } catch {
    return [];
  }
  const cutoff = now - RETENTION_DAYS * DAY_MS;
  const entries = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const entry = JSON.parse(line);
      if (entry && Array.isArray(entry.fp) && typeof entry.file === "string" && entry.ts >= cutoff) {
        entries.push(entry);
      }
    } catch {
      // A half-written line is skipped, not fatal.
    }
  }
  return entries;
}

/** Drop edits older than the retention window. */
export function pruneEdits(gitDirPath, now = Date.now()) {
  const file = storeFile(gitDirPath);
  if (!fs.existsSync(file)) return;
  const kept = loadEdits(gitDirPath, now);
  fs.writeFileSync(file, kept.map((e) => JSON.stringify(e)).join("\n") + (kept.length ? "\n" : ""), "utf8");
}

/** Map<file, Map<fingerprint, tool>> built from recorded edits. */
export function fingerprintsByFile(entries) {
  const byFile = new Map();
  for (const entry of entries) {
    if (!byFile.has(entry.file)) byFile.set(entry.file, new Map());
    const fps = byFile.get(entry.file);
    for (const fp of entry.fp) fps.set(fp, entry.tool ?? "bot");
  }
  return byFile;
}
