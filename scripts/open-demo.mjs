// Local-only demo startup, shared by the visible fallback and quiet launcher.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { repoRoot, tryGit } from "../src/lib/git.mjs";
import { buildView } from "../src/lib/view.mjs";
import { startServer } from "../src/server.mjs";

const run = promisify(execFile);
const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export function findDemo(projectDir) {
  const candidates = [path.join(projectDir, "demo", "repo"), path.resolve(projectDir, "..", "review-light-demo")];
  for (const root of candidates) {
    const top = repoRoot(root);
    if (!top || path.resolve(top).toLowerCase() !== path.resolve(root).toLowerCase()) continue;
    const remote = tryGit(root, ["remote", "get-url", "origin"]) ?? "";
    if (!/github\.com[:/]h1rn\/review-light-demo(?:\.git)?\/?$/i.test(remote)) continue;
    const ranges = [
      ["origin/demo-baseline", "origin/demo-recording-2"],
      ["main", "add-discount-codes"],
    ];
    for (const [base, head] of ranges) {
      if (![base, head].every(ref => tryGit(root, ["rev-parse", "--verify", `${ref}^{commit}`]))) continue;
      if (buildView(root, base, head).totals.added > 0) return { root, base, head };
    }
    throw new Error(`The demo branches are missing or already merged. Run git fetch origin in ${root}, then try again.`);
  }
  throw new Error("Demo project not found. Clone h1rn/review-light-demo beside review-light, or put it in review-light/demo/repo, then try again.");
}

export async function openBrowser(url) {
  if (!/^http:\/\/127\.0\.0\.1:\d+\/$/.test(url)) throw new Error("Only a local review address can be opened.");
  if (process.platform === "win32") await run("rundll32.exe", ["url.dll,FileProtocolHandler", url], { windowsHide: true });
  else await run(process.platform === "darwin" ? "open" : "xdg-open", [url]);
}

export async function launchDemo(projectDir = project, open = openBrowser) {
  const demo = findDemo(projectDir);
  // Let the OS select a free port, including when another preview is running.
  const started = await startServer({ ...demo, port: 0 });
  console.log(`Review-light is ready: ${started.url}`);
  console.log("Reviews are saved on this computer. This launcher does not upload sign-offs.");
  console.log("To stop the desktop launcher, double-click Light Review again and choose No.");
  try { await open(started.url); }
  catch { console.log(`Could not open your browser automatically. Open ${started.url} in your browser.`); }
  return started;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // Do not await this import at module scope: demo-session imports our helpers.
  import("./demo-session.mjs").then(({ manageDemoSession }) =>
    manageDemoSession(project, process.argv.includes("--stop") ? "stop" : "open")
  ).catch(error => {
    console.error(`Could not open review-light: ${error.message}`);
    process.exitCode = 1;
  });
}
