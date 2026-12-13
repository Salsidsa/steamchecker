import { describe, expect, it } from "vitest";
import { AUTOSTART_ARG, startupMode, UPDATED_ARG } from "../src/main/startup-mode";

describe("startupMode", () => {
  it("starts in the tray, quietly, when Windows starts it", () => {
    expect(startupMode([ "C:\\\\SteamChecker.exe", AUTOSTART_ARG ], true)).toEqual({ showWindow: false, notify: false, updated: false });
  });

  it("starts in the tray and says so when the person starts it", () => {
    expect(startupMode(["C:\\\\SteamChecker.exe"], true)).toEqual({ showWindow: false, notify: true, updated: false });
  });

  it("starts in the tray after an update, saying it was updated instead (the installer passes --updated)", () => {
    expect(UPDATED_ARG).toBe("--updated");
    expect(startupMode(["C:\\\\SteamChecker.exe", UPDATED_ARG], true)).toEqual({ showWindow: false, notify: false, updated: true });
  });

  it("opens the window in development (npm start), where there is no installed tray app", () => {
    expect(startupMode(["electron", "."], false)).toEqual({ showWindow: true, notify: false, updated: false });
  });
});

describe("startupMode off Windows", () => {
  it("opens the window where a tray icon may not show (Linux)", () => {
    expect(startupMode(["SteamChecker"], true, "linux")).toEqual({ showWindow: true, notify: false, updated: false });
  });
});
