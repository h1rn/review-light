import { execFileSync } from "node:child_process";
import fs from "node:fs";

const CONTEXT = "review-light";

/**
 * How the warning appears next to a pull request on GitHub.
 *   pending  yellow dot: a warning that does not block merging
 *   success  green tick: every AI-written block has a name on it
 *   failure  red cross:  only in strict mode, for teams that want a lock
 */
export function statusFor(summary, { strict = false } = {}) {
  const description = summary.message.slice(0, 140);
  if (summary.level === "warn") return { state: strict ? "failure" : "pending", description };
  return { state: "success", description };
}

/** The summary shown on the workflow run's page, as Markdown. */
export function markdownSummary(view, summary) {
  const heading = { warn: "Warning", caution: "Caution", ok: "Clear", none: "Info" }[summary.level];
  const lines = [
    `## review-light: ${heading}`,
    "",
    `**${summary.message}**`,
    "",
    "| Lines added | AI-written | AI-written and reviewed | AI-written, not reviewed |",
    "|---|---|---|---|",
    `| ${summary.added} | ${summary.ai} | ${summary.reviewed} | ${summary.unreviewed} |`,
    "",
  ];
  const files = view.files.filter((f) => f.counts.ai > 0);
  if (files.length) {
    lines.push("| File | AI-written lines | Blocks |", "|---|---|---|");
    for (const f of files) lines.push(`| \`${f.path}\` | ${f.counts.ai} | ${f.blocks.length} |`);
    lines.push("");
  }
  for (const note of summary.notes) lines.push(`- ${note}`);
  return lines.join("\n") + "\n";
}

/** Append to the workflow run summary when running inside GitHub Actions. */
export function writeJobSummary(markdown) {
  const file = process.env.GITHUB_STEP_SUMMARY;
  if (!file) return false;
  fs.appendFileSync(file, markdown, "utf8");
  return true;
}

/**
 * Set the review-light status on a commit.
 * Inside GitHub Actions the workflow's own token is used. On a developer's
 * computer the GitHub command-line tool is used, so this code never sees or
 * stores anyone's credentials.
 */
export async function setCommitStatus(root, sha, { state, description }) {
  if (process.env.REVIEW_LIGHT_STATUS === "off") return { ok: false, skipped: true };
  const body = { state, description, context: CONTEXT };

  if (process.env.GITHUB_TOKEN && process.env.GITHUB_REPOSITORY) {
    const api = process.env.GITHUB_API_URL ?? "https://api.github.com";
    try {
      const res = await fetch(`${api}/repos/${process.env.GITHUB_REPOSITORY}/statuses/${sha}`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
          Accept: "application/vnd.github+json",
          "Content-Type": "application/json",
          "User-Agent": "review-light",
        },
        body: JSON.stringify(body),
      });
      return res.ok ? { ok: true, via: "workflow token" } : { ok: false, error: `GitHub answered ${res.status}` };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  }

  try {
    execFileSync(
      "gh",
      ["api", "-X", "POST", `repos/{owner}/{repo}/statuses/${sha}`, "-f", `state=${state}`, "-f", `description=${description}`, "-f", `context=${CONTEXT}`],
      { cwd: root, stdio: ["ignore", "pipe", "pipe"], encoding: "utf8", windowsHide: true }
    );
    return { ok: true, via: "gh" };
  } catch (error) {
    const detail = String(error.stderr ?? error.message).trim().split("\n")[0];
    return { ok: false, error: error.code === "ENOENT" ? "The GitHub command-line tool (gh) is not installed." : detail };
  }
}
