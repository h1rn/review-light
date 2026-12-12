import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { attributeCommit, readNote, writeNote } from "../src/lib/attribute.mjs";
import { gitDir } from "../src/lib/git.mjs";
import { newLinesOnly, parseRanges, toRanges } from "../src/lib/lines.mjs";
import { attributeRange } from "../src/lib/range.mjs";
import { linesWritten, recordFromHookInput } from "../src/lib/record.mjs";
import { loadEdits, storeFile } from "../src/lib/store.mjs";

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src");

// ── helpers ────────────────────────────────────────────────────────────────

// Every throwaway folder a test creates is removed when the run ends.
const tempDirs = [];
after(() => {
  for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
});

function makeRepo() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "review-light-test-")));
  tempDirs.push(dir);
  const g = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
  g("init", "-q", "-b", "main");
  g("config", "user.name", "Test Person");
  g("config", "user.email", "person@example.com");
  g("config", "core.autocrlf", "false");
  g("config", "commit.gpgsign", "false");
  return { dir, g };
}

const write = (repo, file, text) => {
  const p = path.join(repo.dir, file);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
};
const read = (repo, file) => fs.readFileSync(path.join(repo.dir, file), "utf8");

/** Commit everything and label the commit, the way the post-commit hook would. */
function commit(repo, message) {
  repo.g("add", "-A");
  repo.g("commit", "-q", "-m", message);
  const sha = repo.g("rev-parse", "HEAD").trim();
  const note = attributeCommit(repo.dir, sha);
  if (note) writeNote(repo.dir, sha, note);
  return sha;
}

/** Pretend Claude Code wrote a whole file. */
function botWrites(repo, file, content) {
  write(repo, file, content);
  return recordFromHookInput({
    session_id: "session-abc",
    transcript_path: path.join(repo.dir, "DOES-NOT-EXIST.jsonl"),
    cwd: repo.dir,
    hook_event_name: "PostToolUse",
    tool_name: "Write",
    tool_input: { file_path: path.join(repo.dir, file), content },
    tool_response: { filePath: path.join(repo.dir, file), type: "create" },
  });
}

/** Pretend Claude Code replaced one piece of text with another. */
function botEdits(repo, file, oldString, newString) {
  const before = read(repo, file);
  assert.ok(before.includes(oldString), "test setup: old_string must exist in the file");
  write(repo, file, before.replace(oldString, newString));
  return recordFromHookInput({
    session_id: "session-abc",
    cwd: repo.dir,
    hook_event_name: "PostToolUse",
    tool_name: "Edit",
    tool_input: { file_path: path.join(repo.dir, file), old_string: oldString, new_string: newString },
  });
}

const aiLines = (note, file) => [...parseRanges(note?.files?.[file]?.ai)].sort((a, b) => a - b);

// ── small pieces ───────────────────────────────────────────────────────────

test("ranges round-trip", () => {
  assert.equal(toRanges([3, 1, 2, 7, 9, 10]), "1-3,7,9-10");
  assert.deepEqual([...parseRanges("1-3,7,9-10")], [1, 2, 3, 7, 9, 10]);
  assert.equal(toRanges([]), "");
});

test("an edit is credited only with the lines it introduced", () => {
  const fresh = newLinesOnly("def a():\n    return 1\n", "def a():\n    return 1\n\ndef b():\n    return 2\n");
  assert.deepEqual(fresh, ["", "def b():", "    return 2"]);
});

test("non-editing tools are ignored", () => {
  assert.equal(linesWritten("Bash", { command: "ls" }), null);
  assert.equal(linesWritten("Read", { file_path: "x" }), null);
});

// ── recording ──────────────────────────────────────────────────────────────

test("the log holds fingerprints, not code, and no transcript details", () => {
  const repo = makeRepo();
  botWrites(repo, "secret.py", 'API_TOKEN = "super-secret-value-12345"\nprint(API_TOKEN)\n');
  const log = fs.readFileSync(storeFile(gitDir(repo.dir)), "utf8");
  assert.ok(!log.includes("super-secret-value"), "source text must not be stored");
  assert.ok(!log.includes("DOES-NOT-EXIST"), "transcript path must not be stored");
  assert.ok(!log.includes("session-abc"), "raw session id must not be stored");
  const [entry] = loadEdits(gitDir(repo.dir));
  assert.equal(entry.file, "secret.py");
  assert.equal(entry.fp.length, 2);
});

test("the hook script records an edit, prints nothing and exits 0", () => {
  const repo = makeRepo();
  write(repo, "app.js", "console.log('hello from the bot');\n");
  const run = spawnSync("node", [path.join(SRC, "record-edit.mjs")], {
    input: JSON.stringify({
      session_id: "s1",
      cwd: repo.dir,
      hook_event_name: "PostToolUse",
      tool_name: "Write",
      tool_input: { file_path: path.join(repo.dir, "app.js"), content: "console.log('hello from the bot');\n" },
    }),
    encoding: "utf8",
  });
  assert.equal(run.status, 0);
  assert.equal(run.stdout, "");
  assert.equal(loadEdits(gitDir(repo.dir)).length, 1);
});

