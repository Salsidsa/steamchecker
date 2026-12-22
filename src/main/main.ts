// Electron entry point: the window, the tray, IPC, the page for the Steam overlay and the game data source.
//
//   electron .                     live data from Steam's players list + CS2's game-state feed (default)
//   electron . --replay            plays fixtures/premier-mirage.jsonl instead (no CS2 needed)
//   electron . --replay=<file>     plays a recording, e.g. one made with --record
//   ow-electron . --overwolf       Overwolf's CS2 game events (needs Overwolf's approval)
//   ... --record                   with --overwolf: saves Overwolf's CS2 data to <userData>/recordings
//   ... --minimized                started by Windows (autostart): into the tray without a notification
//
// Player data comes from Leetify's Public API (main/leetify.ts), csrep.gg (main/csrep.ts) and csst.at
// (main/csst.ts). The two websites sit behind Cloudflare and are read through Electron's own Chromium
// (main/browser-fetch.ts); when one wants the person to pass its check, the window offers a button for it.
//
// Hard rule: nothing here reads or changes CS2's memory, injects into it or hooks its drawing. In the game the player list
// is a page in Steam's own overlay browser (main/web-overlay-server.ts).

import { app, BrowserWindow, clipboard, ipcMain, Menu, nativeImage, nativeTheme, Notification, safeStorage, screen, session, shell, Tray, utilityProcess, type UtilityProcess } from "electron";
import { randomBytes } from "node:crypto";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { BrowserFetcher } from "./browser-fetch";
import { Controller, CSREP_HOST, CSST_HOST, type SettingsStore } from "./controller";
import { CSREP_READY, CSREP_WINDOWS } from "./csrep";
import { CSST_READY, CSST_RENDER_MS, CsstSite } from "./csst";
import { EncounterBook } from "./encounters";
import { logLine, setLogFile } from "./logger";
import { playerCacheFileStore } from "./player-cache";
import { APP_USER_MODEL_ID, AUTOSTART_ARG, startupMode } from "./startup-mode";
import { RELEASES_URL } from "./repo";
import { startWebOverlayServer, WEB_OVERLAY_PORTS, type WebOverlayServer } from "./web-overlay-server";
import { ensurePortableDataDir, portableDataDir } from "./portable";
import { settingsFileStore, type KeyCrypto } from "./settings-file";
import { AutoUpdate, UPDATES_OFF } from "./auto-update";
import { OverwolfSource, type OverwolfPackages } from "./game/overwolf";
import { record } from "./game/recorder";
import { ReplaySource } from "./game/replay";
import type { GameSource } from "./game/source";
import { SteamSource } from "./game/steam";
import { SirenIgnoreList, SIREN_IGNORE_FILE } from "./siren-ignore";
import type { CoplayResult } from "./steam/coplay";
import { FRIENDS_WINDOW_URL, FriendsWindowOpener } from "./steam/friends-window";
import { installGsiConfig, newGsiToken, readActiveSteamId, startGsiServer, steamPath } from "./steam/gsi";
import { isCs2Running } from "./steam/process";
import { cefHint, detectCef, findCs2ConsoleLog, friendsHint, profileFallbackWanted, systemCefIo, systemConsoleLog, type CefCapability, type ConsoleLogCapability } from "./steam/capabilities";
import { MiniprofileStatus } from "./steam/miniprofile";
import { watchStatusBlocks } from "./steam/console-log";
import { FriendNameDirectory } from "./steam/friend-names";
import { watchOverlayProfiles, webhelperLog } from "./steam/overlay-profiles";
import { findFriendsTarget, listDebugTargets, readFriendUi } from "./steam/steam-ui";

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
let controller: Controller;
/** The player list for the Steam overlay's browser, on 127.0.0.1 (main/web-overlay-server.ts). */
let webOverlay: WebOverlayServer | null = null;
/** Follows the profiles opened in Steam's overlay (steam/overlay-profiles.ts). */
let overlayProfiles: { stop(): void } | null = null;

/** The siren ignore list in the app's data folder (main/siren-ignore.ts); made when the app starts. */
let sirenIgnore: SirenIgnoreList | null = null;

function loadPage(win: BrowserWindow) {
  const dev = arg("dev-ui");
  if (typeof dev === "string") void win.loadURL(`${dev.replace(/\/$/, "")}/index.html`);
  else void win.loadFile(join(rendererDir, "index.html"));
}

/** True once the person chose to quit (tray menu): closing the window then really closes it. */
let quitting = false;
let tray: Tray | null = null;

/** The window's width inside its frame. Its height is the page's (fitDesktop). */
const DESKTOP_WIDTH = 900;
let fitted = false;

