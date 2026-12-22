// The app's state and flows (API keys, lobby lookups, siren), without any Electron code so it can be
// tested directly. main.ts connects it to windows, IPC and Overwolf.

import { EventEmitter } from "node:events";
import { isSameMatch } from "../shared/match-identity";
import { MAX_MANUAL } from "../shared/lobby-size";
import { parseSteamInput } from "../shared/steam-id";
import { verdictOf } from "../shared/verdict";
import type { AppState, Encounters, LobbyRow, MatchState, PastMatchView, SirenThreshold, UpdateStatus } from "../shared/types";
import type { GameSource } from "./game/source";
import { MatchHistory } from "./history";
import { findScoreboard } from "./scoreboard";
import { CsrepSite, type CsrepProfile } from "./csrep";
import type { CsstPage } from "./csst";
import { LeetifyClient } from "./leetify";
import { LobbyService, type LobbyAnswer, type LobbyOptions } from "./lobby";
import { logLine } from "./logger";
import { lookupLobbyPlayers } from "./lobby-lookup";
import { NO_SOURCE, SparingSource, WatchedSource, type PlayerSource, type SourceStatus } from "./player-source";
import { validateSteamKey } from "./steam/friends";
import { lookupPlayerName } from "./steam/player-name";
import { resolveVanity } from "./steam/vanity";
import { INITIAL_UPDATE_STATUS } from "./auto-update";

export interface Settings {
  /** The user's Leetify API key (https://leetify.com/app/developer). */
  leetifyKey?: string | null;
  /** The user's Steam Web API key (https://steamcommunity.com/dev/apikey). */
  steamApiKey?: string | null;
  /** Siren when a HIGH player is found (default on). */
  siren?: boolean;
  /** Siren volume from 0 to 1 (default 0.22). */
  sirenVolume?: number;
  /** Minimum evidence class that triggers the siren (default "very_high"). */
  sirenThreshold?: SirenThreshold;
  /** Open Steam's friends list window when it is closed, to find friends in the match (default on). */
  autoOpenFriendsList?: boolean;
  /** Look players up on csrep.gg (default on). */
  csrepEnabled?: boolean;
}

/** CSRep.GG's host, as the Cloudflare check and the window name it. */
export const CSREP_HOST = "csrep.gg";
export const CSST_HOST = "csst.at";
/** Players of past matches CSRep is asked about, of the five in two minutes it stands (csrep.ts CSREP_WINDOWS). */
const HISTORY_CSREP = { players: 2, perMs: 120_000 };
const DEFAULT_SIREN_VOLUME = 0.22;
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
  /** The Cloudflare-aware fetch for csrep.gg's pages (main.ts passes browser-fetch.ts's); without it CSRep is off. */
  csrepFetchImpl?: typeof fetch;
  /** The pause between csrep.gg's pages (ms); its own when left out. */
  csrepDelayMs?: number;
  /**
   * csst.at (main.ts passes a CsstSite): its summaries go on the rows, and its Leetify numbers are the fallback for
   * players Leetify's API doesn't know. Without it csst.at isn't asked.
   */
  csst?: PlayerSource<CsstPage>;
  fetchImpl?: typeof fetch;
  lobby?: LobbyOptions;
  /** Requests to Leetify in flight at once. */
  leetifyConcurrency?: number;
  /** Starting with Windows (a login item); absent where it isn't offered. */
  startup?: { get(): boolean; set(on: boolean): void };
  /** The SteamID64s the siren leaves out (the person's siren ignore list); asked only when it is about to go off. */
  sirenIgnore?: () => ReadonlySet<string>;
  /** Who was met in earlier matches (main.ts passes an EncounterBook). Without it nobody is said to have been. */
  encounters?: { seen(m: MatchState): void; forget(steamId: string): void; before(steamId: string): Encounters | null };
  /** Where the past matches are kept; without it there are none. */
  historyFile?: string;
}