test("the hook script survives bad input and non-git folders", () => {
  const garbage = spawnSync("node", [path.join(SRC, "record-edit.mjs")], { input: "not json", encoding: "utf8" });
  assert.equal(garbage.status, 0);
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "review-light-nogit-"));
  tempDirs.push(outside);
  const entry = recordFromHookInput({
    cwd: outside,
    tool_name: "Write",
    tool_input: { file_path: path.join(outside, "a.txt"), content: "some text here\n" },
  });
  assert.equal(entry, null);
});

// ── labelling commits ──────────────────────────────────────────────────────

test("bot lines are labelled, human lines are not", () => {
  const repo = makeRepo();
  write(repo, "calc.py", "def add(a, b):\n    return a + b\n");
  const first = commit(repo, "human baseline");
  assert.equal(readNote(repo.dir, first).ai_lines, 0, "a commit with no bot code still gets a note");

  botEdits(
    repo,
    "calc.py",
    "    return a + b\n",
    "    return a + b\n\n\ndef multiply(a, b):\n    return a * b\n"
  );
  botWrites(repo, "util.py", "def clamp(x, lo, hi):\n    return max(lo, min(x, hi))\n");
  write(repo, "calc.py", read(repo, "calc.py") + "\n# checked by a person\n");
  write(repo, "notes.txt", "written by hand\n");
  const second = commit(repo, "mixed");

  const note = readNote(repo.dir, second);
  // calc.py at this commit: 1 def add, 2 return, 3 blank, 4 blank, 5 def multiply, 6 return, 7 blank, 8 comment
  // Line 7 is a blank line the person typed. Nobody can tell who typed a blank
  // line, so one that touches bot-written code is counted with it. The
  // person's comment on line 8 is not.
  assert.deepEqual(aiLines(note, "calc.py"), [3, 4, 5, 6, 7]);
  assert.deepEqual(aiLines(note, "util.py"), [1, 2]);
  assert.equal(note.files["notes.txt"], undefined);
  assert.equal(note.added, 9);
  assert.equal(note.ai_lines, 7);
  assert.deepEqual(note.files["calc.py"].by, { "claude-code": "3-7" });
});

test("a bot line that a person changes before committing is no longer labelled", () => {
  const repo = makeRepo();
  write(repo, "a.py", "x = 1\n");
  commit(repo, "base");
  botEdits(repo, "a.py", "x = 1\n", "x = 1\ntimeout_seconds = 30\nretries_allowed = 3\n");
  write(repo, "a.py", read(repo, "a.py").replace("timeout_seconds = 30", "timeout_seconds = 120"));
  const sha = commit(repo, "tweaked");
  assert.deepEqual(aiLines(readNote(repo.dir, sha), "a.py"), [3]);
});

test("a lone brace matching a bot line elsewhere is not labelled", () => {
  const repo = makeRepo();
  write(repo, "a.js", "const base = 1;\n");
  commit(repo, "base");
  botWrites(repo, "b.js", "function fromBot() {\n  return 42;\n}\n");
  // The bot also wrote a "}" in a.js earlier in the session...
  recordFromHookInput({
    cwd: repo.dir,
    tool_name: "Edit",
    tool_input: { file_path: path.join(repo.dir, "a.js"), old_string: "", new_string: "}\n" },
  });
  // ...but the person is the one who actually writes this block in a.js.
  write(repo, "a.js", "const base = 1;\nif (base) {\n  runByHand();\n}\n");
  const sha = commit(repo, "by hand");
  const note = readNote(repo.dir, sha);
  assert.deepEqual(aiLines(note, "a.js"), []);
  assert.deepEqual(aiLines(note, "b.js"), [1, 2, 3]);
});

test("indentation changes by a formatter do not lose the label", () => {
  const repo = makeRepo();
  write(repo, "a.py", "start = True\n");
  commit(repo, "base");
  botEdits(repo, "a.py", "start = True\n", "start = True\nif start:\n  launch_everything()\n");
  write(repo, "a.py", read(repo, "a.py").replace("  launch_everything()", "    launch_everything()"));
  const sha = commit(repo, "formatted");
  assert.deepEqual(aiLines(readNote(repo.dir, sha), "a.py"), [2, 3]);
});

test("merge commits are skipped", () => {
  const repo = makeRepo();
  write(repo, "a.txt", "one\n");
  commit(repo, "base");
  repo.g("checkout", "-q", "-b", "side");
  write(repo, "b.txt", "side work\n");
  commit(repo, "side");
  repo.g("checkout", "-q", "main");
  write(repo, "c.txt", "main work\n");
  commit(repo, "main");
  repo.g("merge", "-q", "--no-ff", "-m", "merge side", "side");
  const merge = repo.g("rev-parse", "HEAD").trim();
  assert.equal(attributeCommit(repo.dir, merge), null);
});

// ── the pull-request view ──────────────────────────────────────────────────

