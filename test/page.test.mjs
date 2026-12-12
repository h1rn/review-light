import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { attributeCommit, writeNote } from "../src/lib/attribute.mjs";
import { gitDir } from "../src/lib/git.mjs";
import { recordFromHookInput } from "../src/lib/record.mjs";
import { applyAction, blockStatus, loadReviews, ReviewError, saveReviews } from "../src/lib/reviews.mjs";
import { summarize } from "../src/lib/summary.mjs";
import { buildView, MAX_BLOCK_LINES } from "../src/lib/view.mjs";
import { startServer } from "../src/server.mjs";

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src");

// The page asks GitHub who the reviewer is. Tests must never do that, so they
// say "not signed in" unless a test sets a login itself.
process.env.REVIEW_LIGHT_LOGIN = "";

const tempDirs = [];
const servers = [];
after(() => {
  for (const server of servers) server.close();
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
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), text);
  };
  const read = (file) => fs.readFileSync(path.join(dir, file), "utf8");
  const botWrites = (file, content) => {
    write(file, content);
    recordFromHookInput({ cwd: dir, tool_name: "Write", tool_input: { file_path: path.join(dir, file), content } });
  };
  const commit = (message) => {
    g("add", "-A");
    g("commit", "-q", "-m", message);
    const sha = g("rev-parse", "HEAD").trim();
    const note = attributeCommit(dir, sha);
    if (note) writeNote(dir, sha, note);
    return sha;
  };
  return { dir, g, write, read, botWrites, commit };
}

/** A project with a base commit and a branch holding bot-written and hand-written code. */
function projectWithBranch() {
  const repo = makeRepo();
  repo.write("app.py", "import os\n\n\ndef main():\n    print('start')\n");
  repo.commit("base");
  repo.g("checkout", "-q", "-b", "feature");
  repo.botWrites("helper.py", "def double(value):\n    return value * 2\n\n\ndef triple(value):\n    return value * 3\n");
  repo.write("app.py", repo.read("app.py") + "\n# a note typed by a person\n");
  repo.commit("feature work");
  return repo;
}

const allBlocks = (view) => view.files.flatMap((f) => f.blocks);

// ── building the page's data ───────────────────────────────────────────────

test("bot-written lines are grouped into blocks; other lines are not", () => {
  const repo = projectWithBranch();
  const view = buildView(repo.dir, "main", "feature");
  const helper = view.files.find((f) => f.path === "helper.py");
  const app = view.files.find((f) => f.path === "app.py");

  assert.equal(helper.blocks.length, 1);
  assert.deepEqual({ start: helper.blocks[0].start, end: helper.blocks[0].end, lines: helper.blocks[0].lines }, { start: 1, end: 6, lines: 6 });
  assert.equal(app.blocks.length, 0);
  const added = app.hunks.flatMap((h) => h.lines).filter((l) => l.type === "add");
  assert.ok(added.every((l) => l.kind === "na" && !l.block));
  assert.ok(app.hunks[0].lines.some((l) => l.type === "ctx"), "context lines are included");
});

test("long bot-written stretches are split into readable blocks", () => {
  const repo = makeRepo();
  repo.write("seed.txt", "seed\n");
  repo.commit("base");
  repo.g("checkout", "-q", "-b", "big");
  repo.botWrites("big.py", Array.from({ length: 100 }, (_, i) => `value_${i} = compute_value(${i})`).join("\n") + "\n");
  repo.commit("big bot file");
  const blocks = allBlocks(buildView(repo.dir, "main", "big"));
  assert.deepEqual(blocks.map((b) => b.lines), [MAX_BLOCK_LINES, MAX_BLOCK_LINES, 20]);
  assert.equal(new Set(blocks.map((b) => b.id)).size, 3);
});

test("a sign-off stops applying when someone changes the block", () => {
  const repo = projectWithBranch();
  const before = allBlocks(buildView(repo.dir, "main", "feature"))[0];
  const reviews = loadReviews(gitDir(repo.dir));
  applyAction(reviews, before, { type: "tick", reviewer: "Ada", seconds: 30 });
  saveReviews(gitDir(repo.dir), reviews);
  assert.equal(summarize(buildView(repo.dir, "main", "feature"), loadReviews(gitDir(repo.dir))).unreviewed, 0);

  // The bot rewrites one line of the block in a later commit.
  repo.botWrites("helper.py", repo.read("helper.py").replace("return value * 3", "return value + value + value"));
  repo.commit("bot changes triple");

  const view = buildView(repo.dir, "main", "feature");
  const after = allBlocks(view)[0];
  assert.notEqual(after.id, before.id);
  const summary = summarize(view, loadReviews(gitDir(repo.dir)));
  assert.equal(summary.unreviewed, 6);
  assert.equal(summary.level, "warn");
});

// ── sign-offs ──────────────────────────────────────────────────────────────