export class Controller extends EventEmitter<{ state: [AppState] }> {
  readonly leetify: LeetifyClient;
  readonly csrep: CsrepSite;
  /** The sites as lookups use them: how each one fares shows in the window, and what it said is remembered a while. */
  private readonly sites: { csrep: PlayerSource<CsrepProfile>; csst: PlayerSource<CsstPage> };
  private lobby: LobbyService;
  /** The past matches; null when they aren't kept. */
  private readonly history: MatchHistory | null;
  /** Takes this controller's listeners off the game source; null while they aren't on it (before start(), after stop()). */
  private detachSource: (() => void) | null = null;
  private settings: Settings;
  /** Players the siren already went off for, in the current match. */
  private alerted = new Set<string>();
  /** True from stop() until the next start(): a name that turns up after that has nowhere to go. */
  private stopped = false;
  /** When Leetify last said it wants an API key (see lookup). */
  private leetifyKeyAskedAt = 0;
  /** When Leetify last refused the saved key: it is left out a while, as without a key (see lookup). */
  private leetifyKeyRejectedAt = 0;
  /** The lobby as last announced (null: none); told apart from a new match by isSameMatch. */
  private lastMatch: MatchState | null = null;
  state: AppState;

  constructor(private deps: ControllerDeps) {
    super();
    this.settings = { ...deps.store.load() };
    const key = this.settings.leetifyKey || deps.envKey || null;
    this.leetify = new LeetifyClient(key, deps.fetchImpl);
    this.csrep = new CsrepSite(deps.csrepFetchImpl ?? null, { delayMs: deps.csrepDelayMs });
    this.csrep.off = this.settings.csrepEnabled === false;
    this.sites = {
      csrep: new WatchedSource(CSREP_HOST, this.csrep, { onStatus: (s) => this.onCsrepStatus(s) }),
      csst: new WatchedSource(CSST_HOST, deps.csst ?? NO_SOURCE, { onStatus: (s) => this.onCsstStatus(s) }),
    };
    const steamKey = this.steamKey;
    this.lobby = this.createLobby();
    // The site puts up with few players at a time, and a match may begin any moment: the past leaves most of them to it.
    const csrepForHistory = new SparingSource(this.sites.csrep, HISTORY_CSREP.players, HISTORY_CSREP.perMs);
    this.history = deps.historyFile ? new MatchHistory({
      file: deps.historyFile,
      lookup: (ids) => this.lookup(ids, undefined, csrepForHistory),
      findBoard: (m) => findScoreboard(this.leetify, m),
      busy: () => this.state.match !== null || this.stopped,
      onChange: () => this.publish(),
    }) : null;
    this.state = {
      version: deps.version,
      history: this.history?.summaries ?? [],
      leetify: { hasKey: !!key, reachable: null, needsKey: false, fallback: { working: null, reason: null } },
      steam: { hasKey: !!steamKey },
      csrep: { reachable: null, enabled: this.csrep.enabled },
      notice: null,
      game: { source: deps.source.kind, running: false, problem: null, hint: null, rosterUnavailable: false },
      match: null,
      lobby: { rows: [], updatedAt: null, error: null },
      siren: {
        on: this.settings.siren ?? true,
        volume: clamp(this.settings.sirenVolume ?? DEFAULT_SIREN_VOLUME, 0, 1),
        threshold: this.settings.sirenThreshold ?? "very_high",
      },
      startWithWindows: deps.startup ? deps.startup.get() : null,
      autoOpenFriendsList: this.settings.autoOpenFriendsList ?? true,
      sitesNeedingCheck: [],
      webOverlayUrl: null,
      alert: { seq: 0, names: [] },
      update: INITIAL_UPDATE_STATUS,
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
    this.history?.start();
  }

  stop(): void {
    this.stopped = true;
    this.detachSource?.(); // what the source says after this has nowhere to go; start() listens again
    this.detachSource = null;
    this.deps.source.stop();
    this.history?.stop();
    this.lobby.dispose();
  }

  /** Where updating stands (main/auto-update.ts). */
  setUpdateStatus(update: UpdateStatus): void {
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
    this.update({ steam: { hasKey: !!this.steamKey }, notice: null }); // what was said about the old key
  }

  /** Switches reading csrep.gg on or off. */
  setCsrepEnabled(on: boolean): void {
    this.settings = { ...this.settings, csrepEnabled: on };
    this.deps.store.save(this.settings);
    this.csrep.off = !on;
    const sitesNeedingCheck = on ? this.state.sitesNeedingCheck : this.state.sitesNeedingCheck.filter((h) => h !== CSREP_HOST);
    this.update({ csrep: { ...this.state.csrep, enabled: this.csrep.enabled, reachable: null }, sitesNeedingCheck });
    if (on) this.lobby.forgetWhere((c) => !c.csrep);
  }

  private useKey(key: string | null): void {
    this.settings = { ...this.settings, leetifyKey: key };
    this.deps.store.save(this.settings);
    this.leetify.apiKey = key || this.deps.envKey || null;
    this.leetify.keyWorked = false;
    this.leetifyKeyRejectedAt = 0;
    this.state.notice = null; // what was said about the old key
    this.state.leetify = { ...this.state.leetify, hasKey: !!this.leetify.apiKey, needsKey: false };
    this.lobby.clear(); // asks again with the new key
  }

  // ------------------------------------------------------------------ settings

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
    this.update({ siren: { ...this.state.siren, on } });
  }

