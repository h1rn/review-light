#!/usr/bin/env node
// review-light command line.
//
//   review-light install [project]     start recording in one project
//   review-light uninstall [project]   stop recording in that project
//   review-light status                what has been recorded here
//   review-light report [commit]       which lines of a commit a bot wrote
//   review-light range <base> <head>   the pull-request view (add --json for machines)
//   review-light serve <base> <head>   open the review page on this computer
//   review-light check <base> <head>   print the warning (add --strict to fail on it)
//   review-light sync [base head]      share notes and sign-offs through the project's remote
//
// Options: --repo <folder> to point at another project, --port <number> for serve,
// --remote <name> for sync, --sync on serve to share each sign-off as it is made,
// --github on check and sync to update the status shown on GitHub.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { addedLines, attributeCommit, NOTES_REF, readNote, writeNote } from "./lib/attribute.mjs";
import { git, gitDir, repoRoot, tryGit } from "./lib/git.mjs";
import { markdownSummary, setCommitStatus, statusFor, writeJobSummary } from "./lib/github.mjs";
import { githubLogin } from "./lib/identity.mjs";
import { fetchAllComments, findPullRequest, postSignoffComment, signoffsFromComments, VERIFIED_NOTE } from "./lib/prcomments.mjs";
import { parseRanges } from "./lib/lines.mjs";
import { attributeRange } from "./lib/range.mjs";
import { loadAllReviews, sync as syncWithRemote } from "./lib/signoffs.mjs";
import { loadEdits, RETENTION_DAYS, storeFile } from "./lib/store.mjs";
import { summarize } from "./lib/summary.mjs";
import { buildView } from "./lib/view.mjs";
import { startServer } from "./server.mjs";

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url)).split(path.sep).join("/");
const BEGIN = "# >>> review-light";
const END = "# <<< review-light";
const HOOK_MATCHER = "Edit|Write|MultiEdit|NotebookEdit";
const RECORD_COMMAND = `node "${SRC_DIR}/record-edit.mjs"`;

function requireRepo(dir) {
  const root = repoRoot(path.resolve(dir ?? options.repo ?? process.cwd()));
  if (!root) fail("This folder is not inside a git project.");
  return root;
}

function fail(message) {
  console.error(`review-light: ${message}`);
  process.exit(1);
}

// ── install / uninstall ────────────────────────────────────────────────────

function hooksDir(root) {
  const p = git(root, ["rev-parse", "--git-path", "hooks"]).trim();
  return path.resolve(root, p);
}

function withoutBlock(text) {
  const start = text.indexOf(BEGIN);
  const end = text.indexOf(END);
  if (start === -1 || end === -1) return text;
  return (text.slice(0, start) + text.slice(end + END.length)).replace(/\n{3,}/g, "\n\n");
}

const GIT_HOOKS = {
  "post-commit": `node "${SRC_DIR}/attribute-commit.mjs" post-commit`,
  "post-rewrite": `node "${SRC_DIR}/attribute-commit.mjs" post-rewrite`,
  // $1 is the remote being pushed to; the recorder's notes go along with the code.
  "pre-push": `node "${SRC_DIR}/push-notes.mjs" "$1"`,
};

function installGitHook(root, name) {
  const file = path.join(hooksDir(root), name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const existing = fs.existsSync(file) ? withoutBlock(fs.readFileSync(file, "utf8")) : "#!/bin/sh\n";
  const block = `${BEGIN}\n${GIT_HOOKS[name]} >/dev/null 2>&1 || true\n${END}\n`;
  fs.writeFileSync(file, existing.replace(/\n*$/, "\n") + block, { mode: 0o755 });
}

function uninstallGitHook(root, name) {
  const file = path.join(hooksDir(root), name);
  if (!fs.existsSync(file)) return;
  const rest = withoutBlock(fs.readFileSync(file, "utf8"));
  if (rest.trim() === "#!/bin/sh" || rest.trim() === "") fs.rmSync(file);
  else fs.writeFileSync(file, rest);
}

function readSettings(file) {
  if (!fs.existsSync(file)) return {};
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    fail(`${file} is not valid JSON, so it was left untouched. Fix it and run this again.`);
  }
}

