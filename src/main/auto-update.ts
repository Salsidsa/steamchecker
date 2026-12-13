// Updates from the app's own GitHub releases, through electron-updater: it reads latest.yml from the newest release,
// downloads the installer when that names a newer version, checks the file's SHA-512 against latest.yml, and runs the
// installer silently.
//
// When: a check shortly after start-up and then every few hours; a newer version downloads by itself. Installing
// restarts the app, so it waits until that can't get in anybody's way: CS2 isn't running (a restart mid-match would drop
// the overlay's data) and the window isn't open. The person can also restart into it straight away, and a download
// that is waiting installs itself when the app quits anyway.
//
// An install "for all users" (Program Files) is the exception: its installer needs administrator rights, so Windows
// would ask for permission out of the blue, and with nobody there the app would just be gone. There the update only
// installs when the person presses the button (and sees Windows' prompt).

import type { UpdateStatus } from "../shared/types";

/** The part of electron-updater's AppUpdater used here: the real one in the app, a fake in tests. */
export interface Updater {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  /** With autoDownload the answer carries the download's promise: a failed download rejects it (and emits "error"). */
  checkForUpdates(): Promise<{ downloadPromise?: Promise<unknown> | null } | null | void>;
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void;
  on(event: UpdaterEvent, listener: (arg?: unknown) => void): unknown;
}

export type UpdaterEvent = "checking-for-update" | "update-not-available" | "update-available" | "download-progress" | "update-downloaded" | "error";

export interface AutoUpdateOptions {
  updater: Updater;
  onStatus: (status: UpdateStatus) => void;
  /** Whether a restart now would get in the way (CS2 runs, the window is in use). Throws or rejects: counts as busy. */
  busy: () => boolean | Promise<boolean>;
  /** Whether the installer can run without administrator rights (the install folder is the user's own). */
  silentInstall: boolean;
  /** Called right before the app quits for the installer: the windows must be let close (they hide to the tray otherwise). */
  beforeInstall: () => void;
  /** The installer couldn't be started after all: undo what beforeInstall did, the app keeps running. */
  installFailed?: () => void;
  log?: (line: string) => void;
  now?: () => number;
  /** First check after start-up (ms). */
  firstCheckMs?: number;
  /** Checks after that (ms). */
  everyMs?: number;
  /** With an update downloaded, how often to look whether it can be installed now (ms). */
  retryInstallMs?: number;
}

export const FIRST_CHECK_MS = 15_000;
export const CHECK_EVERY_MS = 3 * 60 * 60_000;
export const RETRY_INSTALL_MS = 60_000;
/** How much of an error message is kept: electron-updater's can carry whole HTTP answers. */
const MAX_ERROR_CHARS = 160;

export const INITIAL_UPDATE_STATUS: UpdateStatus = { state: "idle", version: null, percent: null, error: null, checkedAt: null, autoInstall: true };
export const UPDATES_OFF: UpdateStatus = { ...INITIAL_UPDATE_STATUS, state: "off" };

/** The version an update-available / update-downloaded event names, or null. */
function versionOf(info: unknown): string | null {
  const v = (info as { version?: unknown } | null | undefined)?.version;
  return typeof v === "string" && v ? v : null;
}

/** A short, single-line form of an error for the window. */
export function shortError(e: unknown): string {
  const text = e instanceof Error ? e.message : String(e ?? "");
  const line = text.split(/\r?\n/).find((l) => l.trim())?.trim() ?? "";
  if (!line) return "неизвестная ошибка";
  return line.length > MAX_ERROR_CHARS ? `${line.slice(0, MAX_ERROR_CHARS - 1)}…` : line;
}

export class AutoUpdate {
  private status: UpdateStatus;
  private checkTimer: NodeJS.Timeout | null = null;
  private everyTimer: NodeJS.Timeout | null = null;
  private installTimer: NodeJS.Timeout | null = null;
  private checking = false;
  private installing = false;
  private stopped = false;

