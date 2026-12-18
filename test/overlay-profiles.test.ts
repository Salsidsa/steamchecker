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
});
