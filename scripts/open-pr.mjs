import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { git, tryGit } from "../src/lib/git.mjs";
import { buildView } from "../src/lib/view.mjs";
import { startServer } from "../src/server.mjs";
import { manageDemoSession } from "./demo-session.mjs";

const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cache = path.join(project, ".review-light-cache");
const example = "https://github.com/h1rn/review-light-demo/pull/2";

export function parsePrUrl(value) {
  let url;
  try { url = new URL(value.trim()); } catch { throw new Error("Paste a GitHub pull request URL."); }
  const match = /^\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/(\d+)\/?$/.exec(url.pathname);
  if (url.protocol !== "https:" || url.hostname !== "github.com" || url.port || url.username || url.password || url.search || url.hash || !match) {
    throw new Error("Use a link like https://github.com/owner/repo/pull/123.");
  }
  return { owner: match[1], repo: match[2], number: Number(match[3]), url: url.href };
}

function command(program, args, cwd = project) {
  try { return execFileSync(program, args, { cwd, encoding: "utf8", windowsHide: true, timeout: 60000, maxBuffer: 1024 * 1024 }).trim(); }
  catch (error) { throw new Error(`${program} could not prepare this pull request. Check your GitHub access and internet connection. ${String(error.stderr ?? "").trim().slice(0, 180)}`); }
}

export function preparePr(input, folder = cache) {
  const pr = parsePrUrl(input);
  const info = JSON.parse(command("gh", ["pr", "view", pr.url, "--json", "number,baseRefName,baseRefOid,headRefOid"]));
  if (info.number !== pr.number || !/^[0-9a-f]{40}$/.test(info.headRefOid) || !/^[0-9a-f]{40}$/.test(info.baseRefOid)) throw new Error("GitHub returned incomplete pull request details.");
  const root = path.join(folder, pr.owner, pr.repo);
  fs.mkdirSync(path.dirname(root), { recursive: true });
  if (!fs.existsSync(root)) command("gh", ["repo", "clone", `${pr.owner}/${pr.repo}`, root, "--", "--quiet"]);
  const remote = tryGit(root, ["remote", "get-url", "origin"]) ?? "";
  if (!new RegExp(`github\\.com[:/]${pr.owner}/${pr.repo}(?:\\.git)?/?$`, "i").test(remote)) throw new Error("The local repository does not match that GitHub link.");
  const base = `refs/review-light/launch/${pr.number}/base`;
  const head = `refs/review-light/launch/${pr.number}/head`;
  git(root, ["fetch", "--no-tags", "origin", `+${info.baseRefOid}:${base}`, `+refs/pull/${pr.number}/head:${head}`]);
  if (tryGit(root, ["rev-parse", head]) !== info.headRefOid) throw new Error("The pull request changed while loading. Try again.");
  for (const ref of ["refs/notes/review-light", "refs/review-light/signoffs"]) {
    if (tryGit(root, ["ls-remote", "--exit-code", "origin", ref])) git(root, ["fetch", "--no-tags", "origin", `+${ref}:${ref}`]);
  }
  // A PR without recorder notes still opens and clearly shows its origin as unknown.
  buildView(root, base, head);
  return { root, base, head, displayRange: { base: info.baseRefName, head: `PR #${pr.number}` } };
}

