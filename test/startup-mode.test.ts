import { describe, expect, it } from "vitest";
import { AUTOSTART_ARG, startupMode } from "../src/main/startup-mode";

describe("startupMode", () => {
  it("starts in the tray, quietly, when Windows starts it", () => {
    expect(startupMode([ "C:\\\\SteamChecker.exe", AUTOSTART_ARG ], true)).toEqual({ showWindow: false, notify: false });
  });

  it("starts in the tray and says so when the person starts it", () => {
    expect(startupMode(["C:\\\\SteamChecker.exe"], true)).toEqual({ showWindow: false, notify: true });
    expect(startupMode(["C:\\\\SteamChecker.exe", "--updated"], true)).toEqual({ showWindow: false, notify: true });
  });

  it("opens the window in development (npm start), where there is no installed tray app", () => {
    expect(startupMode(["electron", "."], false)).toEqual({ showWindow: true, notify: false });
  });
});
