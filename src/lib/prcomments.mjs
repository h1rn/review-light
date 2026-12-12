import { execFileSync } from "node:child_process";
import { isLogin } from "./identity.mjs";
import { expectedSeconds } from "./reviews.mjs";

/**
 * Sign-offs that GitHub vouches for.
 *
 * Each reviewer's own GitHub account posts one comment per pull request that
 * lists the blocks they signed off. GitHub guarantees who wrote a comment, so
 * the count trusts only the comment's author (`user.login` from GitHub's
 * API), never a name written inside it. The comment holds block ids, numbers
 * and the head commit: never code, comment text or anyone's name.
 */

export const MARKER = "<!-- review-light:signoffs:v1";
const END = "-->";
/** Markers larger than this are ignored. */
export const MAX_MARKER_BYTES = 64 * 1024;
export const VERIFIED_NOTE = "Only sign-offs posted from reviewers' own GitHub accounts are counted.";

const BLOCK_ID = /^[0-9a-f]{16}(?:-\d{1,4})?$/;
const COMMIT = /^[0-9a-f]{7,64}$/;
const MAX_SECONDS = 86400;

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const allBlocks = (view) => view.files.flatMap((f) => f.blocks);

// ── the comment itself ─────────────────────────────────────────────────────

/** The text of one reviewer's comment. `blocks` maps block id -> { seconds, at, fast }. */
export function formatComment({ login, head, blocks, totalBlocks }) {
  const clean = {};
  for (const id of Object.keys(blocks).filter((id) => BLOCK_ID.test(id)).sort()) {
    const b = blocks[id];
    clean[id] = { seconds: Number(b.seconds) || 0, at: Number(b.at) || 0, fast: b.fast === true };
  }
  const count = Object.keys(clean).length;
  return [
    `**review-light**: @${login} signed off ${count} of ${plural(totalBlocks, "AI-written block")} in this pull request.`,
    "",
    MARKER,
    JSON.stringify({ v: 1, head, blocks: clean }),
    END,
    "",
  ].join("\n");
}

/**
 * Read the sign-offs out of a comment's text.
 * Returns { v, head, blocks } or null for anything missing, malformed or too
 * large. Never throws.
 */
export function parseComment(body) {
  try {
    if (typeof body !== "string") return null;
    const start = body.indexOf(MARKER);
    if (start === -1) return null;
    const end = body.indexOf(END, start + MARKER.length);
    if (end === -1) return null;
    const raw = body.slice(start + MARKER.length, end);
    if (Buffer.byteLength(raw, "utf8") > MAX_MARKER_BYTES) return null;

    const data = JSON.parse(raw);
    if (!data || typeof data !== "object" || Array.isArray(data) || data.v !== 1) return null;
    if (typeof data.head !== "string" || !COMMIT.test(data.head)) return null;
    if (!data.blocks || typeof data.blocks !== "object" || Array.isArray(data.blocks)) return null;

    const blocks = {};
    for (const [id, b] of Object.entries(data.blocks)) {
      if (!BLOCK_ID.test(id) || !b || typeof b !== "object" || Array.isArray(b)) return null;
      const { seconds, at, fast } = b;
      if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0 || seconds > MAX_SECONDS) return null;
      if (typeof at !== "number" || !Number.isFinite(at) || at < 0) return null;
      if (typeof fast !== "boolean") return null;
      blocks[id] = { seconds, at, fast };
    }
    return { v: 1, head: data.head, blocks };
  } catch {
    return null;
  }
}

// ── counting ───────────────────────────────────────────────────────────────

/**
 * Turn the pull request's comments into the same shape as reviews.json, so
 * the existing summary code can count them. Only comments written by a
 * GitHub user account (not a bot or app) with a valid marker are used, and
 * the reviewer is always the comment's author. Blocks that are no longer part
 * of the change are ignored. "Quick" is worked out again from the seconds.
 */
export function signoffsFromComments(comments, view) {
  const blocks = new Map(allBlocks(view).map((b) => [b.id, b]));
  const out = { v: 1, blocks: {} };
  for (const comment of Array.isArray(comments) ? comments : []) {
    const login = comment?.user?.login;
    if (comment?.user?.type !== "User" || !isLogin(login)) continue;
    const parsed = parseComment(comment.body);
    if (!parsed) continue;
    for (const [id, s] of Object.entries(parsed.blocks)) {
      const block = blocks.get(id);
      if (!block) continue;
      if (out.blocks[id] && out.blocks[id].ticked.at >= s.at) continue; // keep the newest sign-off
      out.blocks[id] = {
        ticked: { reviewer: login, login, verified: true, at: s.at, seconds: s.seconds, fast: s.seconds < expectedSeconds(block.lines) },
        tickChanged: s.at,
        comments: [],
        lines: block.lines,
        file: block.file,
      };
    }
  }
  return out;
}

/** This reviewer's own GitHub-login ticks on the blocks of this change. */
export function ownSignoffs(reviews, view, login) {
  const blocks = {};
  for (const block of allBlocks(view)) {
    const t = reviews?.blocks?.[block.id]?.ticked;
    if (t && t.verified === true && t.login === login) blocks[block.id] = { seconds: t.seconds, at: t.at, fast: t.fast };
  }
  return blocks;
}