const isOurs = (group) => (group?.hooks ?? []).some((h) => String(h?.command ?? "").includes("record-edit.mjs"));

// The hook command holds a path on this computer, so it belongs in Claude
// Code's local settings file, which is never committed. Older versions wrote
// it to the shared settings file; install and uninstall clean that up.
const SHARED_SETTINGS = [".claude", "settings.json"];
const LOCAL_SETTINGS = [".claude", "settings.local.json"];

/** Remove our hook group from a settings object. Returns true if anything changed. */
function removeOurHook(settings) {
  const groups = settings.hooks?.PostToolUse;
  if (!Array.isArray(groups)) return false;
  const kept = groups.filter((g) => !isOurs(g));
  if (kept.length === groups.length) return false;
  if (kept.length) settings.hooks.PostToolUse = kept;
  else delete settings.hooks.PostToolUse;
  if (Object.keys(settings.hooks).length === 0) delete settings.hooks;
  return true;
}

/** Take our hook out of the shared settings file, if an older install put it there. */
function cleanSharedSettings(root) {
  const file = path.join(root, ...SHARED_SETTINGS);
  if (!fs.existsSync(file)) return;
  const settings = readSettings(file);
  if (removeOurHook(settings)) fs.writeFileSync(file, JSON.stringify(settings, null, 2) + "\n");
}

/** Make git ignore a path in this clone only, without changing any committed file. */
function excludeLocally(root, relative) {
  const file = path.resolve(root, git(root, ["rev-parse", "--git-path", "info/exclude"]).trim());
  const text = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  if (text.split(/\r?\n/).includes(relative)) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text.replace(/\n*$/, text ? "\n" : "") + relative + "\n");
}

function install(dir) {
  const root = requireRepo(dir);
  for (const name of Object.keys(GIT_HOOKS)) installGitHook(root, name);

  cleanSharedSettings(root);
  const localFile = path.join(root, ...LOCAL_SETTINGS);
  const settings = readSettings(localFile);
  removeOurHook(settings);
  settings.hooks ??= {};
  settings.hooks.PostToolUse = [
    ...(settings.hooks.PostToolUse ?? []),
    { matcher: HOOK_MATCHER, hooks: [{ type: "command", command: RECORD_COMMAND }] },
  ];
  fs.mkdirSync(path.dirname(localFile), { recursive: true });
  fs.writeFileSync(localFile, JSON.stringify(settings, null, 2) + "\n");
  excludeLocally(root, LOCAL_SETTINGS.join("/"));

  console.log(`Recording is on for ${root}`);
  console.log("  - Claude Code will report its file edits (local setting in .claude/settings.local.json, never committed)");
  console.log("  - each commit gets a note saying which added lines a bot wrote");
  console.log("  - the notes are pushed along with the code on every git push");
  console.log("Start a new Claude Code session in this project for the setting to take effect.");
}

function uninstall(dir) {
  const root = requireRepo(dir);
  for (const name of Object.keys(GIT_HOOKS)) uninstallGitHook(root, name);
  cleanSharedSettings(root);
  const localFile = path.join(root, ...LOCAL_SETTINGS);
  if (fs.existsSync(localFile)) {
    const settings = readSettings(localFile);
    if (removeOurHook(settings)) {
      if (Object.keys(settings).length === 0) fs.rmSync(localFile);
      else fs.writeFileSync(localFile, JSON.stringify(settings, null, 2) + "\n");
    }
  }
  console.log(`Recording is off for ${root}. Existing notes and the local log were left in place.`);
}

// ── status / report / range ────────────────────────────────────────────────