  constructor(private readonly o: AutoUpdateOptions) {
    this.status = { ...INITIAL_UPDATE_STATUS, autoInstall: o.silentInstall };
    const u = o.updater;
    u.autoDownload = true;
    // Quitting with an update downloaded installs it, but not where that would bring up Windows' permission prompt.
    u.autoInstallOnAppQuit = o.silentInstall;
    u.on("checking-for-update", () => this.set({ state: "checking", error: null }));
    u.on("update-not-available", () => this.set({ state: "current", version: null, percent: null, error: null, checkedAt: this.now }));
    u.on("update-available", (info) => {
      this.set({ state: "downloading", version: versionOf(info), percent: 0, error: null, checkedAt: this.now });
      this.o.log?.(`update ${versionOf(info) ?? "?"} found, downloading`);
    });
    u.on("download-progress", (p) => {
      if (this.status.state !== "downloading") return;
      const percent = Number((p as { percent?: unknown } | undefined)?.percent);
      if (Number.isFinite(percent)) this.set({ percent: Math.max(0, Math.min(100, Math.round(percent))) });
    });
    u.on("update-downloaded", (info) => {
      this.set({ state: "ready", version: versionOf(info) ?? this.status.version, percent: 100, error: null });
      this.o.log?.(`update ${this.status.version ?? "?"} downloaded`);
      if (this.o.silentInstall) this.scheduleInstall(0);
    });
    u.on("error", (e) => this.fail(e));
  }

  get current(): UpdateStatus {
    return this.status;
  }

  private get now(): number {
    return (this.o.now ?? Date.now)();
  }

  start(): void {
    this.stop(); // started again after a failed install: no second set of timers
    this.stopped = false;
    this.o.onStatus(this.status);
    this.checkTimer = setTimeout(() => void this.check(), this.o.firstCheckMs ?? FIRST_CHECK_MS);
    this.everyTimer = setInterval(() => void this.check(), this.o.everyMs ?? CHECK_EVERY_MS);
  }

  stop(): void {
    this.stopped = true;
    for (const t of [this.checkTimer, this.installTimer]) if (t) clearTimeout(t);
    if (this.everyTimer) clearInterval(this.everyTimer);
    this.checkTimer = this.everyTimer = this.installTimer = null;
  }

  /** Asks GitHub now. Nothing to do while a check runs or a newer version is already on its way or downloaded. */
  async check(): Promise<void> {
    if (this.stopped || this.checking || this.status.state === "downloading" || this.status.state === "ready") return;
    this.checking = true;
    try {
      const result = await this.o.updater.checkForUpdates();
      // A failed download comes as the "error" event too; this only keeps its promise from going unhandled.
      result?.downloadPromise?.catch(() => {});
    } catch (e) {
      this.fail(e);
    } finally {
      this.checking = false;
    }
  }

  /** Restarts into the downloaded update now, whatever is running (the person asked). */
  installNow(): void {
    if (this.status.state !== "ready" || this.installing) return;
    this.installing = true;
    this.stop();
    this.o.log?.(`installing update ${this.status.version ?? "?"}`);
    this.o.beforeInstall();
    // Silent where it can be: no installer pages (the update keeps the install folder and the autostart choice). An install
    // for all users shows the installer, which asks Windows for permission. The app starts again either way.
    try {
      this.o.updater.quitAndInstall(this.o.silentInstall, true);
    } catch (e) {
      this.fail(e);
    }
  }

  private scheduleInstall(delay: number): void {
    if (this.stopped) return;
    if (this.installTimer) clearTimeout(this.installTimer);
    this.installTimer = setTimeout(() => void this.installWhenFree(), delay);
  }

  /** Installs the downloaded update unless now is a bad time; then looks again a little later. */
  private async installWhenFree(): Promise<void> {
    this.installTimer = null;
    if (this.stopped || this.status.state !== "ready" || this.installing) return;
    let busy = true;
    try {
      busy = await this.o.busy();
    } catch {
      /* can't tell: wait */
    }
    if (this.stopped) return;
    if (busy) this.scheduleInstall(this.o.retryInstallMs ?? RETRY_INSTALL_MS);
    else this.installNow();
  }

  private fail(e: unknown): void {
    const error = shortError(e);
    if (this.installing) {
      // The installer didn't start (electron-updater says so before the app would quit): the app keeps running, its
      // windows hide to the tray again, and the next check downloads the update anew.
      this.installing = false;
      this.o.log?.(`update failed: ${error}`);
      this.o.installFailed?.();
      this.set({ state: "error", percent: null, error });
      this.start();
      return;
    }
    // electron-updater reports a failure both as an "error" event and as the check's rejection: once is enough. A
    // downloaded update stays ready whatever a later check says.
    if (this.status.state === "error" && this.status.error === error) return;
    this.o.log?.(`update failed: ${error}`);
    if (this.status.state === "ready") return;
    this.set({ state: "error", percent: null, error });
  }

  private set(patch: Partial<UpdateStatus>): void {
    this.status = { ...this.status, ...patch };
    this.o.onStatus(this.status);
  }
}
