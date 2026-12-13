// Electron entry point: windows, IPC, the in-game overlay and the game data source.
//
//   electron .                     live data from Steam's players list + CS2's game-state feed (default)
//   electron . --replay            plays fixtures/premier-mirage.jsonl instead (no CS2 needed)
//   electron . --replay=<file>     plays a recording, e.g. one made with --record
//   ow-electron . --overwolf       Overwolf's CS2 game events and overlay (needs Overwolf's approval)
//   ... --record                   with --overwolf: saves Overwolf's CS2 data to <userData>/recordings
//   ... --minimized                started by Windows (autostart): into the tray without a notification
//
// Player data comes from Leetify's Public API (main/leetify.ts), csrep.gg (main/csrep.ts) and csst.at
// (main/leetify-hero.ts). The two websites sit behind Cloudflare and are read through Electron's own Chromium
// (main/browser-fetch.ts); when one wants the person to pass its check, the window offers a button for it.
//
// Hard rule: nothing here reads or changes CS2's memory, injects into it or hooks its drawing. The
// default overlay is an ordinary see-through, click-through window kept on top of the game, which works
// when CS2 runs in "Fullscreen Windowed" mode.

import { app, BrowserWindow, clipboard, ipcMain, Menu, nativeImage, Notification, safeStorage, screen, session, shell, Tray, utilityProcess, type UtilityProcess } from "electron";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { OVERWOLF_HOTKEYS } from "../shared/overwolf-hotkeys";
import type { AppState } from "../shared/types";
import { BrowserFetcher } from "./browser-fetch";
import { CSREP_API_KEY_PAGE } from "./csrep-api";
import { Controller, CSREP_HOST, CSST_HOST, type SettingsStore } from "./controller";
import { checkHeroRuntime, configureHero, CSST_READY, onHeroStatus, scrapeCsstAtProfiles } from "./leetify-hero";
import { keepClickThrough } from "./click-through";
import { linuxOverlayWindowOptions, overlayBounds, OVERLAY_SIZE } from "./overlay-window";
import { logLine, setLogFile } from "./logger";
import { playerCacheFileStore } from "./player-cache";
import { APP_USER_MODEL_ID, AUTOSTART_ARG, startupMode } from "./startup-mode";
import { RELEASES_URL } from "./repo";
import { startWebOverlayServer, WEB_OVERLAY_PORTS, type WebOverlayServer } from "./web-overlay-server";
import { shouldUseWaylandLayerShell, WaylandLayerOverlay } from "./wayland-overlay";
import { ensurePortableDataDir, portableDataDir } from "./portable";
import { settingsFileStore, type KeyCrypto } from "./settings-file";
import { AutoUpdate, UPDATES_OFF } from "./auto-update";
import { OverwolfSource, type OverwolfPackages } from "./game/overwolf";
import { record } from "./game/recorder";
import { ReplaySource } from "./game/replay";
import { CS2_GAME_ID, type GameSource } from "./game/source";
import { SteamSource } from "./game/steam";
import { SirenIgnoreList, SIREN_IGNORE_FILE } from "./siren-ignore";
import type { CoplayResult } from "./steam/coplay";
import { FRIENDS_WINDOW_URL, FriendsWindowOpener } from "./steam/friends-window";
import { installGsiConfig, newGsiToken, readActiveSteamId, startGsiServer } from "./steam/gsi";
import { isCs2Running } from "./steam/process";
import { cefHint, detectCef, findCs2ConsoleLog, friendsHint, profileFallbackWanted, systemCefIo, systemConsoleLog, type CefCapability, type ConsoleLogCapability } from "./steam/capabilities";
import { MiniprofileStatus } from "./steam/miniprofile";
import { watchStatusBlocks } from "./steam/console-log";
import { FriendNameDirectory } from "./steam/friend-names";
import { findFriendsTarget, listDebugTargets, readFriendUi } from "./steam/steam-ui";

// Overwolf's overlay keeps the default hotkeys (none is bound in CS2 by default); the app's own overlay
// window uses the ones chosen in Settings.
// const HOTKEY = { label: DEFAULT_HOTKEYS.lobby, code: "F2", accelerator: DEFAULT_HOTKEYS.lobby };
// const DETAIL_HOTKEY = { label: DEFAULT_HOTKEYS.detail, code: "F7", accelerator: DEFAULT_HOTKEYS.detail };
// const CYCLE_HOTKEY = { label: DEFAULT_HOTKEYS.cycle, code: "F6", accelerator: DEFAULT_HOTKEYS.cycle };
// const PREVIOUS_HOTKEY = { label: DEFAULT_HOTKEYS.previous, code: "Shift+F6", accelerator: DEFAULT_HOTKEYS.previous };
const HOTKEY = OVERWOLF_HOTKEYS.lobby;
const DETAIL_HOTKEY = OVERWOLF_HOTKEYS.detail;
const CYCLE_HOTKEY = OVERWOLF_HOTKEYS.cycle;
const PREVIOUS_HOTKEY = OVERWOLF_HOTKEYS.previous;

