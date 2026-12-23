// State shared by the main process and the windows (the app's window and the page in Steam's overlay browser).

import type { PlayerReputation } from "./reputation-types";

/**
 * Classes from a player's public Leetify data: the more severe of how far above average they perform
 * (main/assess.ts) and how implausible their stats look (main/reputation.ts, bans included). They are never
 * "cheater" and never a probability.
 */
export type EvidenceClass = "NORMAL" | "ELEVATED" | "HIGH" | "VERY_HIGH" | "INSUFFICIENT_DATA";

export type Side = "T" | "CT";

/** One player in the current match, as the game reports it. */
export interface RosterPlayer {
  /** Position in Overwolf's roster (roster_0 .. roster_N). */
  slot: number;
  name: string;
  /** SteamID64 as a string. Null when the game didn't give one (bots, or a roster Overwolf couldn't fill). */
  steamId: string | null;
  side: Side | null;
  isLocal: boolean;
  /** How a friend was found when that was a guess: "profile" is the mini-profile fallback, whose text can be ten minutes
   * old. Absent for everyone Steam's players list, `status` or the friends list placed in the match. */
  via?: "profile" | "manual";
  /** One of the person's Steam friends. */
  friend?: boolean;
}

/** Players of the match Steam didn't name: `count` of the `of` others its mode has. */
export interface MissingPlayers {
  count: number;
  of: number;
}

/** The earlier matches a player was met in: how many, and when the last one was (ms). */
export interface Encounters {
  times: number;
  last: number;
}

/** Map phase from the game: warm-up, then live once the match starts. */
export type MatchPhase = "warmup" | "live" | "intermission" | "gameover";

export interface MatchState {
  map: string | null;
  mode: string | null;
  phase: MatchPhase | null;
  localSteamId: string | null;
  players: RosterPlayer[];
  /**
   * The game is in a map but Steam has listed no players for it, and has had time to: a community server or an offline
   * match, which don't report their players to Steam. Set by the Steam source only; manual players don't change it.
   */
  rosterUnavailable?: boolean;
  /** How many of the match's players Steam didn't name (friends, and who appears offline); null when nobody is missing, when
   * it is too early to say, or where players come and go. Set by the Steam source only. */
  missing?: MissingPlayers | null;
}

/** "skipped": beyond the first players of a big lobby, which are the only ones looked up (see main/lobby.ts). */
export type RowStatus = "loading" | "ok" | "no-steam-id" | "error" | "skipped";

export type AxisLevel = "LOW" | "MEDIUM" | "HIGH";

/**
 * Leetify's own numbers for a player, exactly as the Public API sends them (never rescaled or renamed, as
 * Leetify's developer guidelines ask), or null where the API sent none. The units are the API's: the ratings
 * have none, percentages are 0-100, preaim is degrees, reaction time is milliseconds.
 */
export interface PlayerMetrics {
  /** ranks.leetify: the overall Leetify rating. */
  leetify: number | null;
  aim: number | null;
  positioning: number | null;
  utility: number | null;
  clutch: number | null;
  opening: number | null;
  /** stats.preaim, shown as "Crosshair placement". */
  preaim: number | null;
  /** stats.reaction_time_ms, shown as "Time to damage". */
  reactionMs: number | null;
  /** stats.accuracy_head: the share of shots that hit the head. From the Leetify API, and from the "Head" figure in csst.at's accuracy tooltip. */
  headAccuracy: number | null;
  /** The share of kills that were headshots (csst.at's "HS kills"). A different metric from headAccuracy; csst.at data only. */
  headshotKills: number | null;
  sprayAccuracy: number | null;
  spottedAccuracy: number | null;
  counterStrafing: number | null;
  ctOpeningDuel: number | null;
  tOpeningDuel: number | null;
  premier: number | null;
  /** ranks.faceit: the FACEIT skill level, 1 to 10. */
  faceit: number | null;
  /** ranks.faceit_elo: the FACEIT Elo. */
  faceitElo: number | null;
  /** The matches the profile covers. */
  totalMatches: number | null;
  /** Win rate (0-1 fraction, e.g. 0.55 = 55%). */
  winrate: number | null;
}

/** What the newest matches say, from the per-match data of a public profile. Ours, computed from Leetify's numbers. */
export interface MatchSummary {
  /** Matches that went into it (the newest 30 at most). */
  count: number;
  /** Their average Leetify rating, in the units Leetify's website shows (+5.0 is a strong match). */
  avgRating: number;
  /** Share (0-1) of them with a strong rating. */
  strongShare: number;
  /** The newest few, newest first. */
  recent: { map: string | null; rating: number; playedAt: string | null }[];
}

