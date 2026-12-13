import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AutoUpdate, shortError, type Updater } from "../src/main/auto-update";
import type { UpdateStatus } from "../src/shared/types";

class FakeUpdater extends EventEmitter implements Updater {
  autoDownload = false;
  autoInstallOnAppQuit = false;
  checks = 0;
  installs: [boolean | undefined, boolean | undefined][] = [];
  /** What the next check does. */
  onCheck: () => Promise<{ downloadPromise?: Promise<unknown> | null } | null> = async () => null;
  async checkForUpdates() {
    this.checks++;
    return this.onCheck();
  }
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean) {
    this.installs.push([isSilent, isForceRunAfter]);
  }
}

function setup(opts: { busy?: () => boolean | Promise<boolean>; silentInstall?: boolean } = {}) {
  const updater = new FakeUpdater();
  const statuses: UpdateStatus[] = [];
  const beforeInstall = vi.fn();
  const installFailed = vi.fn();
  const au = new AutoUpdate({
    updater,
    onStatus: (s) => statuses.push(s),
    busy: opts.busy ?? (() => false),
    silentInstall: opts.silentInstall ?? true,
    beforeInstall,
    installFailed,
    now: () => 1_000,
    firstCheckMs: 100,
    everyMs: 10_000,
    retryInstallMs: 1_000,
  });
  return { updater, statuses, beforeInstall, installFailed, au, last: () => statuses.at(-1)! };
}

describe("AutoUpdate", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("turns electron-updater's automatic download and install-on-quit on", () => {
    const { updater } = setup();
    expect(updater.autoDownload).toBe(true);
    expect(updater.autoInstallOnAppQuit).toBe(true);
  });

  it("checks shortly after start and then on the interval", async () => {
    const { updater, au } = setup();
    au.start();
    expect(updater.checks).toBe(0);
    await vi.advanceTimersByTimeAsync(100);
    expect(updater.checks).toBe(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(updater.checks).toBe(2);
    au.stop();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(updater.checks).toBe(2);
  });

  it("follows the updater's events: checking, current, downloading with progress, ready", () => {
    const { updater, last } = setup({ busy: () => true });
    updater.emit("checking-for-update");
    expect(last().state).toBe("checking");
    updater.emit("update-not-available", { version: "1.0.0" });
    expect(last()).toMatchObject({ state: "current", version: null, checkedAt: 1_000 });
    updater.emit("update-available", { version: "1.0.1" });
    expect(last()).toMatchObject({ state: "downloading", version: "1.0.1", percent: 0 });
    updater.emit("download-progress", { percent: 42.6 });
    expect(last().percent).toBe(43);
    updater.emit("update-downloaded", { version: "1.0.1" });
    expect(last()).toMatchObject({ state: "ready", version: "1.0.1", percent: 100 });
  });

  it("installs a downloaded update silently and starts the app again, letting the windows close first", async () => {
    const { updater, beforeInstall } = setup();
    let windowsLetGo = -1;
    const quit = updater.quitAndInstall.bind(updater);
    updater.quitAndInstall = (silent, runAfter) => {
      windowsLetGo = beforeInstall.mock.calls.length;
      quit(silent, runAfter);
    };
    updater.emit("update-available", { version: "1.0.1" });
    updater.emit("update-downloaded", { version: "1.0.1" });
    await vi.advanceTimersByTimeAsync(0);
    expect(updater.installs).toEqual([[true, true]]);
    expect(windowsLetGo).toBe(1);
  });

  it("waits while CS2 runs (busy) and installs once it doesn't", async () => {
    let busy = true;
    const { updater } = setup({ busy: () => busy });
    updater.emit("update-downloaded", { version: "1.0.1" });
    await vi.advanceTimersByTimeAsync(0);
    expect(updater.installs).toEqual([]);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(updater.installs).toEqual([]);
    busy = false;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(updater.installs).toEqual([[true, true]]);
  });

  it("counts a busy check that fails as busy", async () => {
    const { updater } = setup({ busy: () => Promise.reject(new Error("tasklist failed")) });
    updater.emit("update-downloaded", { version: "1.0.1" });
    await vi.advanceTimersByTimeAsync(3_000);
    expect(updater.installs).toEqual([]);
  });

  it("installs at once when asked, busy or not, and only once", async () => {
    const { updater, au, beforeInstall } = setup({ busy: () => true });
    au.installNow();
    expect(updater.installs).toEqual([]); // nothing downloaded yet
    updater.emit("update-downloaded", { version: "1.0.1" });
    au.installNow();
    au.installNow();
    expect(updater.installs).toEqual([[true, true]]);
    expect(beforeInstall).toHaveBeenCalledTimes(1);
  });

  it("doesn't check again while a newer version is downloading or ready", async () => {
    const { updater, au } = setup({ busy: () => true });
    updater.emit("update-available", { version: "1.0.1" });
    await au.check();
    updater.emit("update-downloaded", { version: "1.0.1" });
    await au.check();
    expect(updater.checks).toBe(0);
  });

  it("reports a failed check once, short, and checks again later", async () => {
    const { updater, au, statuses, last } = setup();
    const err = new Error("net::ERR_INTERNET_DISCONNECTED\nheaders: lots of them");
    updater.onCheck = async () => {
      updater.emit("error", err);
      throw err;
    };
    await au.check();
    expect(last()).toMatchObject({ state: "error", error: "net::ERR_INTERNET_DISCONNECTED" });
    expect(statuses.filter((s) => s.state === "error")).toHaveLength(1);
    updater.onCheck = async () => null;
    await au.check();
    expect(updater.checks).toBe(2);
  });

  it("keeps a failed download's promise from going unhandled", async () => {
    const { updater, au } = setup();
    const downloadPromise = { catch: vi.fn() } as unknown as Promise<unknown>;
    updater.onCheck = async () => ({ downloadPromise });
    await au.check();
    expect(downloadPromise.catch).toHaveBeenCalledTimes(1);
  });

  it("keeps a downloaded update ready whatever a later error says", () => {
    const { updater, last } = setup({ busy: () => true });
    updater.emit("update-downloaded", { version: "1.0.1" });
    updater.emit("error", new Error("later"));
    expect(last()).toMatchObject({ state: "ready", version: "1.0.1" });
  });
});

