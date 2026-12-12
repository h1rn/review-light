import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gitDir } from "./lib/git.mjs";
import { githubLogin } from "./lib/identity.mjs";
import {
  applyAction, blockStatus, expectedSeconds, MAX_EXPECTED_SECONDS, ReviewError, saveReviews, SECONDS_PER_LINE,
} from "./lib/reviews.mjs";
import { loadAllReviews } from "./lib/signoffs.mjs";
import { summarize } from "./lib/summary.mjs";
import { buildView } from "./lib/view.mjs";

const WEB_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "web");
const STATIC = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  "/style.css": ["style.css", "text/css; charset=utf-8"],
  "/favicon.svg": ["favicon.svg", "image/svg+xml"],
  "/fonts/IBMPlexMono-Regular.woff2": ["fonts/IBMPlexMono-Regular.woff2", "font/woff2"],
  "/fonts/IBMPlexMono-Medium.woff2": ["fonts/IBMPlexMono-Medium.woff2", "font/woff2"],
  "/fonts/IBMPlexMono-SemiBold.woff2": ["fonts/IBMPlexMono-SemiBold.woff2", "font/woff2"],
};
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
const MAX_BODY = 64 * 1024;

/**
 * The review page's server. It listens on this computer only, serves the page,
 * and keeps sign-offs in the project's own .git folder. It talks to nothing else.
 *
 * `identity` is { login } when the reviewer's GitHub login is known. Every
 * sign-off then carries that login, whatever name the page sends.
 */
export function createApp({ root, base, head, displayRange, onChange, identity = null }) {
  const gitDirPath = gitDir(root);

  const payload = () => {
    const view = buildView(root, base, head);
    const reviews = loadAllReviews(root);
    const records = {};
    for (const file of view.files) {
      for (const block of file.blocks) {
        const record = reviews.blocks[block.id] ?? { ticked: null, comments: [] };
        records[block.id] = { ...record, status: blockStatus(record), expectedSeconds: expectedSeconds(block.lines) };
      }
    }
    return {
      project: path.basename(root),
      range: displayRange ?? { base, head },
      view,
      reviews: records,
      summary: summarize(view, reviews),
      thresholds: { secondsPerLine: SECONDS_PER_LINE, maxExpectedSeconds: MAX_EXPECTED_SECONDS },
      identity,
    };
  };

  const review = (body) => {
    const view = buildView(root, base, head);
    const block = view.files.flatMap((f) => f.blocks).find((b) => b.id === body?.blockId);
    if (!block) throw new ReviewError("That block is not part of this change any more. Reload the page.");
    const reviews = loadAllReviews(root);
    // With a known GitHub login, the name the page sends is ignored.
    const record = applyAction(
      reviews,
      block,
      { type: body.action, reviewer: body.reviewer, seconds: body.seconds, text: body.text },
      Date.now(),
      identity
    );
    saveReviews(gitDirPath, reviews);
    onChange?.();
    return {
      blockId: block.id,
      record: { ...record, status: blockStatus(record), expectedSeconds: expectedSeconds(block.lines) },
      summary: summarize(view, reviews),
    };
  };

  return http.createServer(async (req, res) => {
    const send = (status, type, body) => {
      res.writeHead(status, {
        "Content-Type": type,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'self'; style-src 'self'; script-src 'self'; frame-ancestors 'self'",
      });
      res.end(body);
    };
    const json = (status, value) => send(status, "application/json; charset=utf-8", JSON.stringify(value));

    try {
      // Only answer requests addressed to this computer.
      const host = String(req.headers.host ?? "").replace(/:\d+$/, "");
      if (!LOCAL_HOSTS.has(host)) return json(403, { error: "This page is only available on this computer." });

      const url = new URL(req.url, "http://localhost");
      if (req.method === "GET" && STATIC[url.pathname]) {
        const [file, type] = STATIC[url.pathname];
        return send(200, type, fs.readFileSync(path.join(WEB_DIR, file)));
      }
      if (req.method === "GET" && url.pathname === "/api/view") return json(200, payload());
      if (req.method === "POST" && url.pathname === "/api/review") {
        // Requiring JSON means another website cannot quietly submit sign-offs.
        if (!String(req.headers["content-type"] ?? "").startsWith("application/json")) {
          return json(415, { error: "Send JSON." });
        }
        let raw = "";
        for await (const chunk of req) {
          raw += chunk;
          if (raw.length > MAX_BODY) return json(413, { error: "Too large." });
        }
        return json(200, review(JSON.parse(raw)));
      }
      return json(404, { error: "Not found." });
    } catch (error) {
      if (error instanceof ReviewError || error instanceof SyntaxError) return json(400, { error: error.message });
      return json(500, { error: "Something went wrong reading the project." });
    }
  });
}

/**
 * Start the server on this computer only. The reviewer's GitHub login is
 * looked up once, here. Resolves with the address to open and the identity.
 */
export function startServer({ root, base, head, displayRange, port = 4319, onChange }) {
  const login = githubLogin(root);
  const identity = login ? { login } : null;
  const server = createApp({ root, base, head, displayRange, onChange, identity });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      resolve({ server, url: `http://127.0.0.1:${server.address().port}/`, identity });
    });
  });
}
