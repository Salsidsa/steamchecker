// The app's state and flows (API key, lobby lookups, overlay), without any Electron code so it can be
// tested directly. main.ts connects it to windows, IPC and Overwolf.

import { EventEmitter } from "node:events";
import { cleanHotkeys, DEFAULT_HOTKEYS, duplicateHotkey, HOTKEY_NAMES, hotkeyProblem, type HotkeyName, type Hotkeys } from "../shared/hotkeys";
import { cycleStep, listOrder, visibleOrder } from "../shared/lobby-order";
import { isSameMatch } from "../shared/match-identity";
import { pressViewKey } from "../shared/overlay-keys";
import { MAX_MANUAL } from "../shared/lobby-size";
import { parseSteamInput } from "../shared/steam-id";
import type { AppState, LobbyRow, MatchState, SirenThreshold } from "../shared/types";
import type { GameSource } from "./game/source";
import { CsrepScraper, normalizeFlaresolverrUrl } from "./csrep";
import { FaceitClient } from "./faceit";
import { LeetifyClient, type DataSource, type LookupOptions } from "./leetify";
import type { HeroScrape } from "./leetify-hero";
import { LobbyService, type LobbyAnswer, type LobbyOptions } from "./lobby";
import { lookupLobbyPlayers, type SiteReport } from "./lobby-lookup";
import { validateSteamKey } from "./steam/friends";
import { lookupPlayerName } from "./steam/player-name";
import { resolveVanity } from "./steam/vanity";
import type { UpdateResult } from "./update-checker";

export interface Settings {
  /** The user's Leetify API key (https://leetify.com/app/developer). */
  leetifyKey?: string | null;
  /** The user's Steam Web API key (https://steamcommunity.com/dev/apikey). */
  steamApiKey?: string | null;
  /** FlareSolverr proxy URL for CSRep.GG web scraping (e.g. http://localhost:8191). */
  flaresolverrUrl?: string | null;
  /** The user's FACEIT Data API v4 key (https://developers.faceit.com). */
  faceitKey?: string | null;
  /** Siren when a HIGH player is found (default on). */
  siren?: boolean;
  /** Siren volume from 0 to 1 (default 0.22). */
  sirenVolume?: number;
  /** Minimum evidence class that triggers the siren (default "high"). */
  sirenThreshold?: SirenThreshold;
  /** Overlay opacity from 0.55 to 1 (default 0.92). */
  overlayOpacity?: number;
  /** Overlay UI scale from 0.85 to 1.25 (default 1). */
  overlayScale?: number;
  /** Automatically hide the overlay when the match goes live (default true). */
  autoHideOnLive?: boolean;
  /** Open Steam's friends list window when it is closed, to find friends in the match (default on). */
  autoOpenFriendsList?: boolean;
  /** Overlay hotkeys chosen in Settings (default F8, F7 and F6). */
  hotkeys?: Partial<Hotkeys>;
  /** Look players up on csrep.gg (default on). */
  csrepEnabled?: boolean;
  /** The person's CSRep API key (csrep.gg/docs/api-request): the lobby goes to CSRep's API instead of its pages. */
  csrepApiKey?: string | null;
  /** Show the lobby list while TAB is held in CS2 (default on). */
  showOnTab?: boolean;
  /** The screen edge the overlay sits at (default right, clear of CS2's scoreboard and radar). */
  overlaySide?: "left" | "right";
}

/** CSRep.GG's host, as the Cloudflare check and the window name it. */
export const CSREP_HOST = "csrep.gg";
export const CSST_HOST = "csst.at";
/** Without a key, Leetify is asked again after this long in case it stops wanting one (ms). */
const LEETIFY_KEY_REPROBE_MS = 15 * 60_000;

export interface SettingsStore {
  load(): Settings;
  save(s: Settings): void;
}