const root = join(__dirname, "..", "..");
const rendererDir = join(root, "dist", "renderer");
const preload = join(__dirname, "preload.js");

function arg(name: string): string | true | undefined {
  for (const a of process.argv) {
    if (a === `--${name}`) return true;
    if (a.startsWith(`--${name}=`)) return a.slice(name.length + 3);
  }
  return undefined;
}

/** The OS keychain, as far as settings.json is concerned. */
const keychain: KeyCrypto = {
  isAvailable: () => safeStorage.isEncryptionAvailable(),
  encrypt: (plain) => safeStorage.encryptString(plain).toString("base64"),
  decrypt: (base64) => safeStorage.decryptString(Buffer.from(base64, "base64")),
};

/** settings.json in the app's data folder (main/settings-file.ts). */
const settingsPath = () => join(app.getPath("userData"), "settings.json");

/** The API keys are encrypted with the OS keychain when available. */
function settingsStore(): SettingsStore {
  return settingsFileStore(settingsPath(), keychain);
}

function overwolfPackages(): OverwolfPackages | undefined {
  return (app as unknown as { overwolf?: { packages?: OverwolfPackages } }).overwolf?.packages;
}

const useOverwolf = !!arg("overwolf") && !arg("replay");

function gameSource(): GameSource {
  const replay = arg("replay");
  if (replay) {
    const file = typeof replay === "string" ? replay : join(root, "fixtures", "premier-mirage.jsonl");
    return ReplaySource.fromFile(file, { loopPauseMs: 15_000 });
  }
  const packages = overwolfPackages();
  if (useOverwolf && packages) return new OverwolfSource(packages);
  return steamSource();
}

/** The Steam-overlay page's token in <userData>/web-overlay.json: kept, so the page pinned in Steam keeps working. */
function webOverlayToken(): string {
  const file = join(app.getPath("userData"), "web-overlay.json");
  try {
    const t = JSON.parse(readFileSync(file, "utf8")).token;
    if (typeof t === "string" && /^[\w-]{32,}$/.test(t)) return t;
  } catch {
    /* first start */
  }
  const token = randomBytes(24).toString("base64url");
  writeFileSync(file, JSON.stringify({ token }), { mode: 0o600 });
  return token;
}

/** A random token in <userData>/gsi.json, so only CS2 (reading our cfg file) can post game state. */
function gsiToken(): string {
  const file = join(app.getPath("userData"), "gsi.json");
  try {
    const t = JSON.parse(readFileSync(file, "utf8")).token;
    if (typeof t === "string" && t.length >= 16) return t;
  } catch {
    /* first start */
  }
  const token = newGsiToken();
  writeFileSync(file, JSON.stringify({ token }));
  return token;
}

/** The "open Steam's friends list for me" setting; the controller exists once the app is ready. */
const autoOpenFriendsList = (): boolean => controller?.state.autoOpenFriendsList ?? true;

// The Steam Web API key for matching `status` names to all friends is the controller's (the Settings key, else
// STEAM_API_KEY), asked each time so a key saved or removed in Settings counts at once, and the Steam ID the friends
// list is asked about. The directory keeps its answer per key and account.
let nameLocal: string | null = null;
const friendNameDirectory = new FriendNameDirectory(() => controller?.steamKey ?? null, () => nameLocal);

// One look at what Steam and CS2 allow, shared by the hint and the mini-profile fallback, at most every 10 seconds.
const miniprofile = new MiniprofileStatus();
let capsMemo: { at: number; sessionStartMs: number | null; value: Promise<{ cef: CefCapability; log: ConsoleLogCapability }> } | null = null;
function capabilities(sessionStartMs: number | null): Promise<{ cef: CefCapability; log: ConsoleLogCapability }> {
  if (!capsMemo || Date.now() - capsMemo.at > 10_000 || capsMemo.sessionStartMs !== sessionStartMs)
    capsMemo = { at: Date.now(), sessionStartMs, value: (async () => ({ cef: await detectCef(systemCefIo()), log: systemConsoleLog(sessionStartMs) }))() };
  return capsMemo.value;
}

