import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { attributeCommit, writeNote } from "../src/lib/attribute.mjs";
import { gitDir } from "../src/lib/git.mjs";
import {
  deleteSignoffComments, fetchAllComments, findPullRequest, formatComment, MARKER, MAX_MARKER_BYTES, nextLink, ownSignoffs, parseComment,
  postSignoffComment, signoffsFromComments, VERIFIED_NOTE,
} from "../src/lib/prcomments.mjs";
import { recordFromHookInput } from "../src/lib/record.mjs";
import { applyAction, loadReviews, saveReviews } from "../src/lib/reviews.mjs";
import { summarize } from "../src/lib/summary.mjs";
import { buildView } from "../src/lib/view.mjs";

// Nothing in this file may contact GitHub.
process.env.REVIEW_LIGHT_STATUS = "off";
process.env.REVIEW_LIGHT_LOGIN = "";

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src");
const HEAD = "0123456789abcdef0123456789abcdef01234567";

const tempDirs = [];
after(() => {
  for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
});

/** A project whose "feature" branch has two files of bot-written code (two blocks). */
function projectWithBranch() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "review-light-test-")));
  tempDirs.push(dir);
  const g = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
  g("init", "-q", "-b", "main");
  g("config", "user.name", "Test Person");
  g("config", "user.email", "person@example.com");
  g("config", "core.autocrlf", "false");
  g("config", "commit.gpgsign", "false");
  const commit = (message) => {
    g("add", "-A");
    g("commit", "-q", "-m", message);
    const sha = g("rev-parse", "HEAD").trim();
    const note = attributeCommit(dir, sha);
    if (note) writeNote(dir, sha, note);
  };
  const botWrites = (file, content) => {
    fs.writeFileSync(path.join(dir, file), content);
    recordFromHookInput({ cwd: dir, tool_name: "Write", tool_input: { file_path: path.join(dir, file), content } });
  };
  fs.writeFileSync(path.join(dir, "app.py"), "import os\n");
  commit("base");
  g("checkout", "-q", "-b", "feature");
  botWrites("helper.py", "def double(value):\n    return value * 2\n");
  botWrites("other.py", "def triple(value):\n    return value * 3\n");
  commit("feature work");
  const view = buildView(dir, "main", "feature");
  return { dir, view, blocks: view.files.flatMap((f) => f.blocks) };
}

const comment = (login, body, extra = {}) => ({ id: 101, user: { login, type: "User" }, body, ...extra });

// ── the comment format ─────────────────────────────────────────────────────

test("a sign-off comment round-trips, and holds only ids and numbers", () => {
  const blocks = { "aaaaaaaaaaaaaaaa": { seconds: 40, at: 1797035702429, fast: false }, "bbbbbbbbbbbbbbbb-2": { seconds: 1.5, at: 1797035702500, fast: true } };
  const body = formatComment({ login: "ada-gh", head: HEAD, blocks, totalBlocks: 6 });
  assert.match(body, /^\*\*review-light\*\*: @ada-gh signed off 2 of 6 AI-written blocks in this pull request\./);
  assert.ok(body.includes(MARKER));
  assert.deepEqual(parseComment(body), { v: 1, head: HEAD, blocks });

  // Extra fields that a record might carry (names, text) never reach the comment.
  const leaky = { "cccccccccccccccc": { seconds: 5, at: 1, fast: false, reviewer: "Mallory", text: "secret code here" } };
  const out = formatComment({ login: "ada-gh", head: HEAD, blocks: leaky, totalBlocks: 1 });
  assert.ok(!out.includes("Mallory") && !out.includes("secret"));
  assert.match(out, /signed off 1 of 1 AI-written block in/);
});