function status() {
  const root = requireRepo();
  const edits = loadEdits(gitDir(root));
  const files = new Set(edits.map((e) => e.file));
  const lines = edits.reduce((n, e) => n + e.fp.length, 0);
  console.log(`Project: ${root}`);
  console.log(`Recorded bot edits (last ${RETENTION_DAYS} days): ${edits.length} edits, ${lines} lines, ${files.size} files`);
  console.log(`Log file: ${storeFile(gitDir(root))}`);
  const noted = tryGit(root, ["notes", `--ref=${NOTES_REF}`, "list"]);
  console.log(`Commits with a note: ${noted ? noted.split("\n").filter(Boolean).length : 0}`);
}

function report(commitArg, flags) {
  const root = requireRepo();
  const sha = git(root, ["rev-parse", commitArg ?? "HEAD"]).trim();
  let note = readNote(root, sha);
  if (flags.has("--recompute")) {
    note = attributeCommit(root, sha);
    if (note) writeNote(root, sha, note);
  }
  if (flags.has("--json")) return console.log(JSON.stringify({ commit: sha, note }, null, 2));
  if (!note) return console.log(`${sha.slice(0, 10)}: no note. The recorder was not running for this commit.`);
  const added = addedLines(root, sha);
  console.log(`commit ${sha.slice(0, 10)}: ${note.ai_lines} of ${note.added} added lines were written by a bot`);
  for (const [file, lines] of added) {
    const ai = parseRanges(note.files[file]?.ai).size;
    console.log(`  ${file}: added ${lines.length}, bot-written ${ai}, not attributed ${lines.length - ai}`);
  }
}

function range(base, head, flags) {
  if (!base || !head) fail("Usage: review-light range <base> <head> [--json]");
  const root = requireRepo();
  const result = attributeRange(root, base, head);
  if (flags.has("--json")) return console.log(JSON.stringify(result, null, 2));
  const t = result.totals;
  console.log(`${result.base.slice(0, 10)}..${result.head.slice(0, 10)}`);
  console.log(`  ${t.added} lines added: ${t.ai} bot-written, ${t.notAttributed} not attributed, ${t.unrecorded} unrecorded`);
  for (const [file, f] of Object.entries(result.files)) {
    console.log(`  ${file}`);
    if (f.ai) console.log(`    bot-written:    ${f.ai}`);
    if (f.notAttributed) console.log(`    not attributed: ${f.notAttributed}`);
    if (f.unrecorded) console.log(`    unrecorded:     ${f.unrecorded}`);
  }
}

// ── serve / check ──────────────────────────────────────────────────────────

async function serve(base, head) {
  if (!base || !head) fail("Usage: review-light serve <base> <head> [--repo <folder>] [--port <number>]");
  const root = requireRepo();
  for (const ref of [base, head]) {
    if (tryGit(root, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]) === null) {
      fail(`"${ref}" is not a branch or commit in ${root}.`);
    }
  }
  const port = options.port ? Number(options.port) : 4319;

  // With --sync, each sign-off is shared a moment after it is made, and the
  // status on GitHub follows. Several quick clicks are sent as one update.
  let timer = null;
  const shareSoon = () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const report = syncWithRemote(root, options.remote ?? "origin");
      if (report.error) return console.log(`Could not share sign-offs: ${report.error}`);
      const status = flags.has("--github") ? await shareOnGitHub(root, base, head, flags) : await publishStatus(root, base, head, flags);
      console.log(`Shared sign-offs.${status ? ` GitHub status: ${status}` : ""}`);
    }, 1500);
  };

  try {
    const { url, identity } = await startServer({ root, base, head, port, onChange: flags.has("--sync") ? shareSoon : undefined });
    console.log(`Review page for ${path.basename(root)} (${base}..${head}): ${url}`);
    console.log("It is only reachable from this computer. Press Ctrl+C to stop it.");
    console.log(
      identity
        ? `Sign-offs carry your GitHub login: @${identity.login}.`
        : "No GitHub login found (is the GitHub command-line tool, gh, installed and signed in?). Reviewers type a name, shown as unverified."
    );
    if (flags.has("--sync")) console.log("Sign-offs are shared through the project's remote as they are made.");
  } catch (error) {
    fail(error.code === "EADDRINUSE" ? `Port ${port} is already in use. Try --port with another number.` : error.message);
  }
}