/** The numbers behind a player's class: any player with some rating data. */
export interface PlayerDetail {
  /**
   * The Performance number on the card, 0-100: 50 is the median player, 100 the best and 0 the worst, going by the
   * Leetify rating, aim and clutch. Ours, not Leetify's. It says how well someone plays, not how odd that is: see `outlier`.
   */
  score: number;
  /** 0-100: how far above average the Leetify rating, aim and clutch are (0 at the average and for everyone below it). The class is decided on this, and the flagged list is sorted by it. */
  outlier: number;
  levels: { rating: AxisLevel; aim: AxisLevel; clutch: AxisLevel };
  metrics: PlayerMetrics;
  /** Where the numbers come from: Leetify's API, or csst.at, the fallback for players Leetify has no profile for. */
  source: "leetify" | "csst.at";
  /** From the per-match data; null when the API sent none (a private profile, or no matches yet). */
  matches: MatchSummary | null;
  /** First match timestamp reported by Leetify (ISO string), if available. */
  firstMatchDate?: string | null;
  /** Bans reported by Leetify (e.g. FACEIT, matchmaking), if any. */
  bans?: { platform: string | null; nickname: string | null; bannedSince: string | null }[];
}

/** One of CSRep's anomaly checks and how much it weighs ("No", "Low", "Medium", "High"...). */
export interface CsrepAnomaly {
  name: string;
  impact: string;
}

/** CSRep's Overwatch found the player cheating; `at` is the day of the match (ISO), null when that isn't known. */
export interface CsrepConviction {
  at: string | null;
}

/** An active FACEIT ban, as csrep.gg has it. */
export interface FaceitBan {
  /** In FACEIT's words: "smurfing", "platform abuse". */
  reason: string;
  cheating: boolean;
}

export interface CsrepSummary {
  trustScore: number | null;
  /** CSRep's anomaly checks (Match Manipulation, Medal Boosting...); empty when the page has none. */
  anomalies?: CsrepAnomaly[];
  bansCount: number;
  flagsCount: number;
  cs2Hours: number | null;
  inventoryUsd: number | null;
  statisticalTrust?: number | null;
  accountFlagsScore?: number | null;
  anomaliesScore?: number | null;
  accountBonusPct?: number | null;
  reactionMs?: number | null;
  preaim?: number | null;
  aimAccuracy?: number | null;
  headAccuracy?: number | null;
  kdRatio?: number | null;
  adr?: number | null;
  hltvRating?: number | null;
  kastPct?: number | null;
  wallbangKillPct?: number | null;
  smokeKillPct?: number | null;
  /** Null: there is none. Undefined: not known. */
  convicted?: CsrepConviction | null;
  faceitBan?: FaceitBan | null;
  /** The numbers csrep.gg shows in orange or red; only read when its statistical trust is low. */
  coloured?: string[];
}

export type CsstTone = "orange" | "red";

/** What csst.at's player page says (main/csst-profile-parse.ts); null where the page has nothing. */
export interface CsstSummary {
  /** The name csst.at shows for the player. */
  name: string | null;
  /** Premier rating now, and the highest of its recent range. */
  premier: number | null;
  premierPeak: number | null;
  /** FACEIT CS2: Elo, level (1-10), matches, win rate (%), K/D, headshot % and ADR, and the last match (ISO). */
  faceitElo: number | null;
  faceitLevel: number | null;
  faceitMatches: number | null;
  faceitWinrate: number | null;
  faceitKd: number | null;
  faceitHsPct: number | null;
  faceitAdr: number | null;
  faceitLastMatch: string | null;
  /** The Steam account: created (ISO), Steam XP level, CS2 commendations in total, and country code. */
  steamCreatedAt: string | null;
  xpLevel: number | null;
  commendations: number | null;
  country: string | null;
  /** The Leetify numbers csst.at mirrors: aim rating, crosshair placement (°), time to damage (ms), rating, HS kills (%), K/D. */
  kd?: number | null;
  aim: number | null;
  preaim: number | null;
  reactionMs: number | null;
  /** The colour csst.at shows them in, when it is one: orange for a pro's number, red beyond that. */
  tones?: { aim?: CsstTone; preaim?: CsstTone; reaction?: CsstTone };
  /** The page came without its FACEIT block (it loads later): no FACEIT numbers here don't mean no FACEIT. */
  faceitPending?: boolean;
  leetifyRating: number | null;
  hsKills: number | null;
}

