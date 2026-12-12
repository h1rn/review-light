import { createHash } from "node:crypto";

/** Ignore indentation, trailing spaces and Windows line endings when comparing lines. */
export const normalize = (line) => line.replace(/\r$/, "").trim();

/**
 * A short fingerprint of a line. The recorder stores these instead of the
 * code itself, so its log never holds a copy of anyone's source or chats.
 */
export const fingerprint = (line) =>
  createHash("sha256").update(normalize(line)).digest("hex").slice(0, 16);

/**
 * A line with real content. Lines like "}" or a blank line appear everywhere,
 * so on their own they are not evidence that a bot wrote them.
 */
export const isSubstantial = (line) =>
  (normalize(line).match(/[\p{L}\p{N}]/gu) ?? []).length >= 3;

/** Split text into lines, without a phantom last line for a trailing newline. */
export function splitLines(text) {
  if (typeof text !== "string" || text === "") return [];
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

/** Lines of `newText` that were not already in `oldText` (counting repeats). */
export function newLinesOnly(oldText, newText) {
  const remaining = new Map();
  for (const line of splitLines(oldText)) {
    const fp = fingerprint(line);
    remaining.set(fp, (remaining.get(fp) ?? 0) + 1);
  }
  const fresh = [];
  for (const line of splitLines(newText)) {
    const fp = fingerprint(line);
    const left = remaining.get(fp) ?? 0;
    if (left > 0) remaining.set(fp, left - 1);
    else fresh.push(line);
  }
  return fresh;
}

/** [1,2,3,7,9,10] -> "1-3,7,9-10" */
export function toRanges(numbers) {
  const sorted = [...new Set(numbers)].sort((a, b) => a - b);
  const parts = [];
  for (let i = 0; i < sorted.length; i++) {
    const start = sorted[i];
    while (i + 1 < sorted.length && sorted[i + 1] === sorted[i] + 1) i++;
    parts.push(start === sorted[i] ? `${start}` : `${start}-${sorted[i]}`);
  }
  return parts.join(",");
}

/** "1-3,7,9-10" -> Set {1,2,3,7,9,10} */
export function parseRanges(spec) {
  const out = new Set();
  if (!spec) return out;
  for (const part of String(spec).split(",")) {
    const [a, b] = part.split("-").map(Number);
    if (!Number.isInteger(a)) continue;
    for (let n = a; n <= (Number.isInteger(b) ? b : a); n++) out.add(n);
  }
  return out;
}