test("ticks carry a name and flag sign-offs that were too quick", () => {
  const data = { v: 1, blocks: {} };
  const block = { id: "b1", file: "a.py", lines: 20 };
  const slow = applyAction(data, block, { type: "tick", reviewer: "  Ada  ", seconds: 45.26 });
  assert.equal(slow.ticked.reviewer, "Ada");
  assert.equal(slow.ticked.seconds, 45.3);
  assert.equal(slow.ticked.fast, false);
  assert.equal(blockStatus(slow), "read");

  const quick = applyAction(data, block, { type: "tick", reviewer: "Ada", seconds: 3 });
  assert.equal(quick.ticked.fast, true);

  applyAction(data, block, { type: "untick", reviewer: "Ada" });
  assert.equal(blockStatus(data.blocks.b1), "unreviewed");
});

test("a comment marks the block as discussed and needs a name and text", () => {
  const data = { v: 1, blocks: {} };
  const block = { id: "b1", file: "a.py", lines: 5 };
  assert.throws(() => applyAction(data, block, { type: "comment", reviewer: "", text: "hello" }), ReviewError);
  assert.throws(() => applyAction(data, block, { type: "comment", reviewer: "Ada", text: "   " }), ReviewError);
  assert.throws(() => applyAction(data, block, { type: "explode", reviewer: "Ada" }), ReviewError);
  const record = applyAction(data, block, { type: "comment", reviewer: "Ada", text: " Is this safe? " });
  assert.equal(record.comments[0].text, "Is this safe?");
  assert.equal(blockStatus(record), "discussed");
});

test("with a GitHub login, sign-offs carry the login and say they are verified", () => {
  const block = { id: "b1", file: "a.py", lines: 5 };
  const identity = { login: "ada-gh" };

  const signedIn = { v: 1, blocks: {} };
  // The typed name is ignored, and is not even needed, once the login is known.
  const tick = applyAction(signedIn, block, { type: "tick", reviewer: "Mallory", seconds: 30 }, Date.now(), identity);
  assert.equal(tick.ticked.reviewer, "ada-gh");
  assert.equal(tick.ticked.login, "ada-gh");
  assert.equal(tick.ticked.verified, true);
  const comment = applyAction(signedIn, block, { type: "comment", text: "Looks fine" }, Date.now(), identity);
  assert.deepEqual(
    { reviewer: comment.comments[0].reviewer, login: comment.comments[0].login, verified: comment.comments[0].verified },
    { reviewer: "ada-gh", login: "ada-gh", verified: true }
  );

  const typed = { v: 1, blocks: {} };
  const typedTick = applyAction(typed, block, { type: "tick", reviewer: "Ada", seconds: 30 });
  assert.equal(typedTick.ticked.reviewer, "Ada");
  assert.equal(typedTick.ticked.verified, false);
  assert.equal("login" in typedTick.ticked, false, "a typed name never claims a login");
  const typedComment = applyAction(typed, block, { type: "comment", reviewer: "Ada", text: "Hmm" }, Date.now(), null);
  assert.equal(typedComment.comments[0].verified, false);
});

test("the warning moves from warn to caution to ok", () => {
  const repo = projectWithBranch();
  const view = buildView(repo.dir, "main", "feature");
  const [block] = allBlocks(view);
  const reviews = { v: 1, blocks: {} };

  let s = summarize(view, reviews);
  assert.equal(s.level, "warn");
  assert.equal(s.message, "6 AI-written lines have not been reviewed.");
  assert.deepEqual({ added: s.added, ai: s.ai, reviewed: s.reviewed, unreviewed: s.unreviewed }, { added: 8, ai: 6, reviewed: 0, unreviewed: 6 });

  applyAction(reviews, block, { type: "tick", reviewer: "Ada", seconds: 1 });
  s = summarize(view, reviews);
  assert.equal(s.level, "caution");
  assert.equal(s.fast, 6);

  applyAction(reviews, block, { type: "tick", reviewer: "Ada", seconds: 60 });
  s = summarize(view, reviews);
  assert.equal(s.level, "ok");
  assert.equal(s.blocksReviewed, 1);
});

test("a change with no bot code says so", () => {
  const repo = makeRepo();
  repo.write("a.txt", "one\n");
  repo.commit("base");
  repo.g("checkout", "-q", "-b", "byhand");
  repo.write("a.txt", "one\ntwo\n");
  repo.commit("by hand");
  const s = summarize(buildView(repo.dir, "main", "byhand"), { v: 1, blocks: {} });
  assert.equal(s.level, "none");
  assert.equal(s.ai, 0);
});

// ── the server ─────────────────────────────────────────────────────────────

async function serverFor(repo, displayRange) {
  const { server, url } = await startServer({ root: repo.dir, base: "main", head: "feature", displayRange, port: 0 });
  servers.push(server);
  return url;
}

const rawRequest = (url, { method = "GET", headers = {}, body } = {}) =>
  new Promise((resolve, reject) => {
    const req = http.request(url, { method, headers }, (res) => {
      let data = "";
      res.on("data", (c) => (data += c));
      res.on("end", () => resolve({ status: res.statusCode, body: data }));
    });
    req.on("error", reject);
    req.end(body);
  });