describe("AutoUpdate: an install for all users", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("never installs by itself (Windows would ask for permission with nobody there), only when asked", async () => {
    const { updater, au, last } = setup({ silentInstall: false });
    expect(updater.autoInstallOnAppQuit).toBe(false);
    updater.emit("update-downloaded", { version: "1.0.1" });
    expect(last()).toMatchObject({ state: "ready", autoInstall: false });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(updater.installs).toEqual([]);
    au.installNow();
    expect(updater.installs).toEqual([[false, true]]);
  });

  it("says it installs by itself when it does", () => {
    const { updater, last } = setup({ busy: () => true });
    updater.emit("update-downloaded", { version: "1.0.1" });
    expect(last()).toMatchObject({ state: "ready", autoInstall: true });
  });
});

describe("AutoUpdate: an install that fails", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("lets the windows hide to the tray again, reports the error and goes back to checking", async () => {
    const { updater, au, installFailed, last } = setup({ busy: () => true });
    updater.emit("update-downloaded", { version: "1.0.1" });
    updater.quitAndInstall = () => {
      updater.emit("error", new Error("No valid update available, can't quit and install"));
    };
    au.installNow();
    expect(installFailed).toHaveBeenCalledTimes(1);
    expect(last()).toMatchObject({ state: "error", error: "No valid update available, can't quit and install" });
    const before = updater.checks;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(updater.checks).toBeGreaterThan(before);
  });

  it("treats a throwing quitAndInstall the same way", () => {
    const { updater, au, installFailed, last } = setup({ busy: () => true });
    updater.emit("update-downloaded", { version: "1.0.1" });
    updater.quitAndInstall = () => {
      throw new Error("spawn EACCES");
    };
    au.installNow();
    expect(installFailed).toHaveBeenCalledTimes(1);
    expect(last()).toMatchObject({ state: "error", error: "spawn EACCES" });
  });

  it("logs every failure, a downloaded update's included", () => {
    const log = vi.fn();
    const updater = new FakeUpdater();
    const au = new AutoUpdate({ updater, onStatus: () => {}, busy: () => true, silentInstall: true, beforeInstall: () => {}, log });
    updater.emit("update-downloaded", { version: "1.0.1" });
    updater.emit("error", new Error("later"));
    expect(au.current.state).toBe("ready");
    expect(log).toHaveBeenCalledWith("update failed: later");
  });
});

describe("shortError", () => {
  it("keeps the first line, cut to a readable length", () => {
    expect(shortError(new Error("\n  first line \nsecond"))).toBe("first line");
    expect(shortError(new Error("x".repeat(500))).length).toBe(160);
    expect(shortError(null)).toBe("неизвестная ошибка");
  });
});