function steamSource(): SteamSource {
  const token = gsiToken();
  let gsiProblem: string | null = null;
  try {
    const r = installGsiConfig(token);
    if (r.status === "not-found")
      gsiProblem = "Не найдена папка CS2, поэтому приложение не узнает о начале матча. Список игроков Steam при этом читается.";
    else if (r.status === "installed")
      gsiProblem = "Если CS2 уже запущена, перезапустите её один раз, чтобы она подхватила файл game-state приложения.";
  } catch (e) {
    gsiProblem = `Не удалось записать файл game-state для CS2: ${e instanceof Error ? e.message : e}`;
  }
  return new SteamSource({
    scan: scanCoplay,
    // Known before CS2's game-state feed says anything, and whether CS2 runs at all (a closed game has no match).
    localSteamId: readActiveSteamId,
    cs2Running: isCs2Running,
    // Friends in the same match are found through Steam's friends list when Steam was started with -cef-enable-debugging.
    uiStatus: () => readFriendUi(), // Steam's debug port, 8080
    // ... and Steam's friends list window is opened when it is closed (the "open it for me" setting), once when the app
    // starts and in a match's warm-up.
    friendsWindow: new FriendsWindowOpener({
      open: (url) => {
        if (url === FRIENDS_WINDOW_URL) return shell.openExternal(url);
      },
      windowState: async () => {
        const r = await listDebugTargets();
        return !r.ok ? "unreachable" : findFriendsTarget(r.targets) ? "open" : "closed";
      },
      enabled: autoOpenFriendsList,
    }),
    friendsListHint: async () => cefHint(await detectCef(systemCefIo()), autoOpenFriendsList()),
    // The user runs `status` in CS2's console (CS2 launched with -condebug): the players it lists are matched to friends.
    listenStatus: (onBlock) => {
      const path = findCs2ConsoleLog();
      if (!path) return () => {};
      const w = watchStatusBlocks(path, onBlock);
      return () => w.stop();
    },
    friendNames: (local) => {
      nameLocal = local;
      return friendNameDirectory.get();
    },
    // While friends are playing CS2 and the match has an empty slot, say what would find them.
    friendsHint: async (ctx) => friendsHint({ ...(await capabilities(ctx.sessionStartMs)), statusSeen: ctx.statusSeen, autoOpen: autoOpenFriendsList() }),
    // The fallback, only when neither Steam's debug port nor CS2's console.log is in use: friends on our map from their
    // Steam profile (up to ~10 minutes old), shown as a guess.
    friendStatus: (steamId) => miniprofile.get(steamId),
    profileFallback: async (ctx) => profileFallbackWanted({ ...(await capabilities(ctx.sessionStartMs)), nowMs: Date.now() }),
    listen: (onState) => {
      const server = startGsiServer(token, onState);
      return () => server.close();
    },
    gsiProblem,
  });
}

let coplayWorker: UtilityProcess | null = null;
let coplaySeq = 0;
const coplayPending = new Map<number, {
  resolve: (r: CoplayResult) => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout;
}>();

function ensureCoplayWorker(): UtilityProcess {
  if (coplayWorker) return coplayWorker;
  const child = utilityProcess.fork(join(__dirname, "steam", "coplay-worker.js"), [], { serviceName: "Steam players list" });
  child.on("message", (m: { id?: number; ok: boolean; result?: CoplayResult; error?: string }) => {
    const entry = typeof m.id === "number" ? coplayPending.get(m.id) : undefined;
    if (!entry) return;
    coplayPending.delete(m.id!);
    clearTimeout(entry.timer);
    if (m.ok && m.result) entry.resolve(m.result);
    else entry.reject(new Error(m.error ?? "Couldn't read Steam's players list."));
  });
  child.on("exit", (code) => {
    if (coplayWorker === child) coplayWorker = null;
    for (const [id, entry] of coplayPending) {
      coplayPending.delete(id);
      clearTimeout(entry.timer);
      entry.reject(new Error(`Не удалось прочитать список игроков Steam (код ${code}).`));
    }
  });
  coplayWorker = child;
  return child;
}

function stopCoplayWorker(): void {
  if (!coplayWorker) return;
  const child = coplayWorker;
  coplayWorker = null;
  child.kill();
}

/** Reads Steam's players list in a persistent utility process (steam/coplay-worker.ts). */
function scanCoplay(localSteamId: string | null): Promise<CoplayResult> {
  return new Promise((resolve, reject) => {
    const id = ++coplaySeq;
    const child = ensureCoplayWorker();
    const timer = setTimeout(() => {
      coplayPending.delete(id);
      stopCoplayWorker(); // reset wedged worker
      reject(new Error("Steam не ответил. Steam запущен и вход выполнен?"));
    }, 10_000);
    coplayPending.set(id, { resolve, reject, timer });
    child.postMessage({ id, localSteamId });
  });
}

let desktop: BrowserWindow | null = null;
let overlayWin: BrowserWindow | null = null;
let waylandOverlay: WaylandLayerOverlay | null = null;
let controller: Controller;
/** The player list for the Steam overlay's browser, on 127.0.0.1 (main/web-overlay-server.ts). */
let webOverlay: WebOverlayServer | null = null;

/** The siren ignore list in the app's data folder (main/siren-ignore.ts); made when the app starts. */
let sirenIgnore: SirenIgnoreList | null = null;

function webPreferences() {
  return { preload, contextIsolation: true, sandbox: true, nodeIntegration: false };
}

function load(win: BrowserWindow, page: "index" | "overlay") {
  const dev = arg("dev-ui");
  if (typeof dev === "string") void win.loadURL(`${dev.replace(/\/$/, "")}/${page}.html`);
  else void win.loadFile(join(rendererDir, `${page}.html`));
}

