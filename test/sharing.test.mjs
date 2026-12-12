import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { attributeCommit, readNote, writeNote } from "../src/lib/attribute.mjs";
import { gitDir } from "../src/lib/git.mjs";
import { markdownSummary, statusFor } from "../src/lib/github.mjs";
import { recordFromHookInput } from "../src/lib/record.mjs";
import { applyAction, blockStatus, loadReviews, saveReviews } from "../src/lib/reviews.mjs";
import { loadAllReviews, mergeReviews, pushNotes, sync } from "../src/lib/signoffs.mjs";
import { summarize } from "../src/lib/summary.mjs";
import { buildView } from "../src/lib/view.mjs";

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src");

// These tests never talk to GitHub: the "remote" is a folder on this computer.
process.env.REVIEW_LIGHT_STATUS = "off";

const tempDirs = [];
after(() => {
  for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
});

const tempDir = (prefix) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
};
const gitIn = (dir) => (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });

function configure(g) {
  g("config", "user.name", "Test Person");
  g("config", "user.email", "person@example.com");
  g("config", "core.autocrlf", "false");
  g("config", "commit.gpgsign", "false");
}

/**
 * A developer's project with a bot-written branch, pushed to a shared remote,
 * and a second copy of the project standing in for a reviewer's computer.
 */
function developerAndReviewer() {
  const remote = tempDir("review-light-remote-");
  gitIn(remote)("init", "-q", "--bare", "-b", "main");

  const dev = tempDir("review-light-dev-");
  const g = gitIn(dev);
  g("init", "-q", "-b", "main");
  configure(g);
  g("remote", "add", "origin", remote);
  const commit = (message) => {
    g("add", "-A");
    g("commit", "-q", "-m", message);
    const sha = g("rev-parse", "HEAD").trim();
    writeNote(dev, sha, attributeCommit(dev, sha));
    return sha;
  };
  fs.writeFileSync(path.join(dev, "app.py"), "print('start')\n");
  commit("base");
  g("push", "-q", "origin", "main");
  g("checkout", "-q", "-b", "feature");
  const content = "def double(value):\n    return value * 2\n\n\ndef triple(value):\n    return value * 3\n";
  fs.writeFileSync(path.join(dev, "helper.py"), content);
  recordFromHookInput({ cwd: dev, tool_name: "Write", tool_input: { file_path: path.join(dev, "helper.py"), content } });
  const head = commit("bot adds helper");
  g("push", "-q", "origin", "feature");

  const reviewer = tempDir("review-light-reviewer-");
  execFileSync("git", ["clone", "-q", remote, reviewer], { stdio: ["pipe", "pipe", "pipe"] });
  const rg = gitIn(reviewer);
  configure(rg);
  rg("checkout", "-q", "feature");
  return { remote, dev, reviewer, head, g, rg };
}

const firstBlock = (root) => buildView(root, "origin/main", "feature").files.flatMap((f) => f.blocks)[0];

// ── merging ────────────────────────────────────────────────────────────────

test("sign-offs from two computers merge: newer tick wins, comments are kept", () => {
  const block = { id: "b1", file: "a.py", lines: 4 };
  const a = { v: 1, blocks: {} };
  const b = { v: 1, blocks: {} };
  applyAction(a, block, { type: "tick", reviewer: "Ada", seconds: 20 }, 1000);
  applyAction(a, block, { type: "comment", reviewer: "Ada", text: "Looks fine" }, 1100);
  applyAction(b, block, { type: "tick", reviewer: "Grace", seconds: 30 }, 2000);
  applyAction(b, block, { type: "comment", reviewer: "Grace", text: "One question" }, 2100);
  applyAction(b, { id: "b2", file: "b.py", lines: 2 }, { type: "tick", reviewer: "Grace", seconds: 9 }, 2200);

  const merged = mergeReviews(a, b);
  assert.equal(merged.blocks.b1.ticked.reviewer, "Grace");
  assert.deepEqual(merged.blocks.b1.comments.map((c) => c.text), ["Looks fine", "One question"]);
  assert.equal(merged.blocks.b2.ticked.reviewer, "Grace");
  assert.deepEqual(mergeReviews(merged, a), merged, "merging again changes nothing");

  // An undo that happened later beats an earlier tick.
  applyAction(a, block, { type: "untick", reviewer: "Ada" }, 3000);
  assert.equal(mergeReviews(a, b).blocks.b1.ticked, null);
});

