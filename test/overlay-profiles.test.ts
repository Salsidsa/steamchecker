import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { profileOpened, watchOverlayProfiles } from "../src/main/steam/overlay-profiles";

const ID = "76561198000000001";
const line = (url: string) => `[2026-12-18 00:23:21] CreatingView 20 browser:65536 popup:2097168 url:${url}`;

describe("profileOpened", () => {
  it("gives the profile a new browser tab in Steam's overlay was opened on", () => {
    expect(profileOpened(line(`https://steamcommunity.com/profiles/${ID}/`))).toBe(`https://steamcommunity.com/profiles/${ID}/`);
    expect(profileOpened(line("https://steamcommunity.com/id/some_name/"))).toBe("https://steamcommunity.com/id/some_name/");
  });

  it("ignores every other page and line", () => {
    for (const l of [
      line("https://csrep.gg/player/" + ID),
      line(`https://example.com/?u=https://steamcommunity.com/profiles/${ID}/`),
      line("https://steamcommunity.com/market/"),
      line("http://127.0.0.1:37216/token/"),
      `[2026-12-18 00:23:21] Something about https://steamcommunity.com/profiles/${ID}/`,
      "",
    ]) expect(profileOpened(l), l).toBeNull();
  });
});

describe("watchOverlayProfiles", () => {
  let dir = "";
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("reports the profiles opened from now on, not the ones already in the log", async () => {
    dir = mkdtempSync(join(tmpdir(), "webhelper-"));
    const file = join(dir, "webhelper.txt");
    writeFileSync(file, line(`https://steamcommunity.com/profiles/${ID}/`) + "\r\n");
    const opened = vi.fn();
    const w = watchOverlayProfiles(file, opened);
    await w.poll();
    expect(opened).not.toHaveBeenCalled();
    appendFileSync(file, `[2026-12-18 00:24:00] OverlayTab70: AfterCreated\r\n${line("https://steamcommunity.com/id/some_name/")}\r\n`);
    await w.poll();
    expect(opened.mock.calls).toEqual([["https://steamcommunity.com/id/some_name/"]]);
    w.stop();
  });

  it("leaves out the tabs Steam opens again by itself in a new overlay window, seen before the app started or since", async () => {
    // 2026-12-22: CS2 was started again, and a player of the match before took an empty place in the new one's list.
    dir = mkdtempSync(join(tmpdir(), "webhelper-"));
    let views = 8;
    const file = join(dir, "webhelper.txt"), profile = (n: number) => `https://steamcommunity.com/profiles/7656119800000000${n}/`;
    const view = (time: string, popup: number, url: string) => `[2026-12-22 ${time}] CreatingView 9 browser:65536 popup:${popup} url:${url}\r\n`.replace("View 9", `View ${++views}`);
    writeFileSync(join(dir, "webhelper.previous.txt"), view("00:10:00", 1, profile(1)));
    writeFileSync(file, view("04:14:11", 2, profile(2)));
    const opened = vi.fn(), w = watchOverlayProfiles(file, opened);
    await w.poll();
    appendFileSync(file, view("04:40:11", 3, "http://127.0.0.1:37216/token/") + view("04:40:11", 3, profile(1)) + view("04:40:11", 3, profile(2))
      + view("04:40:12", 3, profile(3))); // never opened before: it is what the window was opened for
    await w.poll();
    expect(opened.mock.calls).toEqual([[profile(3)]]);
    appendFileSync(file, view("04:51:09", 3, profile(2))); // the person's click, later on
    await w.poll();
    expect(opened.mock.calls).toEqual([[profile(3)], [profile(2)]]);
    appendFileSync(file, view("05:30:00", 4, profile(3)));
    await w.poll();
    expect(opened).toHaveBeenCalledTimes(2);
    // Steam's browser was started again: it counts from the start, and window 3 is another one.
    appendFileSync(file, view("09:00:00", 3, profile(1)).replace(/View \d+/, "View 4") + view("09:00:00", 3, profile(2)).replace(/View \d+/, "View 5"));
    await w.poll();
    expect(opened).toHaveBeenCalledTimes(2);
    w.stop();
  });
});
