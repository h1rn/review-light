import assert from "node:assert/strict";
import { test } from "node:test";
import { createPortal, parsePrUrl } from "../scripts/open-pr.mjs";

test("PR links must be exact GitHub HTTPS pull request URLs", () => {
  assert.deepEqual(parsePrUrl("https://github.com/acme/shop/pull/12"), {
    owner: "acme", repo: "shop", number: 12, url: "https://github.com/acme/shop/pull/12",
  });
  for (const value of ["http://github.com/acme/shop/pull/12", "https://github.com.evil.test/acme/shop/pull/12", "https://github.com/acme/shop/pull/12?x=1", "https://github.com/acme/shop/issues/12", "https://github.com/acme/shop/pull/12#comment", "https://evil.test/"]) {
    assert.throws(() => parsePrUrl(value));
  }
});

test("local form opens a review and blocks foreign origins", async () => {
  let prepared = 0;
  let reviewStarts = 0;
  let reviewCloses = 0;
  const reviewServer = { closeAllConnections() {}, close() { reviewCloses++; } };
  const portal = createPortal({
    prepare: async () => { prepared++; return { root: "test", base: "a", head: "b" }; },
    start: async () => { reviewStarts++; return { url: "http://127.0.0.1:4567/", server: reviewServer }; },
  });
  await new Promise(resolve => portal.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${portal.address().port}`;
  try {
    const home = await fetch(base);
    assert.equal(home.status, 200);
    const html = await home.text();
    assert.match(html, /Start with a pull request/);
    assert.doesNotMatch(html, /<input id="pr"[^>]* value=/, "the link box starts empty");
    for (const [asset, type] of [["/launch.css", "text/css"], ["/fonts/IBMPlexMono-Medium.woff2", "font/woff2"], ["/favicon.svg", "image/svg+xml"]]) {
      const res = await fetch(base + asset);
      assert.equal(res.status, 200, asset);
      assert.ok(res.headers.get("content-type").startsWith(type), asset);
    }
    assert.equal((await fetch(base + "/fonts/../package.json")).status, 404);
    const post = (origin, body) => fetch(`${base}/open`, { method: "POST", redirect: "manual", headers: { Origin: origin, "Content-Type": "application/x-www-form-urlencoded" }, body });
    assert.equal((await post("https://evil.test", "pr=https%3A%2F%2Fgithub.com%2Facme%2Fshop%2Fpull%2F12")).status, 403);
    assert.equal((await post(base, "pr=https%3A%2F%2Fevil.test%2F")).status, 400);
    assert.equal(prepared, 0);
    const input = "pr=https%3A%2F%2Fgithub.com%2Facme%2Fshop%2Fpull%2F12";
    const first = await post(base, input);
    assert.equal(first.status, 303);
    assert.equal(first.headers.get("location"), "http://127.0.0.1:4567/");
    assert.equal((await post(base, input)).status, 303);
    assert.equal(prepared, 1);
    assert.equal(reviewStarts, 1);
  } finally { await new Promise(resolve => portal.close(resolve)); }
  assert.equal(reviewCloses, 1);
});

test("the Share box turns on sharing for that review; unticked, reviews stay local", async () => {
  const starts = [];
  const shared = [];
  const reviewServer = { closeAllConnections() {}, close() {} };
  const portal = createPortal({
    prepare: async () => ({ root: "test", base: "a", head: "b" }),
    start: async options => { starts.push(options); return { url: `http://127.0.0.1:${4600 + starts.length}/`, server: reviewServer }; },
    sharer: range => { shared.push(range); return () => {}; },
  });
  await new Promise(resolve => portal.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${portal.address().port}`;
  const post = body => fetch(`${base}/open`, { method: "POST", redirect: "manual", headers: { Origin: base, "Content-Type": "application/x-www-form-urlencoded" }, body });
  const link = "pr=https%3A%2F%2Fgithub.com%2Facme%2Fshop%2Fpull%2F12";
  try {
    assert.match(await (await fetch(base)).text(), /name="share" value="1"/);
    assert.equal((await post(link)).status, 303);
    assert.equal(starts[0].onChange, undefined, "unticked: nothing is shared");
    assert.equal(shared.length, 0);
    const sharedOpen = await post(`${link}&share=1`);
    assert.equal(sharedOpen.status, 303);
    assert.equal(typeof starts[1].onChange, "function", "ticked: each sign-off is shared");
    assert.deepEqual(shared, [{ root: "test", base: "a", head: "b" }]);
    assert.notEqual(sharedOpen.headers.get("location"), "http://127.0.0.1:4601/", "a shared review gets its own page");
    assert.equal((await post(`${link}&share=1`)).headers.get("location"), sharedOpen.headers.get("location"));
    assert.equal(starts.length, 2);
  } finally { await new Promise(resolve => portal.close(resolve)); }
});