const escapeHtml = text => String(text).replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
// The preview card is illustrative markup only (aria-hidden). It must never show the demo's real code.
const icon = d => `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${d}"/></svg>`;
const page = (error = "") => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Open a review · Light Review</title><link rel="stylesheet" href="/launch.css"><link rel="icon" href="/favicon.svg" type="image/svg+xml">
<main>
<header class="top"><p class="brand"><svg class="logo-mark" viewBox="0 0 32 32" aria-hidden="true"><defs><linearGradient id="lr-grad" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#b5b3f4"/><stop offset="1" stop-color="#67e8f9"/></linearGradient></defs><rect x=".75" y=".75" width="30.5" height="30.5" rx="7" fill="#0d0d11" stroke="url(#lr-grad)" stroke-opacity=".55"/><path d="M8.5 9H6v14h2.5m15-14H26v14h-2.5" fill="none" stroke="url(#lr-grad)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M11 11v10h4.2m2.6 0V11h2.6a2.5 2.5 0 0 1 0 5h-2.6m1.9 0 3.1 5" fill="none" stroke="#f1f1f4" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><circle cx="27" cy="5" r="3.4" fill="#facc15" stroke="#08080a" stroke-width="1.6"/></svg><span class="brand-text"><strong>Light Review</strong><small><b>&lt;/&gt;</b> AI code review</small></span></p><p class="local"><i></i>Running on this computer</p></header>
<div class="hero">
<section class="start">
<p class="eyebrow"><span>[</span> Open a review</p>
<h1>Start with a pull request.</h1>
<p class="intro">Paste its GitHub link. Light Review opens the change on this computer, with the lines AI wrote and any review records already shared.</p>
<form method="post" action="/open"><label for="pr">Pull request URL</label><div class="row"><input id="pr" name="pr" type="url" required autofocus value="${example}" placeholder="https://github.com/owner/repo/pull/123"><button>Open review <span aria-hidden="true">→</span></button></div>${error ? `<p class="error" role="alert">${escapeHtml(error)}</p>` : ""}</form>
<ul class="badges" aria-label="How it handles your code"><li>No cloud server</li><li>Never reads AI chats</li><li>Stores fingerprints, not code</li></ul>
</section>
<figure class="preview" aria-hidden="true">
<div class="pv-head"><span class="pv-icon">py</span><span class="pv-name"><b>cart.py</b><small>shop/cart.py</small></span><span class="chip accent">AI · 5 lines</span><span class="chip pending">1 to review</span></div>
<div class="pv-code">
<div class="pv-block read"><p class="pv-bh"><span class="tag">Read</span><span>3 lines · h1rn · 41s</span></p>
<p class="ln"><i>12</i><i>+</i><code><em class="k">def</em> <em class="c">subtotal</em>(items):</code></p>
<p class="ln"><i>13</i><i>+</i><code>    <em class="k">return</em> <em class="c">sum</em>(i.price <em class="k">*</em> i.qty</code></p>
<p class="ln"><i>14</i><i>+</i><code>               <em class="k">for</em> i <em class="k">in</em> items)</code></p></div>
<p class="ln plain"><i>15</i><i></i><code></code></p>
<div class="pv-block"><p class="pv-bh"><span class="tag">Needs review</span><span>2 lines · Claude Code</span></p>
<p class="ln"><i>16</i><i>+</i><code><em class="k">def</em> <em class="c">with_tax</em>(total, rate):</code></p>
<p class="ln"><i>17</i><i>+</i><code>    <em class="k">return</em> <em class="c">round</em>(total <em class="k">*</em> (<em class="n">1</em> <em class="k">+</em> rate), <em class="n">2</em>)</code></p></div>
</div>
<figcaption class="pv-status"><i></i><b>review-light</b><span>2 AI-written lines have not been reviewed.</span></figcaption>
</figure>
</div>
<ol class="steps" aria-label="What happens next">
<li>${icon("M12 3v12m0 0-5-5m5 5 5-5M4 21h16")}<b>01</b><strong>Fetch</strong><span>The pull request and its commits, through your GitHub CLI</span></li>
<li>${icon("m8 6-6 6 6 6m8-12 6 6-6 6m-2-15-4 18")}<b>02</b><strong>Label</strong><span>Each added line: written by AI, or not</span></li>
<li>${icon("M3 12a9 9 0 1 0 18 0 9 9 0 0 0-18 0m5 0 3 3 5-6")}<b>03</b><strong>Review</strong><span>Block by block, with your GitHub name on each sign-off</span></li>
</ol>
<p class="foot">Your GitHub CLI must be signed in for private repositories. Reviews made here stay on this computer until you share them.</p>
</main></html>`;
const assets = {
  "/launch.css": [path.join(project, "scripts", "launch.css"), "text/css; charset=utf-8"],
  "/favicon.svg": [path.join(project, "src", "web", "favicon.svg"), "image/svg+xml"],
  ...Object.fromEntries(["Regular", "Medium", "SemiBold"].map(w => [`/fonts/IBMPlexMono-${w}.woff2`, [path.join(project, "src", "web", "fonts", `IBMPlexMono-${w}.woff2`), "font/woff2"]])),
};

export function createPortal({ prepare = preparePr, start = startServer } = {}) {
  const reviews = new Map();
  const server = http.createServer(async (req, res) => {
    const send = (status, type, body, headers = {}) => { res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; style-src 'self'; font-src 'self'; img-src 'self'; form-action 'self' http://127.0.0.1:*; frame-ancestors 'none'", ...headers }); res.end(body); };
    if (!/^127\.0\.0\.1(?::\d+)?$|^localhost(?::\d+)?$/.test(req.headers.host ?? "")) return send(403, "text/plain", "Local only");
    if (req.method === "GET" && req.url === "/") return send(200, "text/html; charset=utf-8", page());
    if (req.method === "GET" && Object.hasOwn(assets, req.url)) return send(200, assets[req.url][1], fs.readFileSync(assets[req.url][0]));
    if (req.method !== "POST" || req.url !== "/open") return send(404, "text/plain", "Not found");
    const expectedOrigin = `http://${req.headers.host}`;
    if (req.headers.origin !== expectedOrigin || !String(req.headers["content-type"] ?? "").startsWith("application/x-www-form-urlencoded")) return send(403, "text/plain", "Invalid form origin");
    let body = "";
    for await (const chunk of req) { body += chunk; if (body.length > 4096) return send(413, "text/plain", "Too large"); }
    try {
      const input = new URLSearchParams(body).get("pr") ?? "";
      const pr = parsePrUrl(input);
      let review = reviews.get(pr.url);
      if (!review) {
        const range = await prepare(pr.url);
        review = await start({ ...range, port: 0 });
        reviews.set(pr.url, review);
      }
      return send(303, "text/plain", "Opening review", { Location: review.url });
    } catch (error) { return send(400, "text/html; charset=utf-8", page(error.message)); }
  });
  const close = server.close.bind(server);
  server.close = callback => { for (const review of reviews.values()) { review.server.closeAllConnections(); review.server.close(); } return close(callback); };
  return server;
}

export async function launchPortal(_projectDir = project, open = async () => {}) {
  const server = createPortal();
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const url = `http://127.0.0.1:${server.address().port}/`;
  await open(url);
  return { server, url };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  manageDemoSession(project, process.argv.includes("--stop") ? "stop" : "open", undefined, launchPortal, "pr")
    .catch(error => { console.error(error.message); process.exitCode = 1; });
}
