import { execFileSync } from "node:child_process";

/** Run git in `cwd` and return stdout. Throws if git fails. */
export function git(cwd, args, { input } = {}) {
  return execFileSync("git", ["-c", "core.quotePath=false", ...args], {
    cwd,
    input,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });
}

/** Like git(), but returns null instead of throwing. Output is trimmed. */
export function tryGit(cwd, args, opts) {
  try {
    return git(cwd, args, opts).trim();
  } catch {
    return null;
  }
}

/** Top-level folder of the repository containing `dir`, or null. */
export function repoRoot(dir) {
  return tryGit(dir, ["rev-parse", "--show-toplevel"]);
}

/** Absolute path of the repository's .git folder, or null. */
export function gitDir(root) {
  return tryGit(root, ["rev-parse", "--absolute-git-dir"]);
}

/** True when the commit has more than one parent. */
export function isMerge(root, sha) {
  const out = tryGit(root, ["rev-list", "--parents", "-n", "1", sha]);
  return out !== null && out.split(/\s+/).length > 2;
}
