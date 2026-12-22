// The profiles the person opens in Steam's overlay. Steam's browser writes a line to <Steam>/logs/webhelper.txt for every
// tab it opens, with its address:
//
//   [2026-12-18 00:23:21] CreatingView 20 browser:65536 popup:2097168 url:https://steamcommunity.com/profiles/7656…/
//
// Clicking a player on CS2's scoreboard opens their profile that way, which names players Steam's own list leaves out
// (friends, and people who appear offline). Started with a game, the overlay opens its old tabs again in a new window (a new
// popup number), all within a second: a profile among them is of some earlier match, and nobody has just opened it. Only that file is read, from its end on; nothing touches CS2 or Steam.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { LogTailer, type StatusWatcher } from "./console-log";

const OPENED = /\bCreatingView \d+ .*?\burl:(https:\/\/steamcommunity\.com\/(?:profiles|id)\/[^\s/]+\/?)/;
const VIEW = /^\[(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)\] CreatingView (\d+) .*?\bpopup:(\d+)/;
const POLL_MS = 1000;
/** Tabs opened this soon after their window (ms) may be its old ones. */
const RESTORE_MS = 2000;

/** The address of the Steam profile this line says was opened; null for any other line. */
export function profileOpened(line: string): string | null {
  return OPENED.exec(line)?.[1] ?? null;
}

export const webhelperLog = (steamDir: string): string => join(steamDir, "logs", "webhelper.txt");

/** Tells the tabs the person opens from the ones Steam opens again in a new window. Takes the log's lines in order. */
class OpenedTabs {
  private readonly windows = new Map<string, number>();
  private readonly profiles = new Set<string>();
  private lastView = 0;

  /** The profile the person opened with this line; null for any other line. */
  read(line: string): string | null {
    const view = VIEW.exec(line);
    if (!view) return null;
    const at = Date.parse(view[1].replace(" ", "T")), url = profileOpened(line), n = Number(view[2]);
    // Views are numbered on from the start of Steam's browser. A number no higher than the last is another run of it, which
    // gives its windows the same numbers as the run before.
    if (n <= this.lastView) this.windows.clear();
    this.lastView = n;
    const since = this.windows.get(view[3]) ?? at;
    this.windows.set(view[3], since);
    if (!url) return null;
    const known = this.profiles.has(url);
    this.profiles.add(url);
    return known && at - since <= RESTORE_MS ? null : url;
  }
}

/** The log so far and the one before it, for what was opened earlier; what can't be read is left out. */
function history(file: string): string[] {
  return [join(dirname(file), "webhelper.previous.txt"), file].flatMap((f) => {
    try {
      return readFileSync(f, "latin1").match(/^\[.*CreatingView .*$/gm) ?? [];
    } catch {
      return [];
    }
  });
}

/** Calls `onProfile` with the address of every profile the person opens from now on. */
export function watchOverlayProfiles(file: string, onProfile: (url: string) => void): StatusWatcher {
  const tabs = new OpenedTabs();
  for (const line of history(file)) tabs.read(line);
  const tailer = new LogTailer(file, (line) => {
    const url = tabs.read(line);
    if (url) onProfile(url);
  }, { pollMs: POLL_MS });
  tailer.start();
  return { stop: () => tailer.stop(), poll: () => tailer.poll() };
}