test("broken, hostile and oversized markers are ignored without errors", () => {
  const wrap = (json) => `hello\n${MARKER}\n${json}\n-->\n`;
  const good = { v: 1, head: HEAD, blocks: { "aaaaaaaaaaaaaaaa": { seconds: 3, at: 5, fast: false } } };
  const variant = (change) => wrap(JSON.stringify({ ...good, ...change }));
  const badBlock = (b) => variant({ blocks: { "aaaaaaaaaaaaaaaa": b } });

  const bad = [
    null, 42, "", "no marker at all", `${MARKER} {"v":1} but never closed`, wrap("{not json"), wrap("[]"),
    variant({ v: 2 }), variant({ head: "not-a-commit" }), variant({ head: 7 }), variant({ blocks: [] }), variant({ blocks: null }),
    wrap(`{"v":1,"head":"${HEAD}","blocks":{"__proto__":{"seconds":1,"at":1,"fast":false}}}`),
    variant({ blocks: { "../../etc/passwd": { seconds: 1, at: 1, fast: false } } }),
    variant({ blocks: { "<script>alert(1)</script>": { seconds: 1, at: 1, fast: false } } }),
    badBlock({ seconds: -1, at: 1, fast: false }), badBlock({ seconds: "40", at: 1, fast: false }),
    badBlock({ seconds: 1e9, at: 1, fast: false }), badBlock({ seconds: 1, at: "yesterday", fast: false }),
    badBlock({ seconds: 1, at: 1, fast: "no" }), badBlock(null), badBlock([1, 2]),
    wrap(JSON.stringify({ ...good, pad: "x".repeat(MAX_MARKER_BYTES) })),
  ];
  for (const body of bad) assert.equal(parseComment(body), null, String(body).slice(0, 80));
  assert.ok(parseComment(variant({})), "the unchanged marker is accepted");

  // Random junk never throws.
  for (let i = 0; i < 200; i++) {
    const junk = MARKER + Array.from({ length: 60 }, () => String.fromCharCode(Math.floor(Math.random() * 128))).join("") + "-->";
    assert.doesNotThrow(() => parseComment(junk));
  }
});

// ── counting ───────────────────────────────────────────────────────────────

test("counting trusts only the comment's GitHub author", () => {
  const { view, blocks } = projectWithBranch();
  const [first, second] = blocks;
  const marker = (ids, seconds = 30) =>
    formatComment({ login: "anyone", head: HEAD, blocks: Object.fromEntries(ids.map((id) => [id, { seconds, at: 10, fast: false }])), totalBlocks: 2 });

  const reviews = signoffsFromComments(
    [
      comment("ada-gh", marker([first.id])),
      // A bot or app account cannot sign off.
      { id: 2, user: { login: "helper-bot", type: "Bot" }, body: marker([second.id]) },
      // Blocks that are not part of this change are ignored.
      comment("grace", marker(["ffffffffffffffff"])),
      // A comment without a valid marker counts for nothing.
      comment("mallory", "LGTM, I signed off everything"),
    ],
    view
  );
  assert.deepEqual(Object.keys(reviews.blocks), [first.id]);
  const tick = reviews.blocks[first.id].ticked;
  // The name inside the comment's text ("anyone") is ignored; the author is used.
  assert.deepEqual({ reviewer: tick.reviewer, login: tick.login, verified: tick.verified }, { reviewer: "ada-gh", login: "ada-gh", verified: true });

  // "Quick" is worked out again from the seconds, whatever the comment says.
  const fastClaim = formatComment({ login: "x", head: HEAD, blocks: { [first.id]: { seconds: 0.5, at: 10, fast: false } }, totalBlocks: 2 });
  assert.equal(signoffsFromComments([comment("ada-gh", fastClaim)], view).blocks[first.id].ticked.fast, true);
});