  setSirenVolume(volume: number): void {
    const sirenVolume = clamp(Number.isFinite(volume) ? volume : DEFAULT_SIREN_VOLUME, 0, 1);
    this.settings = { ...this.settings, sirenVolume };
    this.deps.store.save(this.settings);
    this.update({ siren: { ...this.state.siren, volume: sirenVolume } });
  }

  setSirenThreshold(threshold: SirenThreshold): void {
    const sirenThreshold: SirenThreshold = threshold === "very_high" ? "very_high" : "high";
    this.settings = { ...this.settings, sirenThreshold };
    this.deps.store.save(this.settings);
    this.update({ siren: { ...this.state.siren, threshold: sirenThreshold } });
    this.checkAlerts();
  }

  testSiren(): void {
    this.update({ alert: { seq: this.state.alert.seq + 1, names: [] } });
  }

  // ------------------------------------------------------------------ match

  private onMatch(m: MatchState): void {
    // Players added by hand are a list of their own with no match behind them: no siren, no "match" in the
    // window. A real match has us (or anyone else) in it.
    const inMatch = m.players.some((p) => p.via !== "manual");
    const current = inMatch ? m : null;
    if (!isSameMatch(this.lastMatch, current)) {
      // Another match (or none): the siren may go off again for the new lobby. The same match announced again, say
      // with its map name arriving after its roster, keeps what it had.
      this.alerted.clear();
      this.history?.next();
    }
    this.lastMatch = current; // always the newest announcement: it knows the most (the map, the players found since)
    if (current) this.deps.encounters?.seen(current);
    this.state.match = inMatch ? { map: m.map, mode: m.mode, phase: m.phase, missing: m.missing ?? null } : null;
    if (this.state.game.rosterUnavailable !== (m.rosterUnavailable === true))
      this.state.game = { ...this.state.game, rosterUnavailable: m.rosterUnavailable === true };
    this.lobby.setMatch(m.players.length > 0 ? m : null);
    this.lobby.setLocalSteamId(m.localSteamId);
  }

  /**
   * Adds a player to the current match by what the person pasted: a SteamID64, SteamID2/3, or a Steam or Leetify
   * profile link (a custom /id/ link is looked up at Steam). The lobby then checks them like any other player, siren
   * included. False, with a notice saying why, when nothing was added.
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
   * The person opened a Steam profile in the overlay (steam/overlay-profiles.ts). In a match with a player missing that is
   * most likely them, so they join the list. Nobody asked for anything, so it never says why it didn't work.
   */
  async profileOpened(url: string): Promise<void> {
    const source = this.deps.source;
    const input = parseSteamInput(url);
    if (this.stopped || !input || !source.hasRoomFor(input.kind === "id" ? input.steamId : null)) return;
    let steamId: string;
    if (input.kind === "id") steamId = input.steamId;
    else {
      const r = await resolveVanity(input.name, this.steamKey, this.deps.fetchImpl);
      if (!r.ok || this.stopped || !source.hasRoomFor(r.steamId)) return; // found in the meantime, or the match is over
      steamId = r.steamId;
    }
    if (source.addPlayer(steamId) !== "added") return;
    logLine("player added from a profile opened in Steam's overlay");
    await this.nameAddedPlayer(steamId);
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
    this.deps.encounters?.forget(steamId);
  }