/** Work out the summary for a change and set the matching status on GitHub. */
async function publishStatus(root, base, head, flags) {
  const view = buildView(root, base, head);
  const summary = summarize(view, loadAllReviews(root));
  const status = statusFor(summary, { strict: flags.has("--strict") });
  const result = await setCommitStatus(root, view.head, status);
  if (result.skipped) return null;
  return result.ok ? `${status.state} (${status.description})` : `not updated (${result.error})`;
}

const firstLine = (error) => String(error?.stderr || error?.message || error).trim().split("\n")[0];

/**
 * From a reviewer's computer (sync --github, serve --sync --github): post this
 * reviewer's sign-offs as a comment from their own GitHub account, then set
 * the status the same way the GitHub Action does, from the comments alone.
 * If the comments cannot be reached, the status is left as it is.
 */
async function shareOnGitHub(root, base, head, flags) {
  if (process.env.REVIEW_LIGHT_STATUS === "off") return null; // Tests never contact GitHub.
  const view = buildView(root, base, head);
  const login = githubLogin(root);
  if (!login) {
    console.log("Sign-offs were not posted to the pull request: no GitHub login (is gh installed and signed in?).");
    return null;
  }
  let result;
  try {
    const pr = options.pr ? { number: Number(options.pr) } : findPullRequest(root, head);
    if (!pr) {
      console.log(`No open pull request found for "${head}". Name it with --pr <number>.`);
      return null;
    }
    result = postSignoffComment(root, { number: pr.number, login, view, reviews: loadAllReviews(root) });
    if (result.action !== "none") {
      console.log(`Your sign-offs on pull request #${pr.number}: ${result.count} of ${result.total} AI-written blocks (comment ${result.action}).`);
    }
  } catch (error) {
    console.log(`Could not post sign-offs to the pull request: ${firstLine(error)}`);
    return null;
  }
  const summary = summarize(view, signoffsFromComments(result.comments, view));
  summary.notes.push(VERIFIED_NOTE);
  const status = statusFor(summary, { strict: flags.has("--strict") });
  const set = await setCommitStatus(root, view.head, status);
  if (set.skipped) return null;
  return set.ok ? `${status.state} (${status.description})` : `not updated (${set.error})`;
}

/**
 * Inside the GitHub Action (check --github with PR_NUMBER set): the sign-offs
 * posted as comments from reviewers' own GitHub accounts, and nothing else.
 * REVIEW_LIGHT_COMMENTS_FILE, a JSON file of comments, is for tests only.
 * Returns null outside the Action, where local and shared sign-offs are used.
 */
async function verifiedSignoffs(view) {
  const number = process.env.PR_NUMBER;
  const file = process.env.REVIEW_LIGHT_COMMENTS_FILE;
  if (!number || !(file || (process.env.GITHUB_TOKEN && process.env.GITHUB_REPOSITORY))) return null;
  try {
    const comments = file
      ? JSON.parse(fs.readFileSync(file, "utf8"))
      : await fetchAllComments({
          repository: process.env.GITHUB_REPOSITORY,
          number,
          token: process.env.GITHUB_TOKEN,
          api: process.env.GITHUB_API_URL ?? undefined,
        });
    return { reviews: signoffsFromComments(comments, view), error: null };
  } catch (error) {
    // Lean toward "needs review": if the comments cannot be read, nothing counts.
    return { reviews: { v: 1, blocks: {} }, error: firstLine(error) };
  }
}

