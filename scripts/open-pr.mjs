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
const page = (error = "") => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Open a review · Light Review</title><link rel="stylesheet" href="/launch.css"><link rel="icon" href="/favicon.svg" type="image/svg+xml"><main><p class="brand"><span class="wordmark" aria-hidden="true"><span>[</span>LR<span>]</span></span><span>Light Review</span></p><section><p class="eyebrow">Open a review</p><h1>Start with a pull request.</h1><p class="intro">Paste its GitHub link. Light Review opens the change on this computer, with the lines AI wrote and any review records already shared.</p><form method="post" action="/open"><label for="pr">Pull request URL</label><div class="row"><input id="pr" name="pr" type="url" required autofocus value="${example}" placeholder="https://github.com/owner/repo/pull/123"><button>Open review <span aria-hidden="true">→</span></button></div>${error ? `<p class="error" role="alert">${escapeHtml(error)}</p>` : ""}</form><ol class="steps" aria-label="What happens next"><li><b>01</b><span>Fetches the pull request</span></li><li><b>02</b><span>Loads which lines AI wrote</span></li><li><b>03</b><span>Opens the review here</span></li></ol><p class="foot">Your GitHub CLI must be signed in for private repositories. Reviews made here stay on this computer.</p></section></main></html>`;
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