export interface ControllerDeps {
  version: string;
  source: GameSource;
  store: SettingsStore;
  /** A key from the environment (LEETIFY_API_KEY), used when none is saved. */
  envKey?: string | null;
  /** Steam Web API key from STEAM_API_KEY environment variable. */
  steamApiKey?: string | null;
  /** FlareSolverr proxy URL from FLARESOLVERR_URL environment variable. */
  flaresolverrUrl?: string | null;
  /** FACEIT Data API v4 key from FACEIT_API_KEY environment variable. */
  faceitKey?: string | null;
  /**
   * The Cloudflare-aware fetch for csrep.gg (main.ts passes browser-fetch.ts's). With it, csrep.gg is read directly,
   * without FlareSolverr; without it (tests), only a FlareSolverr URL turns CSRep on.
   */
  csrepFetchImpl?: typeof fetch;
  /**
   * csst.at for every player of the lobby (main.ts passes scrapeCsstAtProfiles): its summaries go on the rows, and its
   * Leetify numbers are the fallback for players Leetify's API doesn't know, so csst.at is asked once per player.
   */
  csst?: (steamIds: string[]) => Promise<HeroScrape>;
  overlay: Omit<AppState["overlay"], OptionalOverlay> & Partial<Pick<AppState["overlay"], OptionalOverlay>>;
  fetchImpl?: typeof fetch;
  lobby?: LobbyOptions;
  /** Requests to Leetify in flight at once. */
  leetifyConcurrency?: number;
  /** The csst.at fallback; absent in the app (the real one), a stand-in in tests. */
  scrape?: LookupOptions["scrape"];
  /** Registers the overlay hotkeys with the system; returns why it failed (e.g. taken by another program). */
  applyHotkeys?: (h: Hotkeys) => string | null;
  /** Starting with Windows (a login item); absent where it isn't offered. */
  startup?: { get(): boolean; set(on: boolean): void };
  /** The SteamID64s the siren leaves out (the person's siren ignore list); asked only when it is about to go off. */
  sirenIgnore?: () => ReadonlySet<string>;
}

/** Overlay fields with a default, so callers (main.ts, tests) may leave them out. */
type OptionalOverlay = "sirenVolume" | "sirenThreshold" | "opacity" | "scale" | "autoHideOnLive" | "tabHeld" | "showOnTab" | "side";

export class Controller extends EventEmitter<{ state: [AppState] }> {
  readonly leetify: LeetifyClient;
  readonly csrep: CsrepScraper;
  readonly faceit: FaceitClient;
  private lobby: LobbyService;
  /** Takes this controller's listeners off the game source; null while they aren't on it (before start(), after stop()). */
  private detachSource: (() => void) | null = null;
  private settings: Settings;
  /** Players the siren already went off for, in the current match. */
  private alerted = new Set<string>();
  /** True from stop() until the next start(): a name that turns up after that has nowhere to go. */
  private stopped = false;
  /** Where each player's data in the current match came from; players without data have no entry. */
  private sources = new Map<string, DataSource>();
  /** When Leetify last said it wants an API key (see lookup). */
  private leetifyKeyAskedAt = 0;
  /** The lobby as last announced (null: none); told apart from a new match by isSameMatch. */
  private lastMatch: MatchState | null = null;
  state: AppState;

  constructor(private deps: ControllerDeps) {
    super();
    this.settings = { ...deps.store.load() };
    const key = this.settings.leetifyKey || deps.envKey || null;
    this.leetify = new LeetifyClient(key, deps.fetchImpl);
    const proxyUrl = normalizeFlaresolverrUrl(this.settings.flaresolverrUrl || deps.flaresolverrUrl || "") ?? null;
    this.csrep = new CsrepScraper(proxyUrl, deps.csrepFetchImpl ?? deps.fetchImpl, undefined, {
      direct: !!deps.csrepFetchImpl && (this.settings.csrepEnabled ?? true),
      apiKey: (this.settings.csrepEnabled ?? true) ? this.settings.csrepApiKey ?? null : null,
    });
    this.csrep.off = this.settings.csrepEnabled === false;
    const faceitKey = this.settings.faceitKey || deps.faceitKey || null;
    this.faceit = new FaceitClient(faceitKey, deps.fetchImpl);
    const steamKey = this.steamKey;
    this.lobby = this.createLobby();
    this.state = {
      version: deps.version,
      leetify: { hasKey: !!key, reachable: null, needsKey: false, fallback: { working: null, reason: null } },
      steam: { hasKey: !!steamKey },
      csrep: { hasProxy: !!proxyUrl, proxyUrl, reachable: null, enabled: this.csrep.enabled, hasApiKey: !!this.settings.csrepApiKey },
      faceit: { hasKey: !!faceitKey, reachable: null },
      notice: null,
      game: { source: deps.source.kind, running: false, problem: null, hint: null, rosterUnavailable: false },
      match: null,
      lobby: { rows: [], updatedAt: null, error: null, cycle: [] },
      overlay: {
        ...deps.overlay,
        siren: this.settings.siren ?? true,
        sirenVolume: clamp(this.settings.sirenVolume ?? deps.overlay.sirenVolume ?? 0.22, 0, 1),
        sirenThreshold: this.settings.sirenThreshold ?? deps.overlay.sirenThreshold ?? "high",
        opacity: clamp(this.settings.overlayOpacity ?? deps.overlay.opacity ?? 0.92, 0.55, 1),
        scale: clamp(this.settings.overlayScale ?? deps.overlay.scale ?? 1, 0.85, 1.25),
        autoHideOnLive: this.settings.autoHideOnLive ?? deps.overlay.autoHideOnLive ?? true,
        tabHeld: false,
        showOnTab: this.settings.showOnTab ?? deps.overlay.showOnTab ?? true,
        side: this.settings.overlaySide ?? deps.overlay.side ?? "right",
      },
      hotkeysEditable: !!deps.applyHotkeys,
      startWithWindows: deps.startup ? deps.startup.get() : null,
      autoOpenFriendsList: this.settings.autoOpenFriendsList ?? true,
      sitesNeedingCheck: [],
      webOverlayUrl: null,
      alert: { seq: 0, names: [] },
      update: { available: false, remoteVersion: null, checked: false },
    };
  }