test("the server serves the page and its data, and saves sign-offs", async () => {
  const repo = projectWithBranch();
  const url = await serverFor(repo, { base: "main", head: "PR #2" });

  const page = await fetch(url);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /review-light/);
  assert.match(page.headers.get("content-security-policy"), /default-src 'self'/);
  assert.equal((await fetch(url + "app.js")).status, 200);
  assert.equal((await fetch(url + "style.css")).status, 200);
  assert.equal((await fetch(url + "nope")).status, 404);

  const data = await (await fetch(url + "api/view")).json();
  assert.deepEqual(data.range, { base: "main", head: "PR #2" });
  assert.equal(data.summary.level, "warn");
  assert.equal(data.identity, null, "no GitHub login, so the reviewer types a name");
  const [block] = data.view.files.flatMap((f) => f.blocks);
  assert.equal(data.reviews[block.id].status, "unreviewed");

  const post = (body) =>
    fetch(url + "api/review", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

  const ticked = await (await post({ blockId: block.id, action: "tick", reviewer: "Ada", seconds: 50 })).json();
  assert.equal(ticked.record.status, "read");
  assert.equal(ticked.record.ticked.verified, false);
  assert.equal(ticked.summary.level, "ok");

  // Saved on disk, so it is still there on the next load.
  const again = await (await fetch(url + "api/view")).json();
  assert.equal(again.reviews[block.id].ticked.reviewer, "Ada");

  assert.equal((await post({ blockId: "missing", action: "tick", reviewer: "Ada" })).status, 400);
  assert.equal((await post({ blockId: block.id, action: "tick", reviewer: "" })).status, 400);
});

test("with a GitHub login, the server uses it and ignores the name the page sends", async () => {
  const repo = projectWithBranch();
  process.env.REVIEW_LIGHT_LOGIN = "ada-gh";
  let url;
  try {
    url = await serverFor(repo); // The login is looked up once, when the server starts.
  } finally {
    process.env.REVIEW_LIGHT_LOGIN = "";
  }

  const data = await (await fetch(url + "api/view")).json();
  assert.deepEqual(data.identity, { login: "ada-gh" });
  const [block] = data.view.files.flatMap((f) => f.blocks);

  const post = (body) =>
    fetch(url + "api/review", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const res = await post({ blockId: block.id, action: "tick", reviewer: "Mallory", seconds: 50 });
  assert.equal(res.status, 200);
  const { record } = await res.json();
  assert.deepEqual(
    { reviewer: record.ticked.reviewer, login: record.ticked.login, verified: record.ticked.verified },
    { reviewer: "ada-gh", login: "ada-gh", verified: true }
  );
  // No typed name is needed at all.
  assert.equal((await post({ blockId: block.id, action: "comment", reviewer: "", text: "Checked the maths" })).status, 200);

  const saved = loadReviews(gitDir(repo.dir)).blocks[block.id];
  assert.equal(saved.ticked.login, "ada-gh");
  assert.equal(saved.comments[0].login, "ada-gh");
  assert.ok(!JSON.stringify(saved).includes("Mallory"), "the name the page sent is not stored");
});

test("the server serves the page's lamp icon", async () => {
  const url = await serverFor(projectWithBranch());

  const icon = await fetch(url + "favicon.svg");
  assert.equal(icon.status, 200);
  assert.match(icon.headers.get("content-type"), /^image\/svg\+xml/);
  assert.match(await icon.text(), /<svg/);
  assert.match(await (await fetch(url)).text(), /<link rel="icon" href="\/favicon\.svg" type="image\/svg\+xml">/);
});

test("the server refuses other websites and non-JSON posts", async () => {
  const repo = projectWithBranch();
  const url = await serverFor(repo);

  const foreign = await rawRequest(url + "api/view", { headers: { Host: "evil.example" } });
  assert.equal(foreign.status, 403);

  const form = await rawRequest(url + "api/review", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: "blockId=x&action=tick&reviewer=Mallory",
  });
  assert.equal(form.status, 415);
});

// ── the check command ──────────────────────────────────────────────────────

test("check warns by default and only fails with --strict", () => {
  const repo = projectWithBranch();
  const cli = (...args) => spawnSync("node", [path.join(SRC, "cli.mjs"), ...args, "--repo", repo.dir], { encoding: "utf8" });

  const plain = cli("check", "main", "feature");
  assert.equal(plain.status, 0);
  assert.match(plain.stdout, /WARNING: 6 AI-written lines have not been reviewed\./);
  assert.equal(cli("check", "main", "feature", "--strict").status, 1);

  const [block] = allBlocks(buildView(repo.dir, "main", "feature"));
  const reviews = loadReviews(gitDir(repo.dir));
  applyAction(reviews, block, { type: "tick", reviewer: "Ada", seconds: 60 });
  saveReviews(gitDir(repo.dir), reviews);
  const clear = cli("check", "main", "feature", "--strict");
  assert.equal(clear.status, 0);
  assert.match(clear.stdout, /OK: Every AI-written block has a reviewer's name on it\./);
});