test("the pull-request view follows lines across several commits", () => {
  const repo = makeRepo();
  write(repo, "app.py", "import os\n\n\ndef main():\n    print('start')\n");
  const base = commit(repo, "base");
  repo.g("checkout", "-q", "-b", "feature");

  // Commit 1 on the branch: the bot adds a function at the bottom.
  botEdits(
    repo,
    "app.py",
    "    print('start')\n",
    "    print('start')\n\n\ndef load_config(path):\n    with open(path) as handle:\n        return handle.read()\n"
  );
  commit(repo, "bot adds load_config");

  // Commit 2: a person adds lines at the TOP, pushing the bot's lines down.
  write(repo, "app.py", "# Entry point for the service\nimport sys\n" + read(repo, "app.py"));
  commit(repo, "person adds header");

  // Commit 3: made with the recorder switched off (no note).
  write(repo, "extra.py", "value_from_somewhere = 1\n");
  repo.g("add", "-A");
  repo.g("commit", "-q", "-m", "unrecorded commit");

  const view = attributeRange(repo.dir, base, "feature");
  // app.py at head:
  //  1 "# Entry point"  2 "import sys"  3 "import os"  4 ""  5 ""  6 "def main():"  7 "    print('start')"
  //  8 ""  9 ""  10 "def load_config(path):"  11 "    with open..."  12 "        return handle.read()"
  assert.deepEqual([...parseRanges(view.files["app.py"].ai)], [8, 9, 10, 11, 12]);
  assert.deepEqual([...parseRanges(view.files["app.py"].notAttributed)], [1, 2]);
  assert.deepEqual([...parseRanges(view.files["extra.py"].unrecorded)], [1]);
  assert.deepEqual(view.totals, { added: 8, ai: 5, notAttributed: 2, unrecorded: 1 });
});

// ── install / uninstall ────────────────────────────────────────────────────

test("install wires up one project and uninstall removes it again", () => {
  const repo = makeRepo();
  write(repo, ".claude/settings.json", JSON.stringify({ permissions: { allow: ["Bash(ls)"] } }, null, 2));
  const cli = (...args) => spawnSync("node", [path.join(SRC, "cli.mjs"), ...args], { cwd: repo.dir, encoding: "utf8" });

  assert.equal(cli("install").status, 0);
  assert.equal(cli("install").status, 0, "installing twice must be harmless");
  assert.deepEqual(
    JSON.parse(read(repo, ".claude/settings.json")),
    { permissions: { allow: ["Bash(ls)"] } },
    "the shared, committed settings file is left alone"
  );
  const settings = JSON.parse(read(repo, ".claude/settings.local.json"));
  assert.equal(settings.hooks.PostToolUse.length, 1);
  assert.match(settings.hooks.PostToolUse[0].hooks[0].command, /record-edit\.mjs/);
  assert.equal(
    repo.g("status", "--porcelain", "--", ".claude/settings.local.json").trim(),
    "",
    "the local settings file, which holds a path on this computer, is never offered for commit"
  );
  const hook = fs.readFileSync(path.join(repo.dir, ".git", "hooks", "post-commit"), "utf8");
  assert.equal(hook.split("# >>> review-light").length - 1, 1, "the hook block appears once");

  // With the hooks installed, a real `git commit` labels itself.
  botWrites(repo, "auto.py", "def labelled_automatically():\n    return True\n");
  repo.g("add", "-A");
  repo.g("commit", "-q", "-m", "real commit through the hook");
  const sha = repo.g("rev-parse", "HEAD").trim();
  assert.deepEqual(aiLines(readNote(repo.dir, sha), "auto.py"), [1, 2]);

  // Amending keeps the label on the rewritten commit.
  repo.g("commit", "-q", "--amend", "-m", "reworded");
  const amended = repo.g("rev-parse", "HEAD").trim();
  assert.notEqual(amended, sha);
  assert.deepEqual(aiLines(readNote(repo.dir, amended), "auto.py"), [1, 2]);

  assert.equal(cli("uninstall").status, 0);
  assert.deepEqual(JSON.parse(read(repo, ".claude/settings.json")), { permissions: { allow: ["Bash(ls)"] } });
  assert.ok(!fs.existsSync(path.join(repo.dir, ".claude", "settings.local.json")), "an emptied local settings file is removed");
  assert.ok(!fs.existsSync(path.join(repo.dir, ".git", "hooks", "post-commit")));
});

test("install moves a hook left in the shared settings file by an older version", () => {
  const repo = makeRepo();
  const oldHook = { matcher: "Edit|Write", hooks: [{ type: "command", command: 'node "/old/place/src/record-edit.mjs"' }] };
  write(repo, ".claude/settings.json", JSON.stringify({ permissions: { allow: ["Bash(ls)"] }, hooks: { PostToolUse: [oldHook] } }));
  const run = spawnSync("node", [path.join(SRC, "cli.mjs"), "install"], { cwd: repo.dir, encoding: "utf8" });
  assert.equal(run.status, 0);
  assert.deepEqual(JSON.parse(read(repo, ".claude/settings.json")), { permissions: { allow: ["Bash(ls)"] } });
  const local = JSON.parse(read(repo, ".claude/settings.local.json"));
  assert.equal(local.hooks.PostToolUse.length, 1);
  assert.doesNotMatch(local.hooks.PostToolUse[0].hooks[0].command, /old\/place/);
});