  /** A lobby with the options the controller gives it: the Steam key in use now, and notices for the window. */
  private createLobby(): LobbyService {
    const lobbyOpts = { ...this.deps.lobby, steamApiKey: this.steamKey, onFriendshipError: (count: number) => this.update({ notice: `Ошибки Steam Web API для игроков: ${count}. Группы друзей недоступны.` }), onFriendshipKeyError: (msg: string) => this.update({ notice: "Ключ Steam Web API неверный или не задан." }) };
    return new LobbyService((ids, onEarly) => this.lookup(ids, onEarly), () => this.publish(), lobbyOpts);
  }

  start(): void {
    if (this.detachSource) return; // already started
    if (this.stopped) {
      // A lobby that was disposed by stop() is finished for good: this one starts empty, and the game source, which
      // announces its match again on every scan, fills it.
      this.lobby = this.createLobby();
      this.publish();
    }
    this.stopped = false;
    this.startHotkeys();
    const src = this.deps.source;
    const onRunning = (running: boolean) => this.update({ game: { ...this.state.game, running } });
    const onProblem = (problem: string | null) => this.update({ game: { ...this.state.game, problem } });
    const onHint = (hint: string | null) => this.update({ game: { ...this.state.game, hint } });
    const onMatch = (m: MatchState) => this.onMatch(m);
    src.on("running", onRunning);
    src.on("problem", onProblem);
    src.on("hint", onHint);
    src.on("match", onMatch);
    this.detachSource = () => {
      src.off("running", onRunning);
      src.off("problem", onProblem);
      src.off("hint", onHint);
      src.off("match", onMatch);
    };
    src.start();
  }

  stop(): void {
    this.stopped = true;
    this.detachSource?.(); // what the source says after this has nowhere to go; start() listens again
    this.detachSource = null;
    this.deps.source.stop();
    this.lobby.dispose();
  }

  /** The csst.at fallback's status (main/leetify-hero.ts): the window shows when it can't be used, and why. */
  setFallback(s: { state: "ready" | "unavailable"; reason: string | null }): void {
    const next = { working: s.state === "ready", reason: s.state === "ready" ? null : s.reason };
    const cur = this.state.leetify.fallback;
    if (cur.working === next.working && cur.reason === next.reason) return;
    this.update({ leetify: { ...this.state.leetify, fallback: next } });
  }

  /**
   * What an update check found: a newer release shows a banner with its version and a link to the releases page, and
   * "up to date" takes a banner down. A check that failed says nothing about either, so the window keeps what it had.
   */
  setUpdateResult(result: UpdateResult): void {
    if (result.status === "failed") return;
    const update = result.status === "available"
      ? { available: true, remoteVersion: result.remoteVersion, checked: true }
      : { available: false, remoteVersion: null, checked: true };
    this.update({ update });
  }

  /** The local server for the Steam overlay's browser is up at this address (main.ts). */
  setWebOverlayUrl(url: string | null): void {
    this.update({ webOverlayUrl: url });
  }

  // ------------------------------------------------------------------ Cloudflare checks

  /** A site (csrep.gg, csst.at) wants the person to pass Cloudflare's check; the window shows a button for it. */
  siteNeedsVerification(host: string): void {
    if (this.state.sitesNeedingCheck.includes(host)) return;
    this.update({ sitesNeedingCheck: [...this.state.sitesNeedingCheck, host] });
  }

  /** The person passed a site's check: the players that site had nothing for are looked up again. */
  siteVerified(host: string): void {
    const was = this.state.sitesNeedingCheck.includes(host);
    const sitesNeedingCheck = this.state.sitesNeedingCheck.filter((h) => h !== host);
    this.update(host === CSREP_HOST ? { sitesNeedingCheck, csrep: { ...this.state.csrep, reachable: null } } : { sitesNeedingCheck });
    if (!was) return;
    if (host === CSREP_HOST) this.lobby.forgetWhere((c) => !c.csrep);
    if (host === CSST_HOST) this.lobby.forgetWhere((c) => !c.csst);
  }

  // ------------------------------------------------------------------ API key