  /**
   * Siren once per flagged player per match (the window plays it when alert.seq changes). With the siren off nobody is
   * announced, and nobody is marked as announced either: turning it on in the middle of a match sounds it for the
   * flagged players it hasn't gone off for.
   */
  private checkAlerts(): void {
    if (!this.state.match || !this.state.siren.on) return;
    const onlyVeryHigh = this.state.siren.threshold === "very_high";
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
  private lookup(steamIds: string[], onEarly?: (answers: LobbyAnswer[]) => void, csrep: PlayerSource<CsrepProfile> = this.sites.csrep): Promise<LobbyAnswer[]> {
    const keyless = this.state.leetify.needsKey && !this.leetify.apiKey;
    return lookupLobbyPlayers({
      leetify: this.leetify,
      csst: this.sites.csst,
      csrep,
      known: new Set((this.lastMatch?.players ?? []).flatMap((p) => ((p.isLocal || p.friend) && p.steamId ? [p.steamId] : []))),
      leetifyConcurrency: this.deps.leetifyConcurrency,
      // Without a key Leetify is left out, but asked again now and then in case it stops wanting one.
      skipLeetify: (keyless && Date.now() - this.leetifyKeyAskedAt < LEETIFY_KEY_REPROBE_MS) || Date.now() - this.leetifyKeyRejectedAt < LEETIFY_KEY_REPROBE_MS,
      onKeyRequired: () => {
        this.leetifyKeyAskedAt = Date.now();
        if (!this.state.leetify.needsKey) this.update({ leetify: { ...this.state.leetify, needsKey: true } });
      },
      onKeyRejected: (message) => {
        this.leetifyKeyRejectedAt = Date.now();
        if (this.state.notice !== message) this.update({ notice: message });
      },
      onLeetifyReach: (ok) => {
        if (this.state.leetify.reachable !== ok) this.state.leetify = { ...this.state.leetify, reachable: ok };
      },
    }, steamIds, onEarly);
  }

  // How each site fared when it was last asked (WatchedSource), for the window.

  private onCsrepStatus(s: SourceStatus): void {
    if (!this.csrep.enabled) return; // switched off while it was being asked
    this.followCheck(CSREP_HOST, s);
    const reachable = s.state === "ok", busy = s.busy === true;
    if (this.state.csrep.reachable !== reachable || this.state.csrep.busy !== busy) this.update({ csrep: { ...this.state.csrep, reachable, busy } });
  }

  private onCsstStatus(s: SourceStatus): void {
    this.followCheck(CSST_HOST, s);
    const next = { working: s.state === "ok", reason: s.detail && `Причина: ${s.detail}.` };
    const cur = this.state.leetify.fallback;
    if (cur.working !== next.working || cur.reason !== next.reason) this.update({ leetify: { ...this.state.leetify, fallback: next } });
  }

  /** Cloudflare's check wants the person: the window offers a button for it, until the site answers again. */
  private followCheck(host: string, s: SourceStatus): void {
    if (s.state === "check") this.siteNeedsVerification(host);
    else if (s.state === "ok" && this.state.sitesNeedingCheck.includes(host)) this.siteVerified(host);
  }

  // ------------------------------------------------------------------ state

  private update(patch: Partial<AppState>): void {
    Object.assign(this.state, patch);
    this.publish();
  }

  /** A friend is met all the time, and says so by being one. */
  private withEncounters(r: LobbyRow): LobbyRow {
    const met = r.steamId && !r.isLocal && !r.friend ? this.deps.encounters?.before(r.steamId) : null;
    return met ? { ...r, met } : r;
  }

  /** The class shown, and gone by for the siren, is the person's rule (shared/verdict.ts), not the one of Leetify's numbers. */
  private withVerdict(r: LobbyRow): LobbyRow {
    if (r.status !== "ok") return r;
    const { classification } = verdictOf(r);
    // No class at all (an answer that failed and is being retried) says more than "not enough data".
    return { ...r, classification: classification === "INSUFFICIENT_DATA" && r.classification === null ? null : classification };
  }

  /** A past match, for the page that shows it; its players are looked up again when that is due. */
  pastMatch(id: string): PastMatchView | null {
    return this.history?.open(id) ?? null;
  }

  private publish(): void {
    this.state.lobby = { rows: this.lobby.rows().map((r) => this.withEncounters(this.withVerdict(r))), updatedAt: this.lobby.updatedAt, error: this.lobby.error };
    if (this.lastMatch) this.history?.record(this.lastMatch, this.state.lobby.rows);
    this.state.history = this.history?.summaries ?? [];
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