/** Makes the window as tall as its page, so there is no empty space in it. A page taller than the screen scrolls. */
function fitDesktop(pageHeight: number): void {
  if (!desktop || desktop.isDestroyed() || !Number.isFinite(pageHeight) || pageHeight < 100) return;
  const { workArea } = screen.getDisplayMatching(desktop.getNormalBounds());
  const [width, now] = desktop.getContentSize();
  const frame = desktop.getSize()[1] - now;
  const height = Math.min(Math.ceil(pageHeight * desktop.webContents.getZoomFactor()), workArea.height - frame);
  // The width set again each time, not the one read back: at 175% the rounding of that grows it a pixel at a time.
  const wide = Math.min(DESKTOP_WIDTH, workArea.width);
  if (height !== now || width !== wide) desktop.setContentSize(wide, height);
  if (!fitted) {
    fitted = true;
    desktop.center();
  } else if (!desktop.isMinimized()) { // grown past the bottom of the screen: up a little
    const { x, y } = desktop.getBounds(), over = y + height + frame - (workArea.y + workArea.height);
    if (over > 0) desktop.setPosition(x, Math.max(workArea.y, y - over));
  }
}

const ICON = process.platform === "win32" ? "icon.ico" : "icon.png";

function createDesktopWindow(showNow: boolean) {
  const { width, height } = screen.getPrimaryDisplay().workAreaSize;
  nativeTheme.themeSource = "dark"; // the page is black, so the title bar is dark too
  desktop = new BrowserWindow({
    width: Math.min(DESKTOP_WIDTH, width), height: Math.min(620, height), useContentSize: true, resizable: false, maximizable: false,
    title: "SteamChecker", backgroundColor: "#000000", show: false,
    icon: join(root, "assets", ICON),
    autoHideMenuBar: true,
    webPreferences: {
      preload, contextIsolation: true, sandbox: true, nodeIntegration: false,
      // The siren plays here, also while the window sits hidden in the tray and nobody has clicked in it yet.
      backgroundThrottling: false, autoplayPolicy: "no-user-gesture-required",
    },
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
  // The page keeps running in the tray (backgroundThrottling is off for the siren), so it is told when it can be seen: its
  // pictures move only then.
  const tellShown = () => { if (desktop && !desktop.isDestroyed()) desktop.webContents.send("window:shown", windowOnScreen()); };
  desktop.on("show", tellShown);
  desktop.on("hide", tellShown);
  desktop.on("minimize", tellShown);
  desktop.on("restore", tellShown);
  lockNavigation(desktop);
  loadPage(desktop);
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
  // The .ico has a picture drawn for each size; a .png is one, made smaller.
  const file = nativeImage.createFromPath(join(root, "assets", ICON)), icon = process.platform === "win32" ? file : file.resize({ width: 16, height: 16 });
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

// ------------------------------------------------------------------ app

/**
 * Development aid: with SC_SNAPSHOT_DIR set, the window is saved as a PNG there every 10 seconds, so a change can be
 * looked at without sitting in front of the screen. Off unless the variable is set.
 */
function snapshotWindow(dir: string | undefined): void {
  if (!dir) return;
  setInterval(async () => {
    if (!desktop || desktop.isDestroyed()) return;
    try {
      writeFileSync(join(dir, "desktop.png"), (await desktop.webContents.capturePage()).toPNG());
    } catch {
      /* a window that is closing has nothing to capture */
    }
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

  app.whenReady().then(() => {
    session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    setLogFile(join(app.getPath("userData"), "steamchecker.log"));
    logLine(`SteamChecker ${app.getVersion()} started`);
    const source = gameSource();
    if (arg("record")) console.log("recording to", record(source, join(app.getPath("userData"), "recordings")));
    // csrep.gg and csst.at: Chromium's network stack with the cookies of a session that has passed Cloudflare's check.
    const sites = new BrowserFetcher({
      ready: { [CSREP_HOST]: CSREP_READY },
      limits: { [CSREP_HOST]: CSREP_WINDOWS },
      onStatus: (host, status) => {
        logLine(`site ${host}: ${status}`);
        if (!controller) return;
        if (status === "needs-check") controller.siteNeedsVerification(host);
        else controller.siteVerified(host);
      },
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
      csrepFetchImpl: sites.fetch as typeof fetch,
      csst: new CsstSite({
        fetchImpl: sites.fetch,
        // csst.at loads a player's numbers in the browser: the page is opened in a hidden window of the same session.
        // An error page (a 503 for a moment) is no page: the player is asked again, not taken to have nothing more.
        render: async (url) => {
          const page = await sites.renderPage(url, CSST_READY, CSST_RENDER_MS);
          return page && page.status < 400 ? page.html : null;
        },
      }),
      // Store (MSIX) installs can't add a plain login item, so they don't offer it.
      startup: app.isPackaged && process.platform === "win32" && !process.windowsStore ? startup : undefined,
      sirenIgnore: () => sirenIgnore!.ids(),
      // Real matches only: a recording's players were not met.
      encounters: source.kind === "steam" ? new EncounterBook(join(app.getPath("userData"), "encounters.json")) : undefined,
      historyFile: source.kind === "steam" ? join(app.getPath("userData"), "history.json") : undefined,
    });
    controller.on("state", (s) => {
      if (desktop && !desktop.isDestroyed()) desktop.webContents.send("state", s);
    });

    ipcMain.handle("state:get", () => controller.state);
    ipcMain.handle("leetify:set-key", (_e, key: unknown) => (typeof key === "string" ? controller.setApiKey(key) : false));
    ipcMain.handle("leetify:clear-key", () => controller.clearApiKey());
    ipcMain.handle("startup:set", (_e, on: unknown) => controller.setStartWithWindows(on === true));
    ipcMain.handle("friends-window:set", (_e, on: unknown) => controller.setAutoOpenFriendsList(on === true));
    ipcMain.handle("siren:set", (_e, on: unknown) => controller.setSiren(on === true));
    ipcMain.handle("siren:set-volume", (_e, volume: unknown) => {
      if (typeof volume === "number") controller.setSirenVolume(volume);
    });
    ipcMain.handle("siren:set-threshold", (_e, threshold: unknown) => {
      if (threshold === "high" || threshold === "very_high") controller.setSirenThreshold(threshold);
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
    ipcMain.handle("csrep:set-enabled", (_e, on: unknown) => controller.setCsrepEnabled(on === true));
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
      if (e.sender !== desktop?.webContents) return false;
      if (host !== CSREP_HOST && host !== CSST_HOST) return false;
      const passed = await sites.verify(`https://${host}/`);
      logLine(`check ${host} by the person: ${passed ? "passed" : "not passed"}`);
      if (passed) controller.siteVerified(host);
      return passed;
    });
    // Only the app's own window may restart the app.
    ipcMain.handle("update:check", (e) => {
      if (e.sender === desktop?.webContents) return updates?.check();
    });
    ipcMain.handle("update:install", (e) => {
      if (e.sender === desktop?.webContents) updates?.installNow();
    });
    ipcMain.handle("update:open-releases", () => {
      openSafeExternal(RELEASES_URL);
    });
    ipcMain.handle("window:fit", (e, pageHeight: unknown) => {
      if (e.sender === desktop?.webContents && typeof pageHeight === "number") fitDesktop(pageHeight);
    });
    ipcMain.handle("window:shown", (e) => e.sender === desktop?.webContents && windowOnScreen());
    ipcMain.handle("clipboard:write", (e, text: unknown) => {
      if (e.sender !== desktop?.webContents || typeof text !== "string" || text.length === 0 || text.length > MAX_CLIPBOARD_CHARS) return false;
      clipboard.writeText(text);
      return true;
    });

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
    const steamDir = source.kind === "steam" ? steamPath() : null;
    if (steamDir)
      overlayProfiles = watchOverlayProfiles(webhelperLog(steamDir), (url) => {
        controller.profileOpened(url).catch((e: unknown) => logLine(`opened profile not added: ${e instanceof Error ? e.message : e}`));
      });
    // CS2 in exclusive fullscreen hides every window over it; Steam's own overlay doesn't. The list is served as a page for
    // its browser (Shift+Tab -> web browser -> pin), on this PC only.
    startWebOverlayServer({ token: webOverlayToken(), ports: WEB_OVERLAY_PORTS, staticDir: rendererDir, getState: () => controller.state, getPast: (id) => controller.pastMatch(id) })
      .then((s) => {
        webOverlay = s;
        controller.setWebOverlayUrl(s.url);
        logLine(`Steam-overlay page on port ${new URL(s.url).port}`);
      })
      .catch((e: unknown) => logLine(`Steam-overlay page not started: ${e instanceof Error ? e.message : e}`));
    // Find out now, on the desktop, whether csrep.gg wants its check passed, rather than in the first match.
    if (controller.csrep.enabled)
      void sites.fetch(`https://${CSREP_HOST}/`, { headers: { Accept: "text/html" } }).then((r) => r.body?.cancel()).catch(() => {});
    startUpdates(controller);
    snapshotWindow(process.env.SC_SNAPSHOT_DIR);
  });

  app.on("will-quit", () => {
    tray?.destroy();
    tray = null;
    webOverlay?.close();
    overlayProfiles?.stop();
    stopCoplayWorker();
    controller?.stop();
  });
  app.on("window-all-closed", () => app.quit());
}