  /** Checks the key with Leetify and saves it when Leetify accepts it. */
  async setApiKey(raw: string): Promise<boolean> {
    const key = raw.trim();
    if (!key) return false;
    const probe = new LeetifyClient(key, this.deps.fetchImpl);
    try {
      if (!(await probe.validateKey())) {
        this.update({ notice: "Leetify не принял этот ключ API." });
        return false;
      }
    } catch (e) {
      this.update({ notice: `Не удалось проверить ключ у Leetify: ${message(e)}` });
      return false;
    }
    this.useKey(key);
    this.update({ notice: null });
    return true;
  }

  clearApiKey(): void {
    this.useKey(null);
  }

  /** The Steam Web API key in use: the one saved in Settings, else STEAM_API_KEY; null when there is neither. */
  get steamKey(): string | null {
    return this.settings.steamApiKey || this.deps.steamApiKey || null;
  }

  /** Checks the Steam key is non-empty, validates it, and saves it. */
  async setSteamApiKey(raw: string): Promise<boolean> {
    const key = raw.trim();
    if (!key) return false;
    try {
      if (!(await validateSteamKey(key))) {
        this.update({ notice: "Ключ Steam Web API неверный или не задан." });
        return false;
      }
    } catch (e) {
      this.update({ notice: `Не удалось проверить ключ у Steam: ${message(e)}` });
      return false;
    }
    this.settings = { ...this.settings, steamApiKey: key };
    this.deps.store.save(this.settings);
    // The running lobby keeps its match and its lookups; it only groups friends with the new key.
    this.lobby.setSteamApiKey(key);
    this.update({ steam: { hasKey: true }, notice: null }); // like setApiKey: an old complaint about the key is settled
    return true;
  }

  /** Removes the key saved in Settings. A STEAM_API_KEY, if there is one, takes over, as the Leetify key's does. */
  clearSteamApiKey(): void {
    this.settings = { ...this.settings, steamApiKey: null };
    this.deps.store.save(this.settings);
    this.lobby.setSteamApiKey(this.steamKey);
    this.update({ steam: { hasKey: !!this.steamKey } });
  }

  /** Saves the person's CSRep API key: the lobby's CSRep data then comes from csrep.gg's API. */
  setCsrepApiKey(raw: string): boolean {
    const key = raw.trim();
    if (!key) {
      this.update({ notice: "Сначала вставьте ключ CSRep API." });
      return false;
    }
    this.settings = { ...this.settings, csrepApiKey: key };
    this.deps.store.save(this.settings);
    if (this.settings.csrepEnabled ?? true) this.csrep.apiKey = key;
    this.update({
      csrep: { ...this.state.csrep, hasApiKey: true, reachable: null, enabled: this.csrep.enabled },
      sitesNeedingCheck: this.state.sitesNeedingCheck.filter((h) => h !== CSREP_HOST),
      notice: null,
    });
    this.lobby.forgetWhere((c) => !c.csrep);
    return true;
  }

  /** Removes the CSRep API key: CSRep's pages are read again (when Cloudflare lets the app through). */
  clearCsrepApiKey(): void {
    this.settings = { ...this.settings, csrepApiKey: null };
    this.deps.store.save(this.settings);
    this.csrep.apiKey = null;
    this.update({ csrep: { ...this.state.csrep, hasApiKey: false, reachable: null, enabled: this.csrep.enabled } });
  }

  /** Switches reading csrep.gg directly on or off (a FlareSolverr proxy, when set, keeps working either way). */
  setCsrepEnabled(on: boolean): void {
    this.settings = { ...this.settings, csrepEnabled: on };
    this.deps.store.save(this.settings);
    this.csrep.off = !on;
    this.csrep.direct = on && !!this.deps.csrepFetchImpl;
    this.csrep.apiKey = on ? this.settings.csrepApiKey ?? null : null;
    const sitesNeedingCheck = on ? this.state.sitesNeedingCheck : this.state.sitesNeedingCheck.filter((h) => h !== CSREP_HOST);
    this.update({ csrep: { ...this.state.csrep, enabled: this.csrep.enabled, reachable: null }, sitesNeedingCheck });
    if (on) this.lobby.forgetWhere((c) => !c.csrep);
  }

  /** Saves a FlareSolverr proxy URL for CSRep.GG scraping and clears the lobby cache. */
  setFlaresolverrUrl(raw: string): boolean {
    const normalized = normalizeFlaresolverrUrl(raw);
    if (!normalized) {
      this.update({ notice: "Неверный адрес FlareSolverr (нужен http:// или https://)." });
      return false;
    }
    this.settings = { ...this.settings, flaresolverrUrl: normalized };
    this.deps.store.save(this.settings);
    this.csrep.flaresolverrUrl = normalized;
    this.csrep.resetClearance();
    this.update({ csrep: { ...this.state.csrep, hasProxy: true, proxyUrl: normalized, reachable: null, enabled: this.csrep.enabled }, notice: null });
    this.lobby.clear();
    return true;
  }