/** True once the person chose to quit (tray menu): closing the window then really closes it. */
let quitting = false;
let tray: Tray | null = null;

function createDesktopWindow(showNow: boolean) {
  desktop = new BrowserWindow({
    width: 880, height: 680, minWidth: 640, minHeight: 520,
    title: "SteamChecker", backgroundColor: "#0d1014", show: false,
    icon: join(root, "assets", "icon.png"),
    autoHideMenuBar: true,
    webPreferences: webPreferences(),
  });
  // The app lives in the tray: the window opens from its icon (in development it opens at once).
  if (showNow) desktop.once("ready-to-show", () => desktop?.show());
  // Windows shutting down or logging off: let the window really close, or the app would hold the shutdown up.
  const letClose = () => { quitting = true; };
  desktop.on("query-session-end", letClose);
  desktop.on("session-end", letClose);
  // Closing the window hides it to the tray: the lookups and the Steam-overlay page keep going.
  desktop.on("close", (e) => {
    if (quitting) return;
    e.preventDefault();
    desktop?.hide();
  });
  desktop.on("closed", () => {
    desktop = null;
    app.quit();
  });
  lockNavigation(desktop);
  load(desktop, "index");
}

/** A Windows notification, where the system has them. */
function notify(title: string, body: string): void {
  if (Notification.isSupported()) new Notification({ title, body }).show();
}

/** The longest text the window may put on the clipboard (an address or a Steam ID is far shorter). */
const MAX_CLIPBOARD_CHARS = 2_000;

let updates: AutoUpdate | null = null;

/**
 * Whether the app's own folder takes new files without administrator rights: true for an install for the current user
 * (the installer's default, %LOCALAPPDATA%\Programs), false in Program Files. Tried for real: on Windows, Node's
 * access check only looks at the read-only flag, not at who may write.
 */
function installFolderWritable(): boolean {
  const probe = join(dirname(process.execPath), `.update-probe-${process.pid}`);
  try {
    writeFileSync(probe, "");
    rmSync(probe, { force: true });
    return true;
  } catch {
    return false;
  }
}

/**
 * Updates from the GitHub releases (main/auto-update.ts), for the installed Windows app only: a development build or the
 * portable zip has no installer to run. A downloaded update installs itself while CS2 is closed and the window isn't
 * open (it lives in the tray then), and the app starts again.
 */
function startUpdates(ctrl: Controller): void {
  const installed = app.isPackaged && process.platform === "win32" && !portableData;
  if (!installed) {
    ctrl.setUpdateStatus(UPDATES_OFF);
    return;
  }
  // Loaded only here: electron-updater reads the app's packaging on first use.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { autoUpdater } = require("electron-updater") as typeof import("electron-updater");
  autoUpdater.logger = { info: () => {}, debug: () => {}, warn: (m: unknown) => logLine(`updater: ${String(m)}`), error: () => {} };
  updates = new AutoUpdate({
    updater: autoUpdater,
    onStatus: (st) => ctrl.setUpdateStatus(st),
    // The window open on screen (focused or not, on any monitor) is in use; hidden in the tray or minimized it isn't.
    busy: async () => ctrl.state.game.running || windowOnScreen() || (await isCs2Running()),
    silentInstall: installFolderWritable(),
    // The windows hide to the tray on close; they must really close for the installer to run.
    beforeInstall: () => { quitting = true; },
    installFailed: () => { quitting = false; },
    log: logLine,
  });
  updates.start();
}

/** The app's window is up on screen. */
function windowOnScreen(): boolean {
  return !!desktop && !desktop.isDestroyed() && desktop.isVisible() && !desktop.isMinimized();
}

/** Brings the window up (from the tray, or when the app is started again). */
function showDesktop(): void {
  if (!desktop || desktop.isDestroyed()) return;
  if (desktop.isMinimized()) desktop.restore();
  desktop.show();
  desktop.focus();
}

/** The tray icon: a click opens the window; its menu also copies the Steam-overlay page's address, or quits. */
function createTray(): void {
  const icon = nativeImage.createFromPath(join(root, "assets", "icon.png")).resize({ width: 16, height: 16 });
  tray = new Tray(icon);
  tray.setToolTip("SteamChecker");
  const menu = () => Menu.buildFromTemplate([
    { label: "Открыть SteamChecker", click: showDesktop },
    {
      label: "Скопировать адрес для оверлея Steam",
      enabled: !!controller?.state.webOverlayUrl,
      click: () => {
        const url = controller?.state.webOverlayUrl;
        if (!url) return;
        clipboard.writeText(url);
        notify("Адрес скопирован", "Вставьте его в адресную строку браузера оверлея Steam (Shift+Tab → веб-браузер).");
      },
    },
    { type: "separator" },
    { label: "Выход", click: () => { quitting = true; app.quit(); } },
  ]);
  tray.on("click", showDesktop);
  // Built when it opens, so "copy" is enabled as soon as the page is up.
  tray.on("right-click", () => tray?.popUpContextMenu(menu()));
}

