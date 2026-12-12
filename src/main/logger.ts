// Centralized debug logger.
//
// Usage:
//   DEBUG=1 npm run start          # all categories
//   DEBUG=hero npm run start       # Hero scraper only
//   DEBUG=leetify npm run start    # Leetify API only
//   DEBUG=hero,leetify npm run start  # both

import { appendFileSync, existsSync, renameSync, statSync } from "node:fs";

/** The app's log file (steamchecker.log in its data folder); null until main.ts sets it, and in tests. */
let logFile: string | null = null;
/** A log bigger than this is moved aside (to .old) when the app starts. */
const MAX_LOG_BYTES = 1_000_000;

/** Starts writing warnings and logLine() to `file`, keeping one older log beside it. */
export function setLogFile(file: string): void {
  try {
    if (existsSync(file) && statSync(file).size > MAX_LOG_BYTES) renameSync(file, `${file}.old`);
  } catch {
    /* a log that can't be rotated is appended to */
  }
  logFile = file;
}

/** One line in the log file (when there is one), for what is worth looking at after the fact. */
export function logLine(text: string): void {
  if (!logFile) return;
  try {
    appendFileSync(logFile, `${new Date().toISOString()} ${String(redact(text))}\n`);
  } catch {
    /* logging must never break the app */
  }
}

function redact(v: unknown): unknown {
  if (typeof v !== "string") return v;
  return v
    .replace(/([?&](?:key|api_?key|token)=)[^&\s]+/gi, "$1[REDACTED]")
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, "$1[REDACTED]");
}

export function debug(category: string, ...args: unknown[]): void {
  const env = process.env.DEBUG ?? "";
  if (!env) return;
  if (env !== "1" && !env.split(",").map((c) => c.trim()).includes(category)) return;

  const ts = new Date().toISOString().slice(11, 19);
  console.log(`[${ts}][${category}]`, ...args.map(redact));
}

/**
 * A problem worth seeing without DEBUG set. Goes to stderr, so a process whose stdout carries a result (the
 * Hero sidecar's CLI) isn't disturbed.
 */
export function warn(category: string, ...args: unknown[]): void {
  const ts = new Date().toISOString().slice(11, 19);
  console.warn(`[${ts}][${category}]`, ...args.map(redact));
  logLine(`[${category}] ${args.map((a) => (a instanceof Error ? a.message : String(redact(a)))).join(" ")}`);
}