  /** Removes the saved FlareSolverr proxy URL; FLARESOLVERR_URL takes over if set. */
  clearFlaresolverrUrl(): void {
    this.settings = { ...this.settings, flaresolverrUrl: null };
    this.deps.store.save(this.settings);
    const fallbackUrl = normalizeFlaresolverrUrl(this.deps.flaresolverrUrl || "") ?? null;
    this.csrep.flaresolverrUrl = fallbackUrl;
    this.csrep.resetClearance();
    this.update({ csrep: { ...this.state.csrep, hasProxy: !!fallbackUrl, proxyUrl: fallbackUrl, reachable: null, enabled: this.csrep.enabled } });
    this.lobby.clear();
  }

  /** Saves a FACEIT Data API v4 key and clears the lobby cache so missing FACEIT ranks are re-checked. */
  async setFaceitApiKey(raw: string): Promise<boolean> {
    const trimmed = raw.trim();
    if (!trimmed) {
      this.update({ notice: "Сначала вставьте ключ FACEIT API." });
      return false;
    }
    this.settings = { ...this.settings, faceitKey: trimmed };
    this.deps.store.save(this.settings);
    this.faceit.apiKey = trimmed;
    this.update({ faceit: { hasKey: true, reachable: null }, notice: null });
    this.lobby.clear();
    return true;
  }

  /** Removes the saved FACEIT Data API v4 key; FACEIT_API_KEY takes over if set. */
  clearFaceitApiKey(): void {
    this.settings = { ...this.settings, faceitKey: null };
    this.deps.store.save(this.settings);
    const fallbackKey = this.deps.faceitKey || null;
    this.faceit.apiKey = fallbackKey;
    this.update({ faceit: { hasKey: !!fallbackKey, reachable: null } });
    this.lobby.clear();
  }

  private useKey(key: string | null): void {
    this.settings = { ...this.settings, leetifyKey: key };
    this.deps.store.save(this.settings);
    this.leetify.apiKey = key || this.deps.envKey || null;
    this.state.leetify = { ...this.state.leetify, hasKey: !!this.leetify.apiKey, needsKey: false };
    this.lobby.clear(); // asks again with the new key
  }

  // ------------------------------------------------------------------ settings

  /** The saved hotkeys; if the system refuses them (another program took one), the defaults. */
  private startHotkeys(): void {
    const saved = cleanHotkeys(this.settings.hotkeys);
    if (!this.deps.applyHotkeys) return;
    let err = this.deps.applyHotkeys(saved);
    let h = saved;
    if (err && HOTKEY_NAMES.some((n) => saved[n] !== DEFAULT_HOTKEYS[n])) {
      h = { ...DEFAULT_HOTKEYS };
      err = this.deps.applyHotkeys(h) ? err : `${err} Используются клавиши по умолчанию.`;
    }
    this.state.overlay = { ...this.state.overlay, hotkey: h.lobby, detailHotkey: h.detail, cycleHotkey: h.cycle, previousHotkey: h.previous };
    if (err) this.state.notice = err;
  }

  private get hotkeys(): Hotkeys {
    const o = this.state.overlay;
    return { lobby: o.hotkey, detail: o.detailHotkey, cycle: o.cycleHotkey, previous: o.previousHotkey };
  }

  /** Changes one overlay hotkey; returns false (with a notice) when it can't be used. */
  setHotkey(which: HotkeyName, hotkey: string): boolean {
    return this.setHotkeys({ ...this.hotkeys, [which]: hotkey });
  }

  resetHotkeys(): boolean {
    return this.setHotkeys({ ...DEFAULT_HOTKEYS });
  }

  private setHotkeys(next: Hotkeys): boolean {
    const dup = duplicateHotkey(next);
    const problem = HOTKEY_NAMES.map((n) => hotkeyProblem(next[n])).find((p) => p !== null)
      ?? (dup ? `${dup} уже назначена на другое действие оверлея.` : null)
      ?? this.deps.applyHotkeys?.(next)
      ?? null;
    if (problem) {
      this.deps.applyHotkeys?.(this.hotkeys);
      this.update({ notice: problem });
      return false;
    }
    this.settings = { ...this.settings, hotkeys: next };
    this.deps.store.save(this.settings);
    this.update({ notice: null, overlay: { ...this.state.overlay, hotkey: next.lobby, detailHotkey: next.detail, cycleHotkey: next.cycle, previousHotkey: next.previous } });
    return true;
  }

  setOverlayVisible(visible: boolean): void {
    this.update({ overlay: { ...this.state.overlay, visible } });
  }

  /** Lobby hotkey: show the lobby list, or hide the overlay if the list is already showing. */
  toggleOverlay(): void {
    const overlay = pressViewKey(this.state.overlay, "lobby");
    this.update({ overlay });
    if (overlay.visible) this.deps.source.refresh();
  }