// ── sharing through a remote ───────────────────────────────────────────────

test("notes reach the reviewer and sign-offs reach everyone else", () => {
  const { dev, reviewer, head } = developerAndReviewer();

  // The developer shares the recorder's notes.
  const first = sync(dev);
  assert.equal(first.error, null);
  assert.deepEqual(first.pushed, ["refs/notes/review-light"]);

  // The reviewer has the code but not the notes until they sync.
  assert.equal(readNote(reviewer, head), null);
  assert.equal(sync(reviewer).error, null);
  assert.equal(readNote(reviewer, head).ai_lines, 6);

  // The reviewer signs off the bot's block and shares that.
  const block = firstBlock(reviewer);
  const reviews = loadReviews(gitDir(reviewer));
  applyAction(reviews, block, { type: "tick", reviewer: "Grace", seconds: 40 });
  saveReviews(gitDir(reviewer), reviews);
  assert.deepEqual(sync(reviewer).pushed, ["refs/notes/review-light", "refs/review-light/signoffs"]);

  // The developer syncs and now sees the reviewer's sign-off.
  assert.equal(summarize(buildView(dev, "main", "feature"), loadAllReviews(dev)).level, "warn");
  assert.equal(sync(dev).error, null);
  const seen = loadAllReviews(dev).blocks[block.id];
  assert.equal(seen.ticked.reviewer, "Grace");
  assert.equal(blockStatus(seen), "read");
  assert.equal(summarize(buildView(dev, "main", "feature"), loadAllReviews(dev)).level, "ok");
});

test("two reviewers signing off at the same time both keep their work", () => {
  const { remote, dev, reviewer } = developerAndReviewer();
  sync(dev);
  sync(reviewer);
  const second = tempDir("review-light-reviewer2-");
  execFileSync("git", ["clone", "-q", remote, second], { stdio: ["pipe", "pipe", "pipe"] });
  configure(gitIn(second));
  gitIn(second)("checkout", "-q", "feature");
  sync(second);

  const block = firstBlock(reviewer);
  for (const [root, name, text] of [[reviewer, "Grace", "Checked the maths"], [second, "Linus", "Naming is fine"]]) {
    const reviews = loadReviews(gitDir(root));
    applyAction(reviews, block, { type: "comment", reviewer: name, text });
    saveReviews(gitDir(root), reviews);
  }
  assert.equal(sync(reviewer).error, null);
  assert.equal(sync(second).error, null); // Has to merge Grace's push first.
  sync(reviewer);

  for (const root of [reviewer, second]) {
    const texts = loadAllReviews(root).blocks[block.id].comments.map((c) => c.text).sort();
    assert.deepEqual(texts, ["Checked the maths", "Naming is fine"]);
  }
});

test("sync explains itself when there is no remote", () => {
  const lonely = tempDir("review-light-lonely-");
  const g = gitIn(lonely);
  g("init", "-q", "-b", "main");
  assert.match(sync(lonely).error, /no remote called "origin"/);
});

test("with the hooks installed, a normal git push carries the notes along", () => {
  const remote = tempDir("review-light-remote-");
  gitIn(remote)("init", "-q", "--bare", "-b", "main");
  const dev = tempDir("review-light-dev-");
  const g = gitIn(dev);
  g("init", "-q", "-b", "main");
  configure(g);
  g("remote", "add", "origin", remote);
  assert.equal(spawnSync("node", [path.join(SRC, "cli.mjs"), "install", dev], { encoding: "utf8" }).status, 0);

  const content = "def from_the_bot():\n    return 'recorded'\n";
  fs.writeFileSync(path.join(dev, "bot.py"), content);
  recordFromHookInput({ cwd: dev, tool_name: "Write", tool_input: { file_path: path.join(dev, "bot.py"), content } });
  g("add", "-A");
  g("commit", "-q", "-m", "bot work");
  g("push", "-q", "origin", "main");

  const onRemote = gitIn(remote)("for-each-ref", "--format=%(refname)").split("\n");
  assert.ok(onRemote.includes("refs/notes/review-light"), "the notes ref was pushed by the pre-push hook");
});