async function check(base, head, flags) {
  if (!base || !head) fail("Usage: review-light check <base> <head> [--strict] [--json] [--github]");
  const root = requireRepo();
  const view = buildView(root, base, head);
  const verified = flags.has("--github") ? await verifiedSignoffs(view) : null;
  const summary = summarize(view, verified ? verified.reviews : loadAllReviews(root));
  if (verified) {
    summary.notes.push(VERIFIED_NOTE);
    if (verified.error) summary.notes.push(`The pull request's comments could not be read, so no sign-offs were counted (${verified.error}).`);
  }
  if (flags.has("--json")) console.log(JSON.stringify(summary, null, 2));
  else {
    const mark = { warn: "WARNING", caution: "CAUTION", ok: "OK", none: "INFO" }[summary.level];
    console.log(`${mark}: ${summary.message}`);
    console.log(`  ${summary.added} lines added, ${summary.ai} AI-written, ${summary.reviewed} of those reviewed`);
    for (const note of summary.notes) console.log(`  Note: ${note}`);
  }
  if (flags.has("--github")) {
    writeJobSummary(markdownSummary(view, summary));
    const status = statusFor(summary, { strict: flags.has("--strict") });
    const result = await setCommitStatus(root, view.head, status);
    if (!result.skipped) console.log(result.ok ? `  GitHub status set to ${status.state}.` : `  GitHub status not updated: ${result.error}`);
  }
  // A warning by default. Teams that want a lock run it with --strict.
  if (flags.has("--strict") && summary.level === "warn") process.exit(1);
}

async function sync(base, head, flags) {
  const root = requireRepo();
  const report = syncWithRemote(root, options.remote ?? "origin");
  if (report.error) fail(report.error);
  console.log(report.pushed.length ? `Shared with ${report.remote}: ${report.pushed.join(", ")}` : "Nothing to share yet.");
  if (base && head && flags.has("--github")) {
    const status = await shareOnGitHub(root, base, head, flags);
    if (status) console.log(`GitHub status: ${status}`);
  }
}

// ── entry ──────────────────────────────────────────────────────────────────

const VALUE_OPTIONS = new Set(["--repo", "--port", "--remote", "--pr"]);
const [command, ...rest] = process.argv.slice(2);
const flags = new Set();
const options = {};
const args = [];
for (let i = 0; i < rest.length; i++) {
  const arg = rest[i];
  if (VALUE_OPTIONS.has(arg)) options[arg.slice(2)] = rest[++i];
  else if (arg.startsWith("--")) flags.add(arg);
  else args.push(arg);
}
if (options.pr !== undefined && !/^[1-9]\d{0,9}$/.test(String(options.pr))) fail("--pr needs a pull request number, like --pr 12.");

switch (command) {
  case "install":
    install(args[0]);
    break;
  case "uninstall":
    uninstall(args[0]);
    break;
  case "status":
    status();
    break;
  case "report":
    report(args[0], flags);
    break;
  case "range":
    range(args[0], args[1], flags);
    break;
  case "serve":
    await serve(args[0], args[1]);
    break;
  case "check":
    await check(args[0], args[1], flags);
    break;
  case "sync":
    await sync(args[0], args[1], flags);
    break;
  default:
    console.log(
      [
        "review-light: see which lines a coding bot wrote.",
        "",
        "  review-light install [project]     start recording in one project",
        "  review-light uninstall [project]   stop recording in that project",
        "  review-light status                what has been recorded here",
        "  review-light report [commit]       which lines of a commit a bot wrote",
        "  review-light range <base> <head>   the pull-request view (--json for machines)",
        "  review-light serve <base> <head>   open the review page on this computer",
        "  review-light check <base> <head>   print the warning (--strict to fail on it)",
        "  review-light sync [base head]      share notes and sign-offs through the remote",
        "",
        "Options: --repo <folder>, --port <number>, --remote <name>, --sync (serve), --github (check, sync)",
      ].join("\n")
    );
}