  /** Detail hotkey (F7): show the extended card of the flagged players, or hide it again. */
  toggleDetail(): void {
    this.update({ overlay: pressViewKey(this.state.overlay, "detail") });
  }

  /**
   * Cycle hotkey (F6): the card of the first player, then the next one on each press, and the overlay hides
   * again after the last. Every player with something to show, flagged or not, yourself included. The order is
   * cycleOrder(): API players first, then scraped ones. It is published as lobby.cycle, and the overlay's hints
   * come from the same walk.
   */
  cyclePlayer(): void {
    this.stepPlayer(1);
  }

  /**
   * Previous hotkey (Shift+F6): the same walk backwards. Starts at the last player, then each press goes one back,
   * and the overlay hides again before the first.
   */
  previousPlayer(): void {
    this.stepPlayer(-1);
  }

  /**
   * The order the cycle hotkeys walk: players with Leetify API data first, then players scraped from csst.at,
   * then players without any data. Inside each group the list order stays (CT, then T). Only the walk is
   * grouped; the list in the overlay keeps its own order.
   */
  private cycleOrder(all: LobbyRow[]) {
    const rows = visibleOrder(all);
    const group = (r: (typeof rows)[number]): number => {
      const source = r.steamId ? this.sources.get(r.steamId) : undefined;
      return source === "api" ? 0 : source === "scrape" ? 1 : 2;
    };
    // Array.prototype.sort is stable, so players of one group keep their relative order.
    return [...rows].sort((a, b) => group(a) - group(b));
  }

  /** One press of F6 or Shift+F6, on the walk the overlay was last told about (so it is what its hints say). */
  private stepPlayer(dir: 1 | -1): void {
    const o = this.state.overlay;
    const running = o.visible && o.view === "player";
    const step = cycleStep(this.state.lobby.cycle, o.focusSlot, dir, running);
    this.update({ overlay: step.hide ? { ...o, visible: false, focusSlot: null } : { ...o, visible: true, view: "player", focusSlot: step.slot } });
  }

  setStartWithWindows(on: boolean): void {
    if (!this.deps.startup) return;
    this.deps.startup.set(on);
    this.update({ startWithWindows: this.deps.startup.get() });
  }

  setAutoOpenFriendsList(on: boolean): void {
    this.settings = { ...this.settings, autoOpenFriendsList: on };
    this.deps.store.save(this.settings);
    this.update({ autoOpenFriendsList: on });
  }

  setSiren(on: boolean): void {
    this.settings = { ...this.settings, siren: on };
    this.deps.store.save(this.settings);
    this.update({ overlay: { ...this.state.overlay, siren: on } });
  }

  setSirenVolume(volume: number): void {
    const sirenVolume = clamp(Number.isFinite(volume) ? volume : 0.22, 0, 1);
    this.settings = { ...this.settings, sirenVolume };
    this.deps.store.save(this.settings);
    this.update({ overlay: { ...this.state.overlay, sirenVolume } });
  }

  setSirenThreshold(threshold: SirenThreshold): void {
    const sirenThreshold: SirenThreshold = threshold === "very_high" ? "very_high" : "high";
    this.settings = { ...this.settings, sirenThreshold };
    this.deps.store.save(this.settings);
    this.update({ overlay: { ...this.state.overlay, sirenThreshold } });
    this.checkAlerts();
  }

  setOverlayOpacity(opacity: number): void {
    const clamped = clamp(Number.isFinite(opacity) ? opacity : 0.92, 0.55, 1);
    this.settings = { ...this.settings, overlayOpacity: clamped };
    this.deps.store.save(this.settings);
    this.update({ overlay: { ...this.state.overlay, opacity: clamped } });
  }

  setOverlayScale(scale: number): void {
    const clamped = clamp(Number.isFinite(scale) ? scale : 1, 0.85, 1.25);
    this.settings = { ...this.settings, overlayScale: clamped };
    this.deps.store.save(this.settings);
    this.update({ overlay: { ...this.state.overlay, scale: clamped } });
  }

  /** TAB went down or up in CS2 (tab-watch.ts). Ignored while showing on TAB is off. */
  setTabHeld(held: boolean): void {
    const tabHeld = held && this.state.overlay.showOnTab;
    if (tabHeld === this.state.overlay.tabHeld) return;
    this.update({ overlay: { ...this.state.overlay, tabHeld } });
  }

  setShowOnTab(on: boolean): void {
    this.settings = { ...this.settings, showOnTab: on };
    this.deps.store.save(this.settings);
    this.update({ overlay: { ...this.state.overlay, showOnTab: on, tabHeld: on && this.state.overlay.tabHeld } });
  }