test("in the Action, only comment sign-offs count toward the warning", () => {
  const repo = projectWithBranch();
  const [first, second] = repo.blocks;

  // Someone signs everything off locally and pushes it: that no longer counts.
  const local = loadReviews(gitDir(repo.dir));
  for (const block of repo.blocks) applyAction(local, block, { type: "tick", reviewer: "Mallory", seconds: 60 });
  saveReviews(gitDir(repo.dir), local);

  const ada = comment("ada-gh", formatComment({ login: "ada-gh", head: HEAD, blocks: { [first.id]: { seconds: 30, at: 1, fast: false } }, totalBlocks: 2 }));
  let summary = summarize(repo.view, signoffsFromComments([ada], repo.view));
  assert.equal(summary.level, "warn");
  assert.equal(summary.unreviewed, second.lines);

  const grace = comment("grace", formatComment({ login: "grace", head: HEAD, blocks: { [second.id]: { seconds: 30, at: 2, fast: false } }, totalBlocks: 2 }));
  summary = summarize(repo.view, signoffsFromComments([ada, grace], repo.view));
  assert.equal(summary.level, "ok");

  // The same through the command, with a file of fake comments in place of GitHub.
  const commentsFile = path.join(repo.dir, ".git", "fake-comments.json");
  const summaryFile = path.join(repo.dir, ".git", "step-summary.md");
  const run = (comments) => {
    fs.writeFileSync(commentsFile, JSON.stringify(comments));
    fs.writeFileSync(summaryFile, "");
    return spawnSync("node", [path.join(SRC, "cli.mjs"), "check", "main", "feature", "--github", "--repo", repo.dir], {
      encoding: "utf8",
      env: { ...process.env, PR_NUMBER: "7", REVIEW_LIGHT_COMMENTS_FILE: commentsFile, GITHUB_STEP_SUMMARY: summaryFile, REVIEW_LIGHT_STATUS: "off" },
    });
  };
  const partly = run([ada]);
  assert.equal(partly.status, 0);
  assert.match(partly.stdout, /WARNING: \d+ AI-written lines? (has|have) not been reviewed\./);
  assert.ok(partly.stdout.includes(VERIFIED_NOTE));
  assert.ok(fs.readFileSync(summaryFile, "utf8").includes(VERIFIED_NOTE));
  assert.match(run([ada, grace]).stdout, /OK: Every AI-written block has a reviewer's name on it\./);

  // Without PR_NUMBER (outside the Action), local and shared sign-offs are used as before.
  const outside = spawnSync("node", [path.join(SRC, "cli.mjs"), "check", "main", "feature", "--repo", repo.dir], { encoding: "utf8" });
  assert.match(outside.stdout, /OK:/);
  assert.ok(!outside.stdout.includes(VERIFIED_NOTE));
});

// ── reading comments in the Action ─────────────────────────────────────────

test("all pages of comments are read, and the token never leaves GitHub's API", async () => {
  const api = "https://api.github.example";
  const pages = {
    [`${api}/repos/o/r/issues/7/comments?per_page=100`]: { items: [{ id: 1 }, { id: 2 }], next: `${api}/repositories/9/issues/7/comments?per_page=100&page=2` },
    [`${api}/repositories/9/issues/7/comments?per_page=100&page=2`]: { items: [{ id: 3 }], next: `${api}/repositories/9/issues/7/comments?per_page=100&page=3` },
    [`${api}/repositories/9/issues/7/comments?per_page=100&page=3`]: { items: [{ id: 4 }], next: null },
  };
  const seen = [];
  const fetchFn = async (url, init) => {
    seen.push({ url, auth: init.headers.Authorization });
    const page = pages[url];
    return {
      ok: Boolean(page),
      status: page ? 200 : 404,
      json: async () => page.items,
      headers: { get: () => (page.next ? `<${page.next}>; rel="next", <${api}/x?page=1>; rel="first"` : null) },
    };
  };
  const all = await fetchAllComments({ repository: "o/r", number: 7, token: "t0ken", api, fetchFn });
  assert.deepEqual(all.map((c) => c.id), [1, 2, 3, 4]);
  assert.equal(seen.length, 3);
  assert.ok(seen.every((s) => s.auth === "Bearer t0ken"));

  const elsewhere = async () => ({ ok: true, status: 200, json: async () => [], headers: { get: () => '<https://evil.example/steal>; rel="next"' } });
  await assert.rejects(fetchAllComments({ repository: "o/r", number: 7, token: "t0ken", api, fetchFn: elsewhere }), /another address/);
  const refused = async () => ({ ok: false, status: 403, json: async () => ({}), headers: { get: () => null } });
  await assert.rejects(fetchAllComments({ repository: "o/r", number: 7, token: "t", api, fetchFn: refused }), /403/);
  await assert.rejects(fetchAllComments({ repository: "o/r; rm -rf", number: 7, token: "t", api, fetchFn }), /Unknown repository/);
  assert.equal(nextLink('<https://a/b?page=2>; rel="next"'), "https://a/b?page=2");
  assert.equal(nextLink(null), null);
});

// ── posting from a reviewer's computer ─────────────────────────────────────

test("a reviewer's comment holds only their own GitHub ticks, and updates in place", () => {
  const repo = projectWithBranch();
  const [first, second] = repo.blocks;
  const reviews = { v: 1, blocks: {} };
  applyAction(reviews, first, { type: "tick", seconds: 30 }, 1000, { login: "ada-gh" });
  applyAction(reviews, second, { type: "tick", reviewer: "Typed Name", seconds: 30 }, 1000); // typed: not included
  assert.deepEqual(Object.keys(ownSignoffs(reviews, repo.view, "ada-gh")), [first.id]);

  // A fake `gh` that remembers what it was asked.
  const fakeGh = (existing) => {
    const calls = [];
    const run = (root, args, input) => {
      calls.push({ args, input });
      if (args[0] === "api" && args.includes("--paginate")) return JSON.stringify([existing]);
      return "{}";
    };
    return { run, calls };
  };

  // No earlier comment: one is created, with the text sent as JSON on standard input.
  const fresh = fakeGh([comment("grace", `${MARKER}\n{}\n-->`, { id: 5 })]);
  const created = postSignoffComment(repo.dir, { number: 7, login: "ada-gh", view: repo.view, reviews, run: fresh.run });
  assert.equal(created.action, "created");
  assert.deepEqual({ count: created.count, total: created.total }, { count: 1, total: 2 });
  const post = fresh.calls.at(-1);
  assert.deepEqual(post.args, ["api", "-X", "POST", "repos/{owner}/{repo}/issues/7/comments", "--input", "-"]);
  const sent = JSON.parse(post.input).body;
  assert.deepEqual(Object.keys(parseComment(sent).blocks), [first.id]);
  assert.ok(!sent.includes("Typed Name"));
  // The new comment is counted straight away, as ada-gh's.
  assert.equal(signoffsFromComments(created.comments, repo.view).blocks[first.id].ticked.login, "ada-gh");

  // An earlier comment by the same reviewer is updated; grace's comment is never touched.
  const again = fakeGh([comment("grace", `${MARKER}\n{}\n-->`, { id: 5 }), comment("ada-gh", `${MARKER}\n{}\n-->`, { id: 9 })]);
  assert.equal(postSignoffComment(repo.dir, { number: 7, login: "ada-gh", view: repo.view, reviews, run: again.run }).action, "updated");
  assert.deepEqual(again.calls.at(-1).args, ["api", "-X", "PATCH", "repos/{owner}/{repo}/issues/comments/9", "--input", "-"]);

  // Nothing signed off and nothing posted before: nothing is posted now.
  const quiet = fakeGh([]);
  assert.equal(postSignoffComment(repo.dir, { number: 7, login: "grace", view: repo.view, reviews, run: quiet.run }).action, "none");
  assert.equal(quiet.calls.length, 1, "only the list of comments was read");

  // The pull request is found from the branch name, without "origin/".
  const prs = [];
  const prRun = (root, args) => (prs.push(args), JSON.stringify([{ number: 12, author: { login: "h1rn" } }]));
  assert.deepEqual(findPullRequest(repo.dir, "origin/add-discount-codes", prRun), { number: 12, author: "h1rn" });
  assert.deepEqual(prs[0], ["pr", "list", "--head", "add-discount-codes", "--state", "open", "--json", "number,author"]);
  assert.equal(findPullRequest(repo.dir, "nothing-here", () => "[]"), null);
});

test("the demo reset deletes every sign-off comment and nothing else", () => {
  const calls = [];
  const run = (root, args) => {
    calls.push(args);
    if (args.includes("--paginate")) {
      return JSON.stringify([
        [comment("ada-gh", `${MARKER}\n{}\n-->`, { id: 11 }), comment("grace", "Nice work, merging soon", { id: 12 })],
        [comment("grace", `old text\n${MARKER}\n{"v":1}\n-->`, { id: 13 }), { id: "x", user: {}, body: MARKER }],
      ]);
    }
    return "";
  };
  assert.equal(deleteSignoffComments(process.cwd(), 1, run), 2);
  const deletes = calls.filter((a) => a.includes("DELETE"));
  assert.deepEqual(deletes, [
    ["api", "-X", "DELETE", "repos/{owner}/{repo}/issues/comments/11"],
    ["api", "-X", "DELETE", "repos/{owner}/{repo}/issues/comments/13"],
  ]);
  assert.throws(() => deleteSignoffComments(process.cwd(), 0, run), /Unknown pull request/);
});
