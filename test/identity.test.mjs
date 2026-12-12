import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { githubLogin, isLogin } from "../src/lib/identity.mjs";

const IDENTITY = pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "lib", "identity.mjs")).href;

const tempDirs = [];
after(() => {
  for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
});

test("only plain GitHub logins are accepted", () => {
  for (const good of ["ada", "Ada-Lovelace", "h1rn", "a".repeat(39)]) assert.ok(isLogin(good), good);
  for (const bad of ["", "-ada", "ada smith", "ada\nmallory", "<b>ada</b>", "a".repeat(40), null, 42]) {
    assert.ok(!isLogin(bad), String(bad));
  }
});

test("the test-only login setting is used as given, and checked", () => {
  const before = process.env.REVIEW_LIGHT_LOGIN;
  try {
    process.env.REVIEW_LIGHT_LOGIN = "ada-gh";
    assert.equal(githubLogin(process.cwd()), "ada-gh");
    process.env.REVIEW_LIGHT_LOGIN = "";
    assert.equal(githubLogin(process.cwd()), null, "empty means not signed in");
    process.env.REVIEW_LIGHT_LOGIN = "not a login!";
    assert.equal(githubLogin(process.cwd()), null);
  } finally {
    if (before === undefined) delete process.env.REVIEW_LIGHT_LOGIN;
    else process.env.REVIEW_LIGHT_LOGIN = before;
  }
});

test("without the GitHub command-line tool, there is no login and nothing breaks", () => {
  // Run in a separate process whose search path is an empty folder, so `gh`
  // cannot be found even on a computer that has it. GitHub is never contacted.
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), "review-light-nogh-"));
  tempDirs.push(empty);
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !["PATH", "REVIEW_LIGHT_LOGIN"].includes(key.toUpperCase()))
  );
  env.PATH = empty;
  const script = `import(${JSON.stringify(IDENTITY)}).then((m) => console.log(JSON.stringify(m.githubLogin(process.cwd()))))`;
  const run = spawnSync(process.execPath, ["-e", script], { cwd: empty, env, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout.trim(), "null");
});