  setOverlaySide(side: "left" | "right"): void {
    const next = side === "left" ? "left" : "right";
    this.settings = { ...this.settings, overlaySide: next };
    this.deps.store.save(this.settings);
    this.update({ overlay: { ...this.state.overlay, side: next } });
  }

  setAutoHideOnLive(on: boolean): void {
    this.settings = { ...this.settings, autoHideOnLive: on };
    this.deps.store.save(this.settings);
    this.update({ overlay: { ...this.state.overlay, autoHideOnLive: on } });
  }

  testSiren(): void {
    this.update({ alert: { seq: this.state.alert.seq + 1, names: [] } });
  }

  // ------------------------------------------------------------------ match

  private onMatch(m: MatchState): void {
    // Players added by hand are a list of their own with no match behind them: no overlay popping up, no siren, no
    // "match" in the window. A real match has us (or anyone else) in it.
    const inMatch = m.players.some((p) => p.via !== "manual");
    const prev = this.state.match;
    const current = inMatch ? m : null;
    if (!isSameMatch(this.lastMatch, current)) {
      // Another match (or none): the siren may go off again for the new lobby. The same match announced again, say
      // with its map name arriving after its roster, keeps what it had.
      this.alerted.clear();
      this.sources.clear();
      this.state.overlay = { ...this.state.overlay, focusSlot: null };
    }
    this.lastMatch = current; // always the newest announcement: it knows the most (the map, the players found since)
    this.state.match = inMatch ? { map: m.map, mode: m.mode, phase: m.phase } : null;
    const o = this.state.overlay;
    if (inMatch && !prev && m.phase !== "live") {
      // The lobby just appeared in warm-up: show it without a key press.
      this.state.overlay = { ...o, visible: true, view: "lobby" };
    } else if (inMatch && m.phase === "live" && prev?.phase !== "live" && o.autoHideOnLive) {
      // The match started: out of the way until a hotkey brings it back.
      this.state.overlay = { ...o, visible: false };
    } else if (!inMatch && prev) {
      // Game closed: hide the overlay if it's still open.
      this.state.overlay = { ...o, visible: false };
    }
    if (this.state.game.rosterUnavailable !== (m.rosterUnavailable === true))
      this.state.game = { ...this.state.game, rosterUnavailable: m.rosterUnavailable === true };
    this.lobby.setMatch(m.players.length > 0 ? m : null);
    this.lobby.setLocalSteamId(m.localSteamId);
  }

  /**
   * Adds a player to the current match by what the person pasted: a SteamID64, SteamID2/3, or a Steam or Leetify
   * profile link (a custom /id/ link is looked up at Steam). The lobby then checks them like any other player, siren
   * and overlay cards included. False, with a notice saying why, when nothing was added.
   */
  async addPlayer(raw: string): Promise<boolean> {
    const input = parseSteamInput(raw);
    if (!input) {
      this.update({ notice: "Это не SteamID64 и не ссылка на профиль Steam или Leetify." });
      return false;
    }
    let steamId: string;
    if (input.kind === "id") steamId = input.steamId;
    else {
      const r = await resolveVanity(input.name, this.steamKey, this.deps.fetchImpl);
      if (!r.ok) {
        this.update({ notice: r.reason === "not-found" ? `В Steam нет профиля «${input.name}».`
          : r.reason === "bad-key" ? "Ключ Steam Web API неверный или не задан."
          : "Не удалось связаться со Steam, чтобы найти профиль по имени. Попробуйте SteamID64 игрока." });
        return false;
      }
      steamId = r.steamId;
    }
    const result = this.deps.source.addPlayer(steamId);
    if (result === "added") {
      this.update({ notice: null });
      void this.nameAddedPlayer(steamId);
      return true;
    }
    this.update({ notice: {
      duplicate: "Этот игрок уже в списке.",
      full: `Можно добавить не больше ${MAX_MANUAL} игроков одновременно. Сначала уберите кого-нибудь.`,
      unsupported: "Этот источник данных не позволяет добавлять игроков вручную.",
    }[result] });
    return false;
  }

  /**
   * Gives a player added by hand their Steam name: their row says "Unknown player" until it arrives. From the Steam Web API
   * when there is a key, else from Steam's mini-profile page (steam/player-name.ts). The row keeps "Unknown player" when
   * neither knows them; a player taken off the list meanwhile is simply not there to name.
   */
  private async nameAddedPlayer(steamId: string): Promise<void> {
    const name = await lookupPlayerName(steamId, this.steamKey, this.deps.fetchImpl).catch(() => null);
    if (name && !this.stopped) this.deps.source.setPlayerName(steamId, name);
  }

  /** Takes a player added by hand off the list. */
  removePlayer(steamId: string): void {
    this.deps.source.removePlayer(steamId);
  }

