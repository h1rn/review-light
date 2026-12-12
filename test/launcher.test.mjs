import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { git } from "../src/lib/git.mjs";
import { findDemo, launchDemo, openBrowser } from "../scripts/open-demo.mjs";

process.env.REVIEW_LIGHT_STATUS = "off";
process.env.REVIEW_LIGHT_LOGIN = "";
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "review-light-launcher-"));
after(() => fs.rmSync(temporary, { recursive: true, force: true, maxRetries: 3 }));

function fixture(name, sibling = false) {
  const project = path.join(temporary, name, "tool with spaces");
  const root = sibling ? path.join(temporary, name, "review-light-demo") : path.join(project, "demo", "repo");
  fs.mkdirSync(project, { recursive: true });
  fs.mkdirSync(root, { recursive: true });
  const g = (...args) => git(root, args);
  g("init", "-q", "-b", "main");
  g("config", "user.name", "Test");
  g("config", "user.email", "test@example.com");
  g("config", "commit.gpgsign", "false");
  g("remote", "add", "origin", "https://github.com/h1rn/review-light-demo.git");
  fs.writeFileSync(path.join(root, "code.txt"), "original line\n");
  g("add", "."); g("commit", "-qm", "baseline");
  g("update-ref", "refs/remotes/origin/demo-baseline", "HEAD");
  fs.appendFileSync(path.join(root, "code.txt"), "added line\n");
  g("commit", "-qam", "change");
  g("update-ref", "refs/remotes/origin/demo-recording-2", "HEAD");
  return { project, root, g };
}

test("launcher finds nested and sibling demo clones, even after main contains the change", () => {
  for (const sibling of [false, true]) {
    const f = fixture(`location-${sibling}`, sibling);
    assert.deepEqual(findDemo(f.project), { root: f.root, base: "origin/demo-baseline", head: "origin/demo-recording-2" });
  }
});

test("launcher explains missing clones and branches and refuses unrelated repositories", () => {
  assert.throws(() => findDemo(path.join(temporary, "missing")), /Demo project not found/);
  const f = fixture("invalid");
  f.g("update-ref", "-d", "refs/remotes/origin/demo-baseline");
  assert.throws(() => findDemo(f.project), /git fetch origin/);
  f.g("remote", "set-url", "origin", "https://github.com/example/other.git");
  assert.throws(() => findDemo(f.project), /Demo project not found/);
});

test("launch opens a working local page on a free port and tolerates browser failure", async () => {
  const f = fixture("launch");
  let opened;
  const first = await launchDemo(f.project, async url => { opened = url; });
  let second;
  try {
    assert.equal(opened, first.url);
    const data = await (await fetch(`${opened}api/view`)).json();
    assert.equal(data.summary.added, 1);
    second = await launchDemo(f.project, async () => { throw new Error("no browser"); });
    assert.notEqual(first.url, second.url);
    assert.equal((await fetch(second.url)).status, 200);
  } finally {
    await Promise.all([first, second].filter(Boolean).map(({server}) => new Promise(resolve => {
      server.closeAllConnections(); server.close(resolve);
    })));
  }
});

test("browser launcher rejects nonlocal and malformed addresses", async () => {
  await assert.rejects(openBrowser("https://example.com/"), /Only a local/);
  await assert.rejects(openBrowser("http://127.0.0.1:1234/;command"), /Only a local/);
});
