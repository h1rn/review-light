#!/usr/bin/env node
// Runs from git's post-commit and post-rewrite hooks.
// Labels which lines of the new commit(s) a bot wrote and saves that as a git note.
// It must never make a commit fail, so every error is swallowed.

import { attributeCommit, writeNote } from "./lib/attribute.mjs";
import { gitDir, repoRoot, tryGit } from "./lib/git.mjs";
import { pruneEdits } from "./lib/store.mjs";

try {
  const root = repoRoot(process.cwd());
  if (root) {
    const mode = process.argv[2] ?? "post-commit";
    let commits = [];
    if (mode === "post-rewrite") {
      // git passes "old-sha new-sha" pairs on standard input after an amend or rebase.
      let raw = "";
      process.stdin.setEncoding("utf8");
      for await (const chunk of process.stdin) raw += chunk;
      commits = raw.split("\n").map((l) => l.trim().split(/\s+/)[1]).filter(Boolean);
    } else {
      const head = tryGit(root, ["rev-parse", "HEAD"]);
      if (head) commits = [head];
    }
    for (const sha of commits) {
      const note = attributeCommit(root, sha);
      if (note) writeNote(root, sha, note);
    }
    pruneEdits(gitDir(root));
  }
} catch {
  // Best-effort only.
}
process.exit(0);