  /**
   * Siren once per HIGH player per match (the overlay plays it when alert.seq changes). With the siren off nobody is
   * announced, and nobody is marked as announced either: turning it on in the middle of a match sounds it for the
   * flagged players it hasn't gone off for.
   */
  private checkAlerts(): void {
    if (!this.state.match || !this.state.overlay.siren) return;
    const onlyVeryHigh = this.state.overlay.sirenThreshold === "very_high";
    const flagged = this.state.lobby.rows.filter((r) => {
      const matches = onlyVeryHigh
        ? r.classification === "VERY_HIGH"
        : r.classification === "HIGH" || r.classification === "VERY_HIGH";
      return matches && r.steamId && !r.isLocal && !this.alerted.has(r.steamId);
    });
    if (flagged.length === 0) return;
    // A player on the ignore list is left out and not marked as announced, so taking them off it mid-match lets the siren go off for them.
    const ignored = this.deps.sirenIgnore?.();
    const fresh = ignored?.size ? flagged.filter((r) => !ignored.has(r.steamId!)) : flagged;
    if (fresh.length === 0) return;
    for (const r of fresh) this.alerted.add(r.steamId!);
    this.state.alert = { seq: this.state.alert.seq + 1, names: fresh.map((r) => r.name) };
  }

  /** The player's Leetify profile; only for a real SteamID64, so nothing else ends up in a URL. */
  playerUrl(steamId: string): string | null {
    return /^\d{17}$/.test(steamId) ? `https://leetify.com/app/profile/${steamId}` : null;
  }

  /** The player's CSRep.GG profile; only for a real SteamID64. */
  csrepPlayerUrl(steamId: string): string | null {
    return /^\d{17}$/.test(steamId) ? `https://csrep.gg/player/${steamId}` : null;
  }

  /** The player's csst.at profile; only for a real SteamID64. */
  csstPlayerUrl(steamId: string): string | null {
    return /^\d{17}$/.test(steamId) ? `https://csst.at/profile/${steamId}` : null;
  }

  // ------------------------------------------------------------------ lobby

  /** One lookup of the lobby's players across every source (main/lobby-lookup.ts). */
  private lookup(steamIds: string[], onEarly?: (answers: LobbyAnswer[]) => void): Promise<LobbyAnswer[]> {
    const keyless = this.state.leetify.needsKey && !this.leetify.apiKey;
    return lookupLobbyPlayers({
      leetify: this.leetify,
      csrep: this.csrep,
      faceit: this.faceit,
      scrape: this.deps.scrape,
      csst: this.deps.csst,
      leetifyConcurrency: this.deps.leetifyConcurrency,
      // Without a key Leetify is left out, but asked again now and then in case it stops wanting one.
      skipLeetify: keyless && Date.now() - this.leetifyKeyAskedAt < LEETIFY_KEY_REPROBE_MS,
      onKeyRequired: () => {
        this.leetifyKeyAskedAt = Date.now();
        if (!this.state.leetify.needsKey) this.update({ leetify: { ...this.state.leetify, needsKey: true } });
      },
      onSource: (steamId, source) => {
        if (source) this.sources.set(steamId, source);
        else this.sources.delete(steamId);
      },
      onLeetifyReach: (ok) => {
        if (this.state.leetify.reachable !== ok) this.state.leetify = { ...this.state.leetify, reachable: ok };
      },
      report: (r) => this.onSiteReport(r),
    }, steamIds, onEarly);
  }

  /** What a lookup found out about CSRep and FACEIT, for the window. */
  private onSiteReport(r: SiteReport): void {
    if (r.site === "faceit") {
      const reachable = r.kind === "ok";
      if (r.kind === "ok" && this.state.faceit.reachable === true) return;
      this.update({ faceit: { ...this.state.faceit, reachable }, notice: r.kind === "error" ? r.notice ?? this.state.notice : this.state.notice });
      return;
    }
    if (r.kind === "ok") {
      if (this.state.csrep.reachable !== true) this.update({ csrep: { ...this.state.csrep, reachable: true } });
      if (this.state.sitesNeedingCheck.includes(CSREP_HOST)) this.siteVerified(CSREP_HOST);
      return;
    }
    this.update({
      csrep: { ...this.state.csrep, reachable: false },
      notice: r.kind === "error" ? r.notice ?? this.state.notice : this.state.notice,
    });
    if (r.kind === "blocked") this.siteNeedsVerification(CSREP_HOST);
  }

  // ------------------------------------------------------------------ state

  private update(patch: Partial<AppState>): void {
    Object.assign(this.state, patch);
    this.publish();
  }

  private publish(): void {
    const rows = this.lobby.rows();
    this.state.lobby = { rows, updatedAt: this.lobby.updatedAt, error: this.lobby.error, cycle: this.cycleOrder(rows).map((r) => r.slot) };
    this.checkAlerts();
    this.emit("state", this.state);
  }
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}
