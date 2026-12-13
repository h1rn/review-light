// A local, on-demand process. A named pipe coordinates Open and Stop; no login
// startup task, Windows service, HTTP control endpoint, or PID killing is used.
import net from "node:net";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { createHash } from "node:crypto";
import { launchDemo, openBrowser } from "./open-demo.mjs";

export function sessionPipe(projectDir, kind = "demo") {
  const key = createHash("sha256").update(fs.realpathSync(projectDir) + (kind === "demo" ? "" : kind)).digest("hex").slice(0, 24);
  return process.platform === "win32"
    ? `\\\\.\\pipe\\review-light-${key}`
    : path.join(os.tmpdir(), `review-light-${process.getuid()}-${key}.sock`);
}

export function requestSession(pipe, action) {
  return new Promise((resolve, reject) => {
    const client = net.createConnection(pipe);
    let reply = "";
    client.setEncoding("utf8");
    client.setTimeout(15000, () => client.destroy(new Error("The review launcher did not respond. Try again shortly.")));
    client.once("connect", () => client.write(`${action}\n`));
    client.on("data", chunk => {
      reply += chunk;
      if (reply.length > 4096) client.destroy(new Error("Invalid launcher response."));
    });
    client.once("error", reject);
    client.once("end", () => {
      try {
        const result = JSON.parse(reply);
        if (result.error) throw new Error(result.error);
        resolve(result);
      } catch (error) { reject(error); }
    });
  });
}

export async function manageDemoSession(projectDir, action = "open", open = openBrowser, launch = launchDemo, kind = "demo") {
  const pipe = sessionPipe(projectDir, kind);
  try {
    const existing = await requestSession(pipe, action === "stop" ? "stop" : "status");
    if (action === "status") return { ...existing, running: true };
    if (action !== "stop") await open(existing.url);
    return { ...existing, reused: true };
  } catch (error) {
    if (!["ENOENT", "ECONNREFUSED"].includes(error.code)) throw error;
    if (process.platform !== "win32" && error.code === "ECONNREFUSED" && fs.lstatSync(pipe, { throwIfNoEntry: false })?.isSocket()) fs.unlinkSync(pipe);
  }
  if (action === "stop") return { stopped: false };
  // "status" only asks; it never starts anything or opens a browser.
  if (action === "status") return { running: false };

  let resolveReady, rejectReady;
  const ready = new Promise((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
  ready.catch(() => {});
  let page;
  const control = net.createServer(socket => {
    socket.setEncoding("utf8");
    socket.on("error", () => {});
    socket.setTimeout(15000, () => socket.destroy());
    let input = "";
    socket.on("data", async chunk => {
      input += chunk;
      if (input.length > 32) return socket.destroy();
      if (!input.endsWith("\n")) return;
      socket.removeAllListeners("data");
      try {
        const { url } = await ready;
        if (input === "status\n") return socket.end(JSON.stringify({ url }));
        if (input !== "stop\n") return socket.end(JSON.stringify({ error: "Unknown launcher action." }));
        // Only this launcher's server is closed. Existing CLI previews are untouched.
        page.server.closeAllConnections();
        await new Promise(resolve => page.server.close(resolve));
        control.close();
        socket.end(JSON.stringify({ stopped: true }));
      } catch (error) { socket.end(JSON.stringify({ error: error.message })); }
    });
  });
  try {
    await new Promise((resolve, reject) => {
      control.once("error", reject);
      control.listen(pipe, resolve);
    });
  } catch (error) {
    if (error.code !== "EADDRINUSE") throw error;
    // Another double-click won the race. Wait for that process to finish starting.
    const existing = await requestSession(pipe, "status");
    await open(existing.url);
    return { ...existing, reused: true };
  }
  if (process.platform !== "win32") fs.chmodSync(pipe, 0o600);
  try {
    page = await launch(projectDir, async () => {});
    resolveReady(page);
    await open(page.url);
    return { url: page.url, reused: false };
  } catch (error) {
    rejectReady(error);
    if (page) { page.server.closeAllConnections(); page.server.close(); }
    control.close();
    throw error;
  }
}