test("two developers pushing notes keep each other's notes", () => {
  const remote = tempDir("review-light-remote-");
  gitIn(remote)("init", "-q", "--bare", "-b", "main");

  const a = tempDir("review-light-dev-a-");
  const ga = gitIn(a);
  ga("init", "-q", "-b", "main");
  configure(ga);
  ga("remote", "add", "origin", remote);
  const commitWithNote = (root, g, file, message) => {
    fs.writeFileSync(path.join(root, file), `${message}\n`);
    g("add", "-A");
    g("commit", "-q", "-m", message);
    const sha = g("rev-parse", "HEAD").trim();
    writeNote(root, sha, attributeCommit(root, sha));
    return sha;
  };
  const first = commitWithNote(a, ga, "a.txt", "first from A");
  ga("push", "-q", "origin", "main");
  assert.equal(pushNotes(a, "origin"), true);

  // B clones the code but not the notes, works on a branch and pushes notes.
  const b = tempDir("review-light-dev-b-");
  execFileSync("git", ["clone", "-q", remote, b], { stdio: ["pipe", "pipe", "pipe"] });
  const gb = gitIn(b);
  configure(gb);
  gb("checkout", "-q", "-b", "feature-b");
  const second = commitWithNote(b, gb, "b.txt", "work from B");
  gb("push", "-q", "origin", "feature-b");
  assert.equal(pushNotes(b, "origin"), true, "B's push merges A's notes instead of being rejected");

  // A, who has never fetched B's notes, pushes more notes.
  const third = commitWithNote(a, ga, "a2.txt", "more from A");
  ga("push", "-q", "origin", "main");
  assert.equal(pushNotes(a, "origin"), true);

  const onRemote = gitIn(remote)("notes", "--ref=review-light", "list")
    .split("\n")
    .filter(Boolean)
    .map((line) => line.split(" ")[1]);
  for (const sha of [first, second, third]) assert.ok(onRemote.includes(sha), `note for ${sha.slice(0, 8)} is on the remote`);
});

// ── what GitHub is told ────────────────────────────────────────────────────

test("the GitHub status is a warning by default and a failure only in strict mode", () => {
  const warn = { level: "warn", message: "6 AI-written lines have not been reviewed." };
  assert.deepEqual(statusFor(warn), { state: "pending", description: warn.message });
  assert.equal(statusFor(warn, { strict: true }).state, "failure");
  assert.equal(statusFor({ level: "ok", message: "Every AI-written block has a reviewer's name on it." }).state, "success");
  assert.equal(statusFor({ level: "caution", message: "x" }).state, "success");
  assert.equal(statusFor({ level: "none", message: "x" }).state, "success");
  assert.ok(statusFor({ level: "warn", message: "y".repeat(300) }).description.length <= 140);
});

test("check --github writes the run summary", () => {
  const { dev } = developerAndReviewer();
  const summaryFile = path.join(tempDir("review-light-summary-"), "summary.md");
  const run = spawnSync("node", [path.join(SRC, "cli.mjs"), "check", "main", "feature", "--github", "--repo", dev], {
    encoding: "utf8",
    env: { ...process.env, GITHUB_STEP_SUMMARY: summaryFile, REVIEW_LIGHT_STATUS: "off" },
  });
  assert.equal(run.status, 0);
  const markdown = fs.readFileSync(summaryFile, "utf8");
  assert.match(markdown, /## review-light: Warning/);
  assert.match(markdown, /\*\*6 AI-written lines have not been reviewed\.\*\*/);
  assert.match(markdown, /`helper\.py` \| 6 \| 1/);

  const view = buildView(dev, "main", "feature");
  assert.equal(markdownSummary(view, summarize(view, { v: 1, blocks: {} })), markdown);
});
