// The profiles the person opens in Steam's overlay. Steam's browser writes a line to <Steam>/logs/webhelper.txt for every
// tab it opens, with its address:
//
//   [2026-12-18 00:23:21] CreatingView 20 browser:65536 popup:2097168 url:https://steamcommunity.com/profiles/7656…/
//
// Clicking a player on CS2's scoreboard opens their profile that way, which names players Steam's own list leaves out
// (friends, and people who appear offline). Only that file is read, from its end on; nothing touches CS2 or Steam.

import { join } from "node:path";
import { LogTailer, type StatusWatcher } from "./console-log";

const OPENED = /\bCreatingView \d+ .*?\burl:(https:\/\/steamcommunity\.com\/(?:profiles|id)\/[^\s/]+\/?)/;
const POLL_MS = 1000;

/** The address of the Steam profile this line says was opened; null for any other line. */
export function profileOpened(line: string): string | null {
  return OPENED.exec(line)?.[1] ?? null;
}

export const webhelperLog = (steamDir: string): string => join(steamDir, "logs", "webhelper.txt");

/** Calls `onProfile` with the address of every profile opened from now on. */
export function watchOverlayProfiles(file: string, onProfile: (url: string) => void): StatusWatcher {
  const tailer = new LogTailer(file, (line) => {
    const url = profileOpened(line);
    if (url) onProfile(url);
  }, { pollMs: POLL_MS });
  tailer.start();
  return { stop: () => tailer.stop(), poll: () => tailer.poll() };
}