export interface LobbyRow extends RosterPlayer {
  classification: EvidenceClass | null;
  /** The Leetify matches the profile covers (0 when unknown). */
  totalMatches: number;
  status: RowStatus;
  detail: PlayerDetail | null;
  /** The 0-100 reputation score, tier and reasons (main/reputation.ts); null when there was no lookup. */
  reputation: PlayerReputation | null;
  /** Optional CSRep.GG enrichment (bans, autoflag, hours, Steam account age). */
  csrep?: CsrepSummary | null;
  /** What csst.at's player page says (Premier, FACEIT, Steam account). */
  csst?: CsstSummary | null;
  /** Why there is no class (private profile, not on Leetify, rate limit...), for a tooltip. */
  note: string | null;
  /** The earlier matches this player was met in; null for a first meeting, a friend, and us. */
  met?: Encounters | null;
  /** UUID for the Steam friendship group this player belongs to in the current lobby; null when solo. */
  groupId: string | null;
  /** Group label for display, e.g. "3 friends"; null when solo. */
  groupName: string | null;
}

/** A player's line on the scoreboard of a finished match, from Leetify: what they did in that match alone. */
export interface ScoreLine {
  steamId: string;
  name: string;
  team: number;
  kills: number | null;
  deaths: number | null;
  assists: number | null;
  adr: number | null;
  /** Share of the kills that were headshots, percent. */
  hs: number | null;
  /** Degrees. */
  preaim: number | null;
  /** Milliseconds. */
  ttd: number | null;
}

export interface Scoreboard {
  /** Rounds won, by the team's number. */
  scores: Record<number, number>;
  lines: ScoreLine[];
}

/** A finished match as the history keeps it (main/history.ts). */
export interface PastMatch {
  id: string;
  map: string | null;
  mode: string | null;
  /** When it was first and last seen going on (ms). */
  at: number;
  seenAt: number;
  localSteamId: string | null;
  /** The players as they were shown in the match. */
  then: LobbyRow[];
  /** The players looked up again since, by SteamID64: when, when it is worth asking again, and what was found. */
  now: Record<string, { at: number; due: number; row: LobbyRow }>;
  board: Scoreboard | null;
}

/** A past match with how things stand with it, for the page that shows it. */
export interface PastMatchView extends PastMatch {
  /** Players are being looked up again. */
  checking: boolean;
  /** Why there is no scoreboard: it may still come, Leetify wants an API key, or it never came. */
  boardMissing: "soon" | "key" | "never" | null;
}

/** A line of the list of past matches. */
export interface PastMatchSummary {
  id: string;
  map: string | null;
  at: number;
  /** Rounds, ours first; null without a scoreboard. */
  score: [number, number] | null;
  /** How many players are HIGH or worse. */
  worth: number;
}

export type GameSourceKind = "steam" | "overwolf" | "replay";

export type SirenThreshold = "high" | "very_high";

export interface AppState {
  version: string;
  /** The finished matches, newest first. */
  history: PastMatchSummary[];
  leetify: {
    /** An API key is saved (or set in LEETIFY_API_KEY). Lookups also work without one, at stricter rate limits. */
    hasKey: boolean;
    /** null until the first lookup; false when Leetify couldn't be reached. */
    reachable: boolean | null;
    /** Leetify answered that it wants an API key and none is set: it is skipped, csst.at answers instead. */
    needsKey: boolean;
    /**
     * csst.at (main/csst.ts), Leetify's fallback. `working` is null until it was first asked; false when it couldn't be
     * read, with `reason` in plain words for the window.
     */
    fallback: { working: boolean | null; reason: string | null };
  };
  steam: {
    /** A Steam Web API key is saved. Used for grouping friends in the lobby. */
    hasKey: boolean;
  };
  csrep: {
    /** null until the first lookup; false when csrep.gg couldn't be read. */
    reachable: boolean | null;
    /** Players are looked up on csrep.gg (its pages, through the app's own browser). */
    enabled: boolean;
    /** csrep.gg takes a few players a minute, and some of these are still waiting for their turn. */
    busy?: boolean;
  };
  /** Shown once, e.g. "Leetify rejected the API key". */
  notice: string | null;
  game: {
    source: GameSourceKind;
    running: boolean;
    /** Why live data isn't available, in plain words (e.g. no Overwolf developer approval yet). */
    problem: string | null;
    /** A suggestion that isn't a problem, e.g. how to find friends of yours in the match; null when there is none. */
    hint: string | null;
    /** In a map, but Steam has no players list for it (community server or offline match); see MatchState. */
    rosterUnavailable: boolean;
  };
  match: { map: string | null; mode: string | null; phase: MatchPhase | null; missing?: MissingPlayers | null } | null;
  lobby: {
    rows: LobbyRow[];
    updatedAt: string | null;
    error: string | null;
  };
  /** The sound for a suspicious player found in the match (the window plays it, hidden in the tray or not). */
  siren: {
    on: boolean;
    /** From 0 to 1. */
    volume: number;
    /** The least suspicious class it goes off for. */
    threshold: SirenThreshold;
  };
  /** Start with Windows, minimized to the taskbar; null where it isn't offered (not an installed app). */
  startWithWindows: boolean | null;
  /** Open Steam's friends list window when it is closed (only does anything with Steam's debug port on). */
  autoOpenFriendsList: boolean;
  /** Sites (csrep.gg, csst.at) waiting for the person to pass Cloudflare's check; the window offers a button for each. */
  sitesNeedingCheck: string[];
  /** The player list's address for the Steam overlay's browser (main/web-overlay-server.ts); null until it is up. */
  webOverlayUrl: string | null;
  /** Bumped when a HIGH player is found in the current match; the window plays the siren on a change. */
  alert: { seq: number; names: string[] };
  /** Updates from the app's GitHub releases (main/auto-update.ts). */
  update: UpdateStatus;
}

