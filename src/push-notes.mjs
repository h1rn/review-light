#!/usr/bin/env node
// Runs from git's pre-push hook. When a developer pushes their code, the
// recorder's notes are pushed along with it, so nobody has to remember.
// It must never make a push fail, so every error is swallowed.

import { repoRoot } from "./lib/git.mjs";
import { pushNotes } from "./lib/signoffs.mjs";

try {
  const root = repoRoot(process.cwd());
  const remote = process.argv[2];
  if (root && remote) pushNotes(root, remote);
} catch {
  // Best-effort only.
}
process.exit(0);
