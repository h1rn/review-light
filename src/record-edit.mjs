#!/usr/bin/env node
// Claude Code PostToolUse hook.
// Claude Code passes a description of the tool call on standard input.
// This script notes which lines the bot wrote and exits. It never blocks the
// bot, prints nothing, and does not read the conversation transcript.

import { recordFromHookInput } from "./lib/record.mjs";

let raw = "";
process.stdin.setEncoding("utf8");
for await (const chunk of process.stdin) raw += chunk;

try {
  recordFromHookInput(JSON.parse(raw));
} catch {
  // Recording is best-effort. A failure here must never interrupt the session.
}
process.exit(0);