/** Opens only validated http(s) URLs in the user's browser. */
function openSafeExternal(raw: string): void {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === "https:" || (parsed.protocol === "http:" && !app.isPackaged)) {
      void shell.openExternal(parsed.toString());
    }
  } catch {
    // Ignore malformed URLs.
  }
}

/** Pages stay inside the app; links open in the user's browser. */
function lockNavigation(win: BrowserWindow) {
  win.webContents.setWindowOpenHandler(({ url }) => {
    openSafeExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.webContents.on("will-attach-webview", (e) => e.preventDefault());
}

// ------------------------------------------------------------------ overlay

function setupOverlay(): AppState["overlay"] {
  const base = {
    hotkey: HOTKEY.label, detailHotkey: DETAIL_HOTKEY.label, cycleHotkey: CYCLE_HOTKEY.label, previousHotkey: PREVIOUS_HOTKEY.label,
    visible: false, view: "lobby" as const, focusSlot: null, siren: true,
    sirenVolume: 0.22, sirenThreshold: "high" as const, opacity: 0.92, scale: 1, autoHideOnLive: true,
    tabHeld: false, showOnTab: true, side: "right" as const,
  };
  const packages = overwolfPackages() as any;
  if (useOverwolf && packages) {
    // The overlay package arrives with 'ready'; until then (or without approval) there is no in-game overlay.
    if (packages.overlay) startOverwolfOverlay(packages.overlay);
    else packages.on("ready", (_e: unknown, name: string) => {
      if (name === "overlay") startOverwolfOverlay(packages.overlay);
    });
    return { ...base, mode: "overwolf" };
  }
  // Our own see-through window on top of the game, with global hotkeys (registered by the controller).
  app.whenReady().then(() => createOverlayWindow());
  return { ...base, mode: "window" };
}

function startOverwolfOverlay(overlayApi: any) {
  overlayApi.registerGames({ gamesIds: [CS2_GAME_ID] });
  overlayApi.on("game-launched", (event: { inject: () => void }, gameInfo: { classId?: number }) => {
    if (gameInfo?.classId === CS2_GAME_ID) event.inject();
  });
  overlayApi.on("game-injected", async () => {
    if (overlayWin && !overlayWin.isDestroyed()) return;
    const ow = await overlayApi.createWindow({
      name: "lobby",
      ...OVERLAY_SIZE,
      x: 24, y: 120,
      show: false,
      transparent: true,
      frame: false,
      resizable: false,
      // Display only: mouse and keyboard keep going to the game.
      passthrough: "passThrough",
      zOrder: "topMost",
      dpiAware: true,
      webPreferences: webPreferences(),
    });
    overlayWin = ow.window;
    overlayWin!.on("closed", () => (overlayWin = null));
    load(overlayWin!, "overlay");
    syncOverlay();
  });
  overlayApi.on("game-exit", () => {
    overlayWin?.destroy();
    overlayWin = null;
    controller?.setOverlayVisible(false);
  });
  for (const [name, hk, fn] of [
    ["toggle-lobby", HOTKEY, () => controller?.toggleOverlay()],
    ["toggle-detail", DETAIL_HOTKEY, () => controller?.toggleDetail()],
    ["cycle-player", CYCLE_HOTKEY, () => controller?.cyclePlayer()],
    ["previous-player", PREVIOUS_HOTKEY, () => controller?.previousPlayer()],
  ] as const)
    overlayApi.hotkeys.register(
      { name, keyCode: hk.code, modifiers: { shift: hk.accelerator.startsWith("Shift+") }, passthrough: false },
      (_hk: unknown, state: string) => {
        if (state === "pressed") fn();
      },
    );
}

function waylandOverlayBinPath(): string {
  return app.isPackaged
    ? join(process.resourcesPath, "app.asar.unpacked", "dist", "wayland-overlay")
    : join(root, "dist", "wayland-overlay");
}

/** Created hidden at start-up, so the siren can play before the overlay is shown. */
function createOverlayWindow(): BrowserWindow {
  if (overlayWin && !overlayWin.isDestroyed()) return overlayWin;
  const bounds = overlayBounds(screen.getPrimaryDisplay().workArea);
  const waylandBin = waylandOverlayBinPath();
  if (shouldUseWaylandLayerShell(process.env, process.platform, existsSync(waylandBin))) {
    overlayWin = new BrowserWindow({
      ...bounds,
      frame: false, transparent: true, show: false,
      webPreferences: { ...webPreferences(), offscreen: true, backgroundThrottling: false, autoplayPolicy: "no-user-gesture-required" },
    });
    waylandOverlay = new WaylandLayerOverlay(waylandBin, bounds);
    overlayWin.webContents.setFrameRate(30);
    overlayWin.webContents.on("paint", (_e, _dirty, image) => {
      const { width, height } = image.getSize();
      waylandOverlay?.sendFrame(width, height, image.toBitmap());
    });
    overlayWin.on("closed", () => {
      overlayWin = null;
      waylandOverlay?.dispose();
      waylandOverlay = null;
    });
    lockNavigation(overlayWin);
    load(overlayWin, "overlay");
    return overlayWin;
  }

  overlayWin = new BrowserWindow({
    ...bounds,
    ...linuxOverlayWindowOptions(),
    frame: false, transparent: true, resizable: false, movable: false, alwaysOnTop: true, skipTaskbar: true,
    focusable: false, hasShadow: false, show: false,
    webPreferences: { ...webPreferences(), backgroundThrottling: false, autoplayPolicy: "no-user-gesture-required" },
  });
  // Above a fullscreen-windowed game, and every click goes through to the game.
  overlayWin.setAlwaysOnTop(true, "screen-saver");
  keepClickThrough(overlayWin);
  overlayWin.on("closed", () => (overlayWin = null));
  lockNavigation(overlayWin);
  load(overlayWin, "overlay");
  return overlayWin;
}

/**
 * The app's own overlay window never shows: CS2 in exclusive fullscreen would hide it anyway, and the list lives in the
 * Steam overlay's browser (web-overlay-server.ts). The window stays, hidden, to play the siren.
 */
function syncOverlay() {
  const win = overlayWin && !overlayWin.isDestroyed() ? overlayWin : null;
  if (win?.isVisible()) win.hide();
  if (waylandOverlay?.visible) waylandOverlay.hide();
}

// ------------------------------------------------------------------ app

/**
 * Development aid: with SC_SNAPSHOT_DIR set, the window and the overlay are saved as PNGs there every 10 seconds, so a
 * change can be looked at without sitting in front of the screen. Off unless the variable is set.
 */
function snapshotWindows(dir: string | undefined): void {
  if (!dir) return;
  const shoot = async (win: BrowserWindow | null, name: string) => {
    if (!win || win.isDestroyed()) return;
    try {
      writeFileSync(join(dir, `${name}.png`), (await win.webContents.capturePage()).toPNG());
    } catch {
      /* a window that is closing has nothing to capture */
    }
  };
  setInterval(() => {
    void shoot(desktop, "desktop");
    if (overlayWin?.isVisible()) void shoot(overlayWin, "overlay");
  }, 10_000);
}

/** Starting with Windows, minimized: a login item for the installed app or the extracted portable folder (Windows
 *  matches it by path and args, so a moved portable folder needs it switched off and on again). */
const STARTUP_ARGS = [AUTOSTART_ARG];
const startup = {
  get: () => app.getLoginItemSettings({ args: STARTUP_ARGS }).openAtLogin,
  set: (on: boolean) => app.setLoginItemSettings({ openAtLogin: on, args: STARTUP_ARGS }),
};

// The portable zip keeps its data beside the exe (main/portable.ts). Electron wants the folders set before anything
// asks for them, and before the single-instance lock, which is per data folder.
const portableData = portableDataDir(dirname(process.execPath));
if (portableData && ensurePortableDataDir(portableData)) {
  app.setPath("userData", portableData);
  app.setPath("sessionData", portableData);
}

// The same id as the installer's shortcuts: it names the autostart entry (the installer's checkbox writes that one too).
if (process.platform === "win32") app.setAppUserModelId(APP_USER_MODEL_ID);

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // Started again (the desktop shortcut) while it already runs in the tray: open the window.
  app.on("second-instance", showDesktop);
  app.on("before-quit", () => { quitting = true; });

  const overlay = setupOverlay();

  app.whenReady().then(() => {
    session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    setLogFile(join(app.getPath("userData"), "steamchecker.log"));
    logLine(`SteamChecker ${app.getVersion()} started`);
    const source = gameSource();
    if (arg("record")) console.log("recording to", record(source, join(app.getPath("userData"), "recordings")));
    // csrep.gg and csst.at: Chromium's network stack with the cookies of a session that has passed Cloudflare's check.
    const sites = new BrowserFetcher({
      onStatus: (host, status) => {
        logLine(`site ${host}: ${status}`);
        if (!controller) return;
        if (status === "needs-check") controller.siteNeedsVerification(host);
        else controller.siteVerified(host);
      },
    });
    configureHero({
      fetchImpl: sites.fetch,
      // Premier on csst.at loads in the browser: such a page is opened in a hidden window of the same session.
      renderImpl: async (url) => (await sites.renderPage(url, CSST_READY, 12_000))?.html ?? null,
    });
    sirenIgnore = new SirenIgnoreList(join(app.getPath("userData"), SIREN_IGNORE_FILE));
    sirenIgnore.ensureFile();
    controller = new Controller({
      version: app.getVersion(),
      source,
      store: settingsStore(),
      lobby: {
        cacheStore: playerCacheFileStore(join(app.getPath("userData"), "player-cache.json")),
      },
      envKey: process.env.LEETIFY_API_KEY?.trim() || null,
      steamApiKey: process.env.STEAM_API_KEY?.trim() || null,
      flaresolverrUrl: process.env.FLARESOLVERR_URL?.trim() || null,
      faceitKey: process.env.FACEIT_API_KEY?.trim() || null,
      csrepFetchImpl: sites.fetch as typeof fetch,
      csst: (steamIds) => scrapeCsstAtProfiles(steamIds),
      overlay,
      // Store (MSIX) installs can't add a plain login item, so they don't offer it.
      startup: app.isPackaged && process.platform === "win32" && !process.windowsStore ? startup : undefined,
      sirenIgnore: () => sirenIgnore!.ids(),
    });
    controller.on("state", (s) => {
      for (const w of [desktop, overlayWin]) if (w && !w.isDestroyed()) w.webContents.send("state", s);
      syncOverlay();
    });

    ipcMain.handle("state:get", () => controller.state);
    ipcMain.handle("leetify:set-key", (_e, key: unknown) => (typeof key === "string" ? controller.setApiKey(key) : false));
    ipcMain.handle("leetify:clear-key", () => controller.clearApiKey());
    ipcMain.handle("hotkey:set", (_e, which: unknown, hotkey: unknown) =>
      (which === "lobby" || which === "detail" || which === "cycle" || which === "previous") && typeof hotkey === "string" ? controller.setHotkey(which, hotkey) : false);
    ipcMain.handle("hotkey:reset", () => controller.resetHotkeys());
    ipcMain.handle("startup:set", (_e, on: unknown) => controller.setStartWithWindows(on === true));
    ipcMain.handle("friends-window:set", (_e, on: unknown) => controller.setAutoOpenFriendsList(on === true));
    ipcMain.handle("hotkey:pause", () => {}); // no hotkeys any more: the list is used with the mouse
    ipcMain.handle("overlay:toggle", () => controller.toggleOverlay());
    ipcMain.handle("overlay:detail", () => controller.toggleDetail());
    ipcMain.handle("overlay:cycle", () => controller.cyclePlayer());
    ipcMain.handle("overlay:previous", () => controller.previousPlayer());
    ipcMain.handle("siren:set", (_e, on: unknown) => controller.setSiren(on === true));
    ipcMain.handle("siren:set-volume", (_e, volume: unknown) => {
      if (typeof volume === "number") controller.setSirenVolume(volume);
    });
    ipcMain.handle("siren:set-threshold", (_e, threshold: unknown) => {
      if (threshold === "high" || threshold === "very_high") controller.setSirenThreshold(threshold);
    });
    ipcMain.handle("overlay:set-opacity", (_e, opacity: unknown) => {
      if (typeof opacity === "number") controller.setOverlayOpacity(opacity);
    });
    ipcMain.handle("overlay:set-scale", (_e, scale: unknown) => {
      if (typeof scale === "number") controller.setOverlayScale(scale);
    });
    ipcMain.handle("overlay:set-auto-hide", (_e, on: unknown) => controller.setAutoHideOnLive(on === true));
    ipcMain.handle("overlay:set-show-on-tab", (_e, on: unknown) => controller.setShowOnTab(on === true));
    ipcMain.handle("overlay:set-side", (_e, side: unknown) => {
      if (side === "left" || side === "right") controller.setOverlaySide(side);
    });
    ipcMain.handle("siren:test", () => controller.testSiren());
    ipcMain.handle("siren:open-ignore-list", async () => {
      if (!sirenIgnore) return;
      sirenIgnore.ensureFile(); // in case it was deleted
      const failed = await shell.openPath(sirenIgnore.file); // "" when a program took it; no program for .txt: show where it is
      if (failed) shell.showItemInFolder(sirenIgnore.file);
    });
    ipcMain.handle("player:open", (_e, steamId: unknown) => {
      const url = controller.playerUrl(String(steamId ?? ""));
      if (url) openSafeExternal(url);
    });
    ipcMain.handle("player:add", (_e, input: unknown) => (typeof input === "string" ? controller.addPlayer(input) : false));
    ipcMain.handle("player:remove", (_e, steamId: unknown) => { if (typeof steamId === "string") controller.removePlayer(steamId); });
    ipcMain.handle("leetify:open", () => {
      openSafeExternal("https://leetify.com/");
    });
    ipcMain.handle("leetify:developer", () => {
      openSafeExternal("https://leetify.com/app/developer");
    });
    ipcMain.handle("steam:set-key", (_e, key: unknown) =>
      (typeof key === "string" ? controller.setSteamApiKey(key) : false));
    ipcMain.handle("steam:clear-key", () => controller.clearSteamApiKey());
    ipcMain.handle("steam:open-developer", () => {
      openSafeExternal("https://steamcommunity.com/dev/apikey");
    });
    ipcMain.handle("csrep:set-proxy", (_e, url: unknown) =>
      (typeof url === "string" ? controller.setFlaresolverrUrl(url) : false));
    ipcMain.handle("csrep:clear-proxy", () => controller.clearFlaresolverrUrl());
    ipcMain.handle("csrep:set-enabled", (_e, on: unknown) => controller.setCsrepEnabled(on === true));
    ipcMain.handle("csrep:set-key", (_e, key: unknown) => (typeof key === "string" ? controller.setCsrepApiKey(key) : false));
    ipcMain.handle("csrep:clear-key", () => controller.clearCsrepApiKey());
    ipcMain.handle("csrep:open-key-page", () => openSafeExternal(CSREP_API_KEY_PAGE));
    ipcMain.handle("csrep:open-player", (_e, steamId: unknown) => {
      const url = controller.csrepPlayerUrl(String(steamId ?? ""));
      if (url) openSafeExternal(url);
    });
    ipcMain.handle("csst:open-player", (_e, steamId: unknown) => {
      const url = controller.csstPlayerUrl(String(steamId ?? ""));
      if (url) openSafeExternal(url);
    });
    // Only these two sites: the window can't make the app open anything else in its browser session.
    ipcMain.handle("site:verify", async (e, host: unknown) => {
      if (e.sender !== desktop?.webContents) return false; // the app's window asks, never the overlay
      if (host !== CSREP_HOST && host !== CSST_HOST) return false;
      const passed = await sites.verify(`https://${host}/`);
      logLine(`check ${host} by the person: ${passed ? "passed" : "not passed"}`);
      if (passed) controller.siteVerified(host);
      return passed;
    });
    ipcMain.handle("faceit:set-key", (_e, key: unknown) =>
      (typeof key === "string" ? controller.setFaceitApiKey(key) : false));
    ipcMain.handle("faceit:clear-key", () => controller.clearFaceitApiKey());
    ipcMain.handle("faceit:open-developer", () => {
      openSafeExternal("https://developers.faceit.com/");
    });
    // Only the app's own window: the overlay window shares the preload, and must not restart the app mid-match.
    ipcMain.handle("update:check", (e) => {
      if (e.sender === desktop?.webContents) return updates?.check();
    });
    ipcMain.handle("update:install", (e) => {
      if (e.sender === desktop?.webContents) updates?.installNow();
    });
    ipcMain.handle("update:open-releases", () => {
      openSafeExternal(RELEASES_URL);
    });
    ipcMain.handle("clipboard:write", (e, text: unknown) => {
      if (e.sender !== desktop?.webContents || typeof text !== "string" || text.length === 0 || text.length > MAX_CLIPBOARD_CHARS) return false;
      clipboard.writeText(text);
      return true;
    });

    // The window follows the fallback's status, and a broken one shows up now, not at the first unknown player.
    onHeroStatus((s) => controller.setFallback(s));
    // An autostart entry an earlier build may have written under Electron's default name: the one that counts now is
    // named after APP_USER_MODEL_ID (Settings and the installer's checkbox).
    if (app.isPackaged && process.platform === "win32")
      app.setLoginItemSettings({ openAtLogin: false, name: "electron.app.SteamChecker", args: STARTUP_ARGS });
    const mode = startupMode(process.argv, app.isPackaged);
    createDesktopWindow(mode.showWindow);
    try {
      createTray();
    } catch (e) {
      // No tray icon: the window is the only way in, so it opens.
      logLine(`tray icon not created: ${e instanceof Error ? e.message : e}`);
      desktop?.once("ready-to-show", showDesktop);
    }
    if (mode.notify) notify("SteamChecker запущен", "Программа работает в трее. Нажмите на значок, чтобы открыть окно.");
    if (mode.updated) notify(`SteamChecker обновлён до ${app.getVersion()}`, "Программа работает в трее, как и раньше.");
    controller.start();
    // CS2 in exclusive fullscreen hides every window over it; Steam's own overlay doesn't. The list is served as a page for
    // its browser (Shift+Tab -> web browser -> pin), on this PC only.
    startWebOverlayServer({ token: webOverlayToken(), ports: WEB_OVERLAY_PORTS, staticDir: rendererDir, getState: () => controller.state })
      .then((s) => {
        webOverlay = s;
        controller.setWebOverlayUrl(s.url);
        logLine(`Steam-overlay page on port ${new URL(s.url).port}`);
      })
      .catch((e: unknown) => logLine(`Steam-overlay page not started: ${e instanceof Error ? e.message : e}`));
    void checkHeroRuntime();
    // Find out now, on the desktop, whether csrep.gg wants its check passed, rather than in the first match.
    if (controller.csrep.enabled && !controller.csrep.apiKey)
      void sites.fetch(`https://${CSREP_HOST}/`, { headers: { Accept: "text/html" } }).then((r) => r.body?.cancel()).catch(() => {});
    startUpdates(controller);
    snapshotWindows(process.env.SC_SNAPSHOT_DIR);
  });

  app.on("will-quit", () => {
    tray?.destroy();
    tray = null;
    webOverlay?.close();
    waylandOverlay?.dispose();
    waylandOverlay = null;
    stopCoplayWorker();
    controller?.stop();
  });
  app.on("window-all-closed", () => app.quit());
}