// ── reading comments inside GitHub Actions ─────────────────────────────────

/** The URL marked rel="next" in a GitHub Link header, or null. */
export function nextLink(header) {
  if (typeof header !== "string") return null;
  for (const part of header.split(",")) {
    const m = /<([^>]+)>\s*;\s*rel="?next"?/.exec(part);
    if (m) return m[1];
  }
  return null;
}

/**
 * All comments on a pull request, through GitHub's REST API, 100 per page,
 * following the Link header. `fetchFn` can be replaced in tests.
 */
export async function fetchAllComments({ repository, number, token, api = "https://api.github.com", fetchFn = globalThis.fetch, maxPages = 100 }) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(String(repository))) throw new Error("Unknown repository.");
  if (!/^\d+$/.test(String(number))) throw new Error("Unknown pull request number.");
  const origin = new URL(api).origin;
  let url = `${api.replace(/\/$/, "")}/repos/${repository}/issues/${number}/comments?per_page=100`;
  const all = [];
  for (let page = 0; url; page++) {
    if (page >= maxPages) throw new Error("Too many pages of comments.");
    // Never send the token anywhere but GitHub's API.
    if (new URL(url).origin !== origin) throw new Error("GitHub pointed to another address for the next page.");
    const res = await fetchFn(url, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "User-Agent": "review-light" },
    });
    if (!res.ok) throw new Error(`GitHub answered ${res.status} when listing the pull request's comments.`);
    const items = await res.json();
    if (!Array.isArray(items)) throw new Error("GitHub's answer was not a list of comments.");
    all.push(...items);
    url = nextLink(res.headers.get("link"));
  }
  return all;
}

// ── posting from a reviewer's computer ─────────────────────────────────────

/**
 * Run the GitHub command-line tool. `{owner}/{repo}` in an address is filled
 * in by `gh` from the project's remote. review-light never sees a token.
 */
export function runGh(root, args, input) {
  return execFileSync("gh", args, {
    cwd: root,
    input,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
    timeout: 30_000,
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  });
}

/** The open pull request for a branch, as { number, author }, or null. */
export function findPullRequest(root, head, run = runGh) {
  const branch = String(head).replace(/^origin\//, "");
  const list = JSON.parse(run(root, ["pr", "list", "--head", branch, "--state", "open", "--json", "number,author"]));
  if (!Array.isArray(list) || list.length === 0 || !Number.isInteger(list[0]?.number)) return null;
  return { number: list[0].number, author: list[0].author?.login ?? null };
}

/** Every comment on a pull request, through `gh`. */
export function listComments(root, number, run = runGh) {
  const pages = JSON.parse(run(root, ["api", "--paginate", "--slurp", `repos/{owner}/{repo}/issues/${number}/comments`]));
  return Array.isArray(pages) ? pages.flat() : [];
}

/**
 * For the demo reset (scripts/reset-demo.mjs, task P1): delete every comment
 * on the pull request that holds a sign-off marker, whoever posted it. Only a
 * login that may delete other people's comments, such as the repository
 * owner's, can remove them all. Returns how many were deleted.
 */
export function deleteSignoffComments(root, number, run = runGh) {
  if (!Number.isInteger(number) || number <= 0) throw new Error("Unknown pull request number.");
  let deleted = 0;
  for (const c of listComments(root, number, run)) {
    if (!Number.isInteger(c?.id) || typeof c.body !== "string" || !c.body.includes(MARKER)) continue;
    run(root, ["api", "-X", "DELETE", `repos/{owner}/{repo}/issues/comments/${c.id}`]);
    deleted++;
  }
  return deleted;
}

/**
 * Post or update this reviewer's comment on the pull request. Only their own
 * GitHub-login ticks are included. Their earlier comment is updated; nobody
 * else's is touched. Nothing is posted if they have no sign-offs and no
 * earlier comment.
 * Returns { action: "created" | "updated" | "none", count, total, comments },
 * where `comments` already includes the new text.
 */
export function postSignoffComment(root, { number, login, view, reviews, run = runGh }) {
  if (!Number.isInteger(number) || number <= 0) throw new Error("Unknown pull request number.");
  if (!isLogin(login)) throw new Error("No GitHub login.");
  const blocks = ownSignoffs(reviews, view, login);
  const count = Object.keys(blocks).length;
  const total = allBlocks(view).length;
  const comments = listComments(root, number, run);
  const mine = comments.find(
    (c) => c?.user?.login === login && Number.isInteger(c?.id) && typeof c.body === "string" && c.body.includes(MARKER)
  );
  if (!mine && count === 0) return { action: "none", count, total, comments };

  const body = formatComment({ login, head: view.head, blocks, totalBlocks: total });
  // The text goes to gh as JSON on standard input, so nothing needs quoting.
  const input = JSON.stringify({ body });
  if (mine) run(root, ["api", "-X", "PATCH", `repos/{owner}/{repo}/issues/comments/${mine.id}`, "--input", "-"], input);
  else run(root, ["api", "-X", "POST", `repos/{owner}/{repo}/issues/${number}/comments`, "--input", "-"], input);

  const updated = mine
    ? comments.map((c) => (c === mine ? { ...c, body } : c))
    : [...comments, { user: { login, type: "User" }, body }];
  return { action: mine ? "updated" : "created", count, total, comments: updated };
}