/**
 * Where updating stands. off: not offered here (a development build, or not Windows); idle: not checked yet; checking;
 * current: nothing newer; downloading: a newer version is on its way (`version`, `percent`); ready: downloaded, and it
 * installs itself once CS2 is closed and the window isn't in use; error: the last check or download failed (`error`).
 */
export interface UpdateStatus {
  state: "off" | "idle" | "checking" | "current" | "downloading" | "ready" | "error";
  /** The newer version, while downloading and once ready. */
  version: string | null;
  /** 0-100 while downloading. */
  percent: number | null;
  /** What went wrong, short; only in the error state. */
  error: string | null;
  /** When GitHub last answered (ms since the epoch); null before that. */
  checkedAt: number | null;
  /** A downloaded update installs by itself. False for an install for all users: Windows would ask for permission, so
   * it waits for the person's click. */
  autoInstall: boolean;
}

/** What the window may ask the main process to do (exposed by the preload script). */
export interface Bridge {
  getState(): Promise<AppState>;
  onState(listener: (state: AppState) => void): () => void;
  /** Checks the key with Leetify and saves it when accepted; false (with a notice) when not. */
  setApiKey(key: string): Promise<boolean>;
  clearApiKey(): Promise<void>;
  setStartWithWindows(on: boolean): Promise<void>;
  setAutoOpenFriendsList(on: boolean): Promise<void>;
  setSiren(on: boolean): Promise<void>;
  setSirenVolume(volume: number): Promise<void>;
  setSirenThreshold(threshold: SirenThreshold): Promise<void>;
  testSiren(): Promise<void>;
  /** Opens the siren ignore list (a text file of SteamIDs the siren leaves out) in the person's text editor. */
  openSirenIgnoreList(): Promise<void>;
  openPlayer(steamId: string): Promise<void>;
  /**
   * Adds a player by SteamID64, SteamID2/3 or a Steam or Leetify profile link, so the lobby checks them like anyone
   * else, in a match or not (they are the whole list when there is no match). False (with a notice) when the text
   * names no player or the player can't be added.
   */
  addPlayer(input: string): Promise<boolean>;
  /** Takes a player added by hand off the list. */
  removePlayer(steamId: string): Promise<void>;
  /** Opens leetify.com (the "Data Provided by Leetify" link). */
  openLeetify(): Promise<void>;
  /** Opens leetify.com/app/developer (the API key page). */
  openDeveloperPage(): Promise<void>;
  /** Opens steamcommunity.com/dev/apikey in the browser. */
  openSteamDeveloper(): Promise<void>;
  /** Saves a Steam Web API key; returns false if empty. */
  setSteamApiKey(key: string): Promise<boolean>;
  /** Removes the saved Steam Web API key. */
  clearSteamApiKey(): Promise<void>;
  /** Switches looking players up on csrep.gg on or off. */
  setCsrepEnabled(on: boolean): Promise<void>;
  /** Opens the player's CSRep.GG profile in the browser. */
  openCsrepPlayer(steamId: string): Promise<void>;
  /** Opens the player's csst.at profile in the browser. */
  openCsstPlayer(steamId: string): Promise<void>;
  /** Opens a visible window where the person passes a site's Cloudflare check (csrep.gg, csst.at); true once passed. */
  verifySite(host: string): Promise<boolean>;
  /** Checks GitHub for a newer version now; a newer one downloads by itself (see AppState.update). */
  checkForUpdates(): Promise<void>;
  /** Restarts the app into the downloaded update now, CS2 running or not. Nothing happens without one. */
  installUpdate(): Promise<void>;
  /** Opens the GitHub releases page. */
  openReleases(): Promise<void>;
  /** Puts text on the clipboard; false when it couldn't. */
  copyText(text: string): Promise<boolean>;
  /** Makes the app's window as tall as its page. */
  fitWindow(pageHeight: number): Promise<void>;
  /** Whether the app's window is on screen (not in the tray, not minimized); only the window's own page has it. */
  windowShown?(): Promise<boolean>;
  /** Told each time the app's window is shown or hidden, so its pictures move only while somebody can see them. */
  onWindowShown?(listener: (shown: boolean) => void): () => void;
}
