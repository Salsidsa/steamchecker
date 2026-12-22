# CS2Clean Design Document

## Overview

CS2Clean is an Electron desktop companion that checks player reputations using Leetify's Public API. When a match loads, the app looks up the first 10 players (plus up to 5 you add by hand) and shows each one's class (who is worth a look, see Verdict) and reputation score (0–100, 100 = nothing unusual), in its window and on a page for Steam's own overlay browser.

The app does not look at demos and makes no accusations. Treat a flag as "worth a closer look", not as proof of cheating.

## Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                        Electron App                         │
├──────────────────────┬──────────────────────────────────────┤
│   Main Process       │   Renderer Process                   │
│                      │                                      │
│  ┌───────────────┐   │   ┌──────────────────────────────┐   │
│  │   Controller  │───┼──►│   Desktop Window (React)     │   │
│  │               │   │   │   - Match & Lobby            │   │
│  └───────┬───────┘   │   │   - Keys & APIs              │   │
│          │           │   │   - Steam overlay (address)  │   │
│  ┌───────▼───────┐   │   │   - Settings & Status Bar    │   │
│  │  Game Source  │   │   └──────────────────────────────┘   │
│  │  Game Source  │   │                                      │
│  │  (Steam/      │   │   ┌──────────────────────────────┐   │
│  │   Overwolf/   │   │   │   Steam-overlay page (web)   │   │
│  │   Replay)     │   │   │   - Player list, read-only   │   │
│  └───────┬───────┘   │   │   - Over HTTP, 127.0.0.1     │   │
│          │           │   └──────────────────────────────┘   │
│  ┌───────▼───────┐   │                                      │
│  │  LobbyService │   │                                      │
│  │               │   │                                      │
│  └───────┬───────┘   │                                      │
│          │           │                                      │
│  ┌───────▼───────┐   │                                      │
│  │ LeetifyClient │   │                                      │
│  └───────────────┘   │                                      │
├──────────────────────┴──────────────────────────────────────┤
│  Shared Types (types.ts)                                    │
└─────────────────────────────────────────────────────────────┘
```

### Process Separation

- **Main process**: Controller, game sources, lobby service, Leetify client, window management, IPC
- **Coplay worker**: Separate utility process that reads Steam's players list (isolated from the app so a Steam client quirk can't crash it). Uses [`koffi`](https://github.com/Koromix/koffi), a native FFI library, to call Steam's native API without a full native addon.
- **Friend finding** (see below) uses plain `fs` and `fetch` in the main process; only the coplay read is isolated in the utility process
- **Renderer**: one React window, which receives state via IPC and uses the bridge for IPC calls, and the page for Steam's overlay browser, which polls the state over HTTP

## Components

### Controller (`src/main/controller.ts`)

The central state machine. Connects game sources to the lobby service, manages settings, and publishes state to the window.

**Responsibilities:**
- API key management (validate, save, clear)
- Match lifecycle (warm-up, live, half-time intermission, game over)
- Lobby lookups and caching
- Siren alert management

**State model:**
```typescript
interface AppState {
  version: string;
  leetify: { hasKey: boolean; reachable: boolean | null; fallback: { working: boolean | null; reason: string | null } };
  steam: { hasKey: boolean };
  notice: string | null;
  game: { source: GameSourceKind; running: boolean; problem: string | null; hint: string | null; rosterUnavailable: boolean };
  match: { map: string | null; mode: string | null; phase: MatchPhase | null } | null;
  lobby: { rows: LobbyRow[]; updatedAt: string | null; error: string | null };
  siren: { on: boolean; volume: number; threshold: "high" | "very_high" };
  startWithWindows: boolean | null;
  autoOpenFriendsList: boolean;
  alert: { seq: number; names: string[] };
  update: UpdateStatus;  // off | idle | checking | current | downloading | ready | error (main/auto-update.ts)
}
```

### Game Sources (`src/main/game/`)

Abstract class for reading match data from different platforms:

```typescript
abstract class GameSource extends EventEmitter<GameSourceEvents> {
  abstract readonly kind: "steam" | "overwolf" | "replay";
  abstract start(): void;
  abstract stop(): void;
  addPlayer(steamId: string): AddPlayerResult;   // "added" | "duplicate" | "full" | "unsupported" (only the Steam source adds players)
  setPlayerName(steamId: string, name: string): boolean; // puts a name on a player added by hand once it is known
  removePlayer(steamId: string): boolean;        // takes a player added by hand off again
}

interface GameSourceEvents {
  match: [MatchState];
  running: [boolean];
  problem: [string | null];
  hint: [string | null];       // a suggestion that isn't a problem; null clears it
  line: [RecordedLine];        // every update as a recording line (what --record writes)
}
```

**Steam** (`steam.ts`):
- Reads players from Steam's "recently played with" list via native coplay API
- Uses CS2 Game State Integration (GSI) for match phases, map name, local Steam ID
- Does NOT provide team information (Steam's API doesn't include it)
- Fills missing players with friends, which the coplay list leaves out (see "Finding friends in the match")

**Overwolf** (`overwolf.ts`):
- Uses Overwolf's Game Events Provider (GEP) for CS2 game events
- Provides team information (T/CT) from `match_info.roster_N.team`
- Requires Overwolf approval for the app

**Replay** (`replay.ts`):
- Plays a recorded session from a JSONL file
- For testing without CS2 running
- Recording format (JSON Lines; lines starting with `//` are comments): `{"t": <ms>, "kind": "running", "value": <boolean>}` or `{"t": <ms>, "kind": "info", "category": <string>, "key": <string>, "value": <data>}` (an `info` line may also carry `feature`)
- Recordings made with `--record` (Overwolf only) go to `recordings/` in the app's data folder

**GEP** (`gep.ts`):
- Parses Overwolf GEP info updates into a MatchState
- Handles roster entries, map/mode detection, phase transitions
- Extracts team info from roster entries

### Finding friends in the match (`src/main/steam/`)

Steam's coplay list leaves out people who are already your friends. What was tried for finding them, and found empty on both Windows and Linux: the game server address and lobby ID in the Steam client's game info (CS2 reports neither, and the Web API's `gameserverip` and `lobbysteamid` are empty too), and rich presence through the Steam client interface, even after `RequestFriendRichPresence` (Steam appears to give it only to the game itself). What does work:

| Source | Modules | Needs | Nature |
|--------|---------|-------|--------|
| `status` names | `console-log.ts`, `name-match.ts`, `friend-names.ts` | CS2 launched with `-condebug`; the user runs `status` | Exact |
| Friends list status lines | `steam-ui.ts`, `steam-ui-page.ts`, `friends-window.ts` | Steam's debug port on | Live, matched on an identical line |
| Mini-profile | `miniprofile.ts` | Nothing; used only when neither above is in use | A guess, up to ~10 minutes old |

`capabilities.ts` says what is available and why not; `game/steam.ts` runs it all.

**Capabilities** (`capabilities.ts`). Every system touch goes through an injectable `io`, so the decisions are tested.
- *Debug port*: always 8080 (Steam doesn't let it be changed, and the app has no setting for it), probed at `127.0.0.1:8080/json`. On Linux Steam's web helper command line in `/proc` (`--remote-debugging-port=8080`) says whether the flag is on. A closed port is explained: Steam not running, running without the flag, or the flag file (`.cef-enable-remote-debugging`) present but Steam not restarted. On Windows the command line isn't read, so a closed port is just "unknown".
- *console.log*: `game/csgo/console.log` next to CS2's `cfg` folder. It is "active" when written to since the session began; `profileFallbackWanted` also counts a write within the last two hours as in use, because the app may have started mid-match.
- `friendsHint` and `profileFallbackWanted` are pure functions of these, and `main.ts` shares one look at them (at most every 10 s) between the hint and the fallback.

**Friends list** (`steam-ui.ts`). Steam's friends list shows each friend's rich presence ("Competitive - Office [ 5 : 0 ]": mode, map and score). With the debug port on, the app evaluates a read-only script in the Friends List page over the local DevTools protocol, joins the rows to the Steam client's friends in CS2 by persona name, and adds friends whose line equals ours. They are re-checked on every scan: they stay while they remain in our mode and map (two players' scores can differ for a moment at a round end) and drop out when they leave. A failed read keeps what was found before. The window's title is localized, so `isFriendsWindowTitle` knows all 26 titles Steam uses.

**Opening the window** (`friends-window.ts`). When the window is closed the app asks Steam for it with `steam://open/friends`, the only `steam://` address it ever opens, then waits up to 5 s for the page to appear. Rules: only with the debug port reachable and the setting (`autoOpenFriendsList`, on by default) on; once after start-up (first try 12 s in, so a running CS2 has sent a heartbeat; up to 8 tries 15 s apart while Steam may still be starting) and in a match's warm-up while a friend is in CS2 and a slot is empty; never in a live round, at half-time or on the end screen; at most once a minute and 3 times per match; one try at a time.

**`status`** (`console-log.ts`, `name-match.ts`, `friend-names.ts`). `LogTailer` polls the file every 250 ms, starts at its end (a file that appears later is read from its start), and copes with truncation, replacement, CRLF, half-written lines and characters split across reads. `StatusParser` reads the block `status` prints (`---------players--------` ... `#end`), skipping bots and `[NoChan]` slots; it carries names, not Steam IDs, so the names are matched to friends: the ones Steam says are in CS2 (with names, from `coplay.ts`) plus, with a key, all friends from the Web API (`GetFriendList` + `GetPlayerSummaries`, batches of 100, cached 5 minutes, a failure remembered as long). A name counts only when it fits exactly one friend and one lobby entry; players the app already has, and the user, use up lobby entries first, so a stranger and a friend with the same name aren't mixed up. Lists are accepted only while in a match, an arriving list triggers a scan at once (or right after the one running), and matched friends stay for the match.

**Profiles opened in the overlay** (`overlay-profiles.ts`). Steam's browser logs the address of every tab it opens to
`<Steam>/logs/webhelper.txt` ("CreatingView … url:https://steamcommunity.com/profiles/<id>/"). The file is followed like
`console.log`, and a profile opened while a player is missing (`SteamSource.hasRoomFor`) goes to `Controller.profileOpened`, which adds
them as a player added by hand.

**Who is missing** (`MatchState.missing`). In modes with a fixed lobby (`hasFixedLobby`), the mode's players minus the ones on the list.
Not before the map has been up for 45 seconds, since CS2 reports players to Steam in batches, and not when Steam listed nobody
at all (`rosterUnavailable` says that).

**Mini-profile** (`miniprofile.ts`). A friend's rich presence from `steamcommunity.com/miniprofile/<account id>`, which anyone can read. It is a fallback because the page refreshes only about every 10 minutes: only map and mode are used (never the score), friends on our map in a mode that can be ours are added only if they all fit the empty slots (otherwise none: the lines are too old to tell who is in this match), they are marked `via: "profile"` (a "maybe" badge), and they are worked out afresh each scan. Lookups are cached for 2 minutes, share a request in flight, and back off for 5 minutes after a 429 or a Steam error. Up to 12 friends per scan.

The same page also names a player added by hand when there is no Steam key (`parseMiniprofileName`, the element with the class `persona`): see "Check a player" below.

**Roster** (`game/steam.ts`). The players we are sure of come first: the players list, then `status` friends, then friends-list friends, each friend once, up to the mode's size (a friend both of the last two find counts as a `status` friend). The mini-profile's guesses come after, and never count towards the match being complete or take a slot from an exact source.

**Hint**. While a friend is playing CS2 and a slot is empty, `game.hint` carries one line (shown in the window): nothing when the friends list will find them by itself or `status` has been run, otherwise a prompt to run `status`, with what it needs (`-condebug`) and what the friends list needs when those aren't set up. It is worked out at most every 15 s.

Every source fails closed: when one can't be read, nothing is added and the others carry on. `npm run friends-ui` and `npm run console-status` show what each can see.

### Lobby Service (`src/main/lobby.ts`)

Manages player lookups and caching:
- Looks up players on Leetify when a match loads
- Caches settled results in memory and on disk (`src/main/player-cache.ts`, `player-cache.json`, 6-hour TTL, capped at 500 entries)
- Handles rate limiting and retries; a player whose answer failed for now still shows what the other sites said (CSRep's data while csst.at is down)
- Tops up player list with scraped data from csst.at when API returns "not found"
- Enriches lobby rows in parallel from csrep.gg's player pages (`src/main/csrep.ts`, read through the Cloudflare-aware `browser-fetch.ts`)
- Only looks up the first 10 players of a lobby, plus up to 5 added by hand

### Leetify Client (`src/main/leetify.ts`)

HTTP client for Leetify's Public API:
- Validates API keys
- Fetches player profiles by Steam ID (concurrency 6)
- Handles rate limiting and retries
- Takes csst.at's numbers for players Leetify has no profile for (see below)

### Player sources (`src/main/player-source.ts`)

csrep.gg (`csrep.ts`) and csst.at (`csst.ts`) are adapters of one interface, `PlayerSource`: give it
Steam IDs, get an answer for each of them. There are three kinds of answer, and the difference between the last two matters:

- `data`: what the site says about the player.
- `nothing`: the site answered that it doesn't know the player. Worth remembering (the lobby cache's 6 hours).
- `missed`: the site said nothing (Cloudflare's `check`, `busy` for "too many requests", `unavailable`, or an answer the app couldn't read,
  `broken`). The player is asked about again after `ENRICHMENT_RECHECK_MS` (3 minutes), except after a refused key.

A lookup never throws and never leaves a player out. `askEach` holds the rules the adapters share (pace, one player's
failure costs only that player, the check and a refused key stop the batch; csrep.gg asks a player whose page failed last
after that, since its first player stands for the site); `site-page.ts` reads one page of a site behind
Cloudflare. The controller wraps each adapter in a `WatchedSource`, which reports how the site fared to the window and
remembers what it said for 30 minutes, so looking a player up again for one site's sake costs the others no request.

### csrep.gg (`src/main/csrep.ts`)

Read once per player from `https://csrep.gg/player/<steamId>`, through `browser-fetch.ts`.

**The app goes by its own name.** Electron's User-Agent is left as it is, app name included. Up to 1.0.6 the session called itself
plain Chrome; `session.setUserAgent` doesn't reach a page's workers, so Cloudflare's check saw two names in one visit, gave the
person a clearance for their click, and then refused it, over and over. Under its real name the app is let in, mostly
without a click. Don't disguise it again.

**Windows.** Cloudflare lets a window of the session in but still refuses plain requests, so after the first refusal the site is
asked through hidden windows alone for an hour (`withPageFallback`). `CSREP_READY` waits for the scores and the anomaly checks. The
page's scripts, styles and its 4.7 MB cookie consent dialog are dropped before it is read.

**Pace.** A page in a window makes csrep.gg answer a dozen requests, and it says 429 after about five of them in a row.
`CSREP_WINDOWS` keeps to five in two minutes; the other players are `busy`, show "в очереди", and are asked about a minute later.
Strangers come first, us and our friends last. A 429 stops the batch at once.

### csst.at (`src/main/csst.ts`)

Read once per player, for two things: the summary on the rows, and Leetify's numbers for players Leetify has no profile for.
It fetches `https://csst.at/profile/<steamId>` with 2 workers and a 1200-1600 ms pause between requests. Since December
2026 the fetched page has only the Steam account in it: Leetify, FACEIT and Premier load in a browser, so the page is
opened in a hidden window as well. Leetify's numbers come last, in a request of their own after their block is there, and
take a second or five for a player nobody looked at lately. `CSST_READY` waits for all of it, for 14 seconds at most. A
page that still hadn't finished is shown as far as it got, marked `unfinished`, and asked for again in three minutes
(three windows at most), instead of being kept as "no data" for six hours. A 404 counts the same: the site answers it with
"Loading profile…" for a player it is only starting to load.

**Failures are never silent.** They are logged (`warn("csst.at", ...)`) and the window shows "csst.at недоступен" with the
reason. A player csst.at couldn't answer for gets a note saying so, not "profile isn't public".

### csst.at HTML parser (`src/main/csst-parse.ts`)

Pure JS function that parses csst.at's HTMX HTML response into a `LeetifyProfile` using a linear-time tag scanner (no regex backtracking). Extracts aim, utility,
rating, preaim, reaction time, headshot kills (csst.at's "HS kills", the share of kills that were headshots: not the
API's headshot accuracy, so it goes into `stats.headshot_kill_percentage` and is scored on its own range),
spray accuracy, counter-strafing ratio, and total games from the HTML by matching element IDs like `leetify-aim-{steamId}`.
The accuracy element's tooltip (`Spotted enemy: 29.9% / Head: 15.6%`) gives `stats.accuracy_enemy_spotted` and `stats.accuracy_head`,
found by label; the win rate (`leetify-winrate-…`, "43%") becomes the 0-1 fraction `PlayerMetrics.winrate` is. With them the card shows "Headshot accuracy" (headshot kills only when there is no accuracy) and the reputation can
use head accuracy, spotted accuracy and the "moving" check for csst.at players too.
It reads each element's visible text only (tags and their attributes dropped, nested elements of the same name skipped) and takes
the last number in it. That matters because csst.at wraps aim, preaim and time to damage in a "compare with pros" button that holds an
icon (`stroke-width="1.75"`) and a `data-pro-distribution` attribute full of numbers; reading those as stats gave 1.75 for all three.
The number of matches is only in that attribute's data since December 2026 (`games`); without it nobody could be rated.
`fixtures/csst-profile.html` holds the blocks the app reads from a real page, `fixtures/csst-leetify-loading.html` the Leetify block
before its numbers arrive, and `fixtures/csst-leetify-extra.html` an older answer (the pro lists cut short in all of them): when csst.at
changes its markup, capture the page again (`npm run probe -- --only=csst --render`) and run `test/csst*.test.ts`.
The profile is marked `source: "csst.at"`: csst.at shows at most the last 30 matches, so assess.ts counts 30 matches there
as a full sample (50 for the API). csst.at sends no positioning rating, so the reputation's `lopsided` signal compares the
aim rating with utility alone (against a range moved up by 5 points, because one rating varies more than the mean of two).

### Verdict (`src/shared/verdict.ts`)

The class every page shows and the siren goes by. The rule looks at csst.at's numbers, then FACEIT, then CSRep, and nothing else: bans, match history and the reputation score have no say.

The score, 0 to 100, is what aim, time to damage and preaim are worth plus what CSRep's doubt is worth.

- Numbers go by `CURVES`: nothing up to where good professionals are, then points in straight lines, so no small difference moves a player far. One number beyond professionals makes HIGH at most; VERY_HIGH takes several, or CSRep's doubt with them. Numbers are compared as shown, and 0 is no measurement.
- csst.at's own colour (`CsstSummary.tones`) sets a least number of points (`COLOURED`). Anything red there is HIGH at least (the person's rule), unless FACEIT explains it; the points for numbers are raised to make 45 in all, so a red number and a small doubt don't add up to VERY_HIGH. It gives no colour to numbers of a few matches; those count, but for less (`FEW_MATCHES`).
- A FACEIT match within 4 months (134 days, the last one shown as "4 мес") takes the points for numbers away. A last match longer ago is marked for everybody. While csst.at hasn't said about FACEIT, or gives a rating without a date, numbers are worth at most 20, nobody is VERY_HIGH, and nobody HIGH but for a low trust.
- CSRep's trust under 80 is 45 to 65, so HIGH by itself and never VERY_HIGH; a doubt about the statistics alone 25 to 40.

The weights are the person's rule in numbers, tried on the players of their last matches, not measured on known cheaters.

| Class | Points |
|---|---|
| VERY_HIGH | 70 and more |
| HIGH | 45 and more |
| ELEVATED | 20 and more |
| INSUFFICIENT_DATA | none, and no numbers on csst.at or Leetify |

`verdictOf` also returns the steps it took and the numbers that counted, so the pages explain the class with the same rule that set it. `controller.ts` puts the class on each row when it publishes the state.

### Scoring System

Two independent scores computed from the same Leetify profile, shown on a player's card. Neither decides the class above:

#### Performance (`src/main/assess.ts`)

**Question**: "How far above average does this player perform?"

**Signals**:
- Leetify rating (50% weight) — from recent matches or overall rating
- Aim rating (35% weight)
- Clutch rating (15% weight)

**Two numbers from the same signals**:
- *Performance* (the card, 0–100): 50 is the median player, 100 the best, 0 the worst. It looks both ways: the mean rating over 6, the aim rating (Leetify sets the average to 50) and the clutch rating over 0.21 are each measured from the median, with the weights above. Thin data pulls it towards 50. It says how well someone plays, not how odd that is.
- *Outlier score* (`detail.outlier`, 0–100): how far above average the signals are, 0 for everyone at or below the average. Its own class is decided on this, and the flagged list is sorted by it.

**Classes**: NORMAL, ELEVATED, HIGH, VERY_HIGH, INSUFFICIENT_DATA

**Rules**:
- One strong number alone never flags a player — signals must agree
- VERY_HIGH requires both rating AND aim signals to be strong
- Score is discounted for thin data (few matches)
- Not evidence of cheating — top players, pros, and smurfs score high too

#### Reputation Score (`src/main/reputation.ts`)

**Question**: "How implausible do the numbers look, given the player's skill and rank?"

**Signal families**:
- **Mechanics**: extreme values for rank (aim rating and reaction time count most, then preaim, headshot accuracy, headshot kills (csst.at data only), spray and spotted accuracy, opening duels, counter-strafing). The ranges are the pros' stats; a lower Premier rating or FACEIT level slides them down by half the gap to the average player of that rank (`src/main/rank-means.ts`, Leetify's Performance Metric Tool, September 2026). Premier 20k and up counts as the top, because those averages are skewed by cheating accounts.
- **Coherence**: stats that contradict each other (high aim but low positioning/utility, high headshot accuracy but low stopping)
- **Trajectory**: sudden improvements, a high mean rating with almost no below-average matches, unnaturally steady reaction times, FACEIT vs non-FACEIT divergence

**Tiers**: TRUSTED, NORMAL, WATCH, SUSPICIOUS, VERY_SUSPICIOUS, BANNED, UNKNOWN

**Rules**:
- A ban on record decides everything (BANNED, score 0)
- Worst tiers require two active families
- Score is 0–100 (100 = nothing unusual)
- Not proof of cheating — only a ban is hard evidence

### In the game (`src/main/web-overlay-server.ts`, `src/renderer/web.tsx`)

The player list is a web page for the browser in Steam's overlay (Shift+Tab, then the browser), served on `127.0.0.1` with a
token in its address and read-only. Steam draws its overlay in the game itself, so the page shows in every display mode,
exclusive fullscreen included. The app has no window over the game and registers no hotkeys.


### Desktop Window (`src/renderer/desktop.tsx`)

One page, no tabs, in the look of an old desktop on a graphite field of dots (after contentarchitecture.dev and edoardolunardi.dev, nothing copied). The players are shown only in the game. A menu bar on top (the clicks' switch, whether CS2 runs, the time), then:
- **Notes** (`components/Notes.tsx`), only when there is something to say: a downloaded update, a site waiting for the person's check, a problem with the game's data, csst.at not answering
- Two columns of little windows (`components/Panel.tsx`), as tall as each other: on the left **Сейчас** (`Now.tsx`: what the app is doing over the map's name drawn in characters, the address of the page for Steam's overlay browser, "?" for how to open it, rings of text round a crosshair) and **Программа** (`Settings.tsx`: Start with Windows, Steam's friends list); on the right **Сирена** (`Settings.tsx`: on or off, who sets it off, volume, the ignore list) and **Сайты и ключи** (`Sources.tsx`: a lamp for whether each site answers, the Cloudflare check, CSRep's switch, the optional Leetify and Steam Web API keys)
- The bottom line: the version and updates, the fork's credit, Leetify's badge

The band the map's name is drawn in takes whatever height the left column has to spare, so the columns end level with nothing empty. The pictures (`art/text-art.ts`: the dithered field, which thins round the pointer, the word in characters, the rings) are drawn at up to 60 frames a second by one clock (`art/loop.ts`; each picture is made cheap enough for that: the field's cloud is worked out per 4 by 4 dots, half the canvas a frame, the word's characters are set only when the grain changes, the rings are lettered once and only turned), only while the window is on screen: `main.ts` tells the page (`window:shown`), since it keeps running in the tray. The mouse clicks wherever it is pressed, down and up (`art/clicks.ts`, made with Web Audio; the overlay page too), off with "Звук" or M. Geist and Geist Mono (OFL, with Cyrillic) are bundled.

The window can't be resized: the page tells `main.ts` its height (`window:fit`) and the window takes it, so there is no empty space whatever is shown. A page taller than the screen scrolls. The window plays the siren (`use-siren.ts`), hidden in the tray or not: `main.ts` keeps it unthrottled and lets it play sound without a click. There is one look; no themes.

### The list and the dossier (`src/renderer/board/`)

What the page in the game is made of, in the window's look (little windows on a graphite field of dots, on top a strip with the map's name in characters and half rings of text rising from its edge, a line for each player under one row of column names, the dossier under the list as wide, the board enlarged in steps (zoom) to fill a bigger screen rather than stretched, the class of each player on a filled plate at the row's right edge, and in the dossier who it is with the links on one line, over three parts whose lines stand level: why, the numbers against the pros, CSRep):
- `model.ts` turns the app's state into what they say (order, numbers, marks, reasons); pure, tested without a page.
- `Board.tsx` and `board.css` lay it out: the list, and the picked player's dossier. Players Steam left out are UNKNOWN rows; friends who play together share a "пати" tag. The dossier names them (a name opens theirs), and their rows are marked while one of them is picked. How much there is against a player shows in dots down the row's edge: sparse, dense, red. An old FACEIT match is not on a plate in the list: the date says it, and the dossier gives it as a reason.
- The pictures are the window's (`art/text-art.ts`). The page moves only while it is used (`art/loop.ts` `useAwakeWhileUsed`): the field drifts and thins round the pointer, a light passes over the map's name, the rings turn and the red row's dots crawl, for 10 seconds after the mouse or a key, at up to 60 frames a second. In the game the overlay has the mouse only while it is open, so a page pinned over the game stands still and costs it nothing.
- Red is kept for VERY_HIGH alone. Geist and Geist Mono (OFL, with Cyrillic) are bundled; the stats' columns are sized for Geist Mono, by the list's own width.

## Data Flow

```
Game Source → MatchState → Controller → LobbyService → LeetifyClient
                                                    ↓
                                              Player Profiles
                                                    ↓
                                    assessProfile() + assessReputation()
                                                    ↓
                                               LobbyRow[]
                                                    ↓
                                    IPC → window, HTTP → Steam-overlay page
```

## Settings

Stored in `%APPDATA%\CS2Clean` (Windows), `data` beside `CS2Clean.exe` (the portable zip, see "Portable build") or `~/.config/CS2Clean` (Linux):

```typescript
interface Settings {
  leetifyKey?: string | null;      // Encrypted with the OS keychain; plain text only when none is available
  steamApiKey?: string | null;     // Optional, encrypted: friendship badges, and friend names for `status`
  siren?: boolean;                  // Default: true
  sirenVolume?: number;             // 0..1, Default: 0.22
  sirenThreshold?: "high" | "very_high"; // Default: "very_high"
  autoOpenFriendsList?: boolean;    // Open Steam's friends list window when needed. Default: true
}
```

**Players met before** (`encounters.ts`): `encounters.json` in the same folder has, for each Steam ID, the times of the Premier
and Competitive matches that player was in, kept for a year. A match announced again within two hours on the same map with
at least half the same players is the same match, so a restart in the middle of one doesn't count twice. The row says "встречал N
раз" for the matches before this one; friends show "друг" instead. Taking a player off the list takes this match off their record.

**Siren ignore list**: a text file of its own, `siren-ignore.txt` in the same folder, not a setting in `settings.json`. A person edits it by hand, so it is plain text: one SteamID per line (`parseSteamInput` reads SteamID64, SteamID2, SteamID3 and `/profiles/` or Leetify links; a custom `/id/name` link needs a lookup at Steam and is reported instead), `#` comments, and a label after an ID. `main/siren-ignore.ts` makes the file with instructions in it when there is none, and `SirenIgnoreList.ids()` re-reads it when its size or time has changed (a missing file is an empty list; a file that can't be read just now keeps the last list). The `Controller` takes it as a dependency (`sirenIgnore`) and asks only when a siren is about to go off: `checkAlerts()` drops the listed players from the flagged ones and does not mark them as announced, so a player taken off the list mid-match sets the siren off at the next update. The list affects the siren only: a listed player keeps their class and reputation, and the Test button ignores it. **Settings > Ignore list** (`siren:open-ignore-list`) opens the file with `shell.openPath`, or shows it in the file manager when no program opens `.txt`.

## Build and Distribution

### Build Pipeline

```
TypeScript → Vite (renderer) + tsc (main) → Electron
                                              ↓
                                    electron-builder
                                              ↓
                         Windows: NSIS installer + portable .zip
                         Linux: AppImage + tar.gz
```

The release workflow also verifies the packaged `app.asar` with `npm run check:package`.

### Package Verification

```bash
npm run check:package    # verify a packaged app's asar contains expected files
```

Runs `electron-builder --linux dir --x64` to create a dir output, then `tools/check-package.mjs` inspects the
`app.asar`: the file named by `package.json`'s `main` must be in it, and every relative `require()` in the app's own
code (`dist/**/*.js`) must point at a file that made it into the archive (the installer once left out `dist/shared`).
Useful for catching packaging regressions before publishing.

### Portable build

The portable build is a zip of the unpacked app (`npm run dist:zip`), not electron-builder's single-file `portable` target. That target unpacks the whole app into `%TEMP%` on every launch and deletes it when the app exits, so a "Start with Windows" entry pointed at a path that no longer existed after exit, and there was no folder to delete.

- `npm run dist:zip` adds `tools/portable/portable.txt` next to `CS2Clean.exe` (`-c.win.extraFiles…` on the command line). It is a separate build from `npm run dist`, so the installer never contains the marker. electron-builder puts no top-level folder in a Windows zip, so the README tells people to extract it into a folder of its own.
- `main/portable.ts`: when the marker is beside the exe, `main.ts` creates `data` there and points both `userData` and `sessionData` at it, before the single-instance lock. That covers `settings.json`, `player-cache.json`, `gsi.json`, recordings and Chromium's own storage. If the folder can't be created (a read-only place), the app falls back to `%APPDATA%\CS2Clean`.
- The exe's path is stable, so "Start with Windows" works. Windows matches the entry by path, so a moved folder needs it switched off and on again.
- The one file outside the folder is `gamestate_integration_cs2clean.cfg` in CS2's `cfg` folder.
- Dropping a `portable.txt` next to the exe of an installed app does the same for that copy.

### Release Tags

Push a tag to trigger the GitHub Actions workflow:
```bash
git tag cs2clean-v0.2.0
git push origin cs2clean-v0.2.0
```

The workflow can also be started by hand (Actions > cs2clean-release > Run workflow) with a version number. Untick **Create the GitHub release** for a build-only test run: it builds and uploads the installers as workflow artifacts, with no tag and no release. Never reuse the number of a published release with the box ticked: that release's files would be replaced.

The Windows and Linux jobs only build and upload their installers as workflow artifacts. A final `publish` job creates the GitHub release from them, and it runs only when both builds passed, so a release never lacks one platform. If a build fails, fix it and use **Re-run failed jobs**: the passing platform's artifacts are kept and `publish` runs once the failed job succeeds.

Artifacts:
- `CS2Clean-Setup-<version>.exe` — NSIS installer (Windows)
- `CS2Clean-<version>-portable.zip` — portable build (Windows): extract into a folder of its own, see "Portable build"
- `CS2Clean-<version>.AppImage` — AppImage (Linux)
- `cs2clean-<version>.tar.gz` — tarball (Linux; named after the package, so lowercase)

## Testing

```bash
npm test      # Run vitest tests
npm run typecheck  # TypeScript type checking
```

**Source tests**: `test/player-source.test.ts` covers the rules every site shares, `test/csst.test.ts` and `test/csrep.test.ts` the adapters with a fake `fetch`, and `test/lobby-lookup.test.ts` what a site's hiccup does to the players' answers.

**Replay fixture**: `fixtures/premier-mirage.jsonl` — hand-written test data for replay mode without CS2.

**Console fixture**: `fixtures/console-status.log` — a real `status` block as CS2 wrote it to `console.log` (names replaced), for the parser tests.

## Key Design Decisions

1. **No game injection**: In the game the player list is a page in Steam's own overlay browser. Nothing reads or modifies CS2's memory.

2. **Two scores, different questions**: Performance class measures how far above average a player performs (the card's Performance number puts the median player at 50); reputation score measures how implausible their stats look for their rank.

3. **Signal agreement**: One strong number alone never flags a player. The worst tiers require two active signal families.

4. **Friend finding from several imperfect sources**: The coplay list leaves out your friends, and nothing the Steam client gives a non-game process (server address, lobby, rich presence) says which match a friend is in. So the app combines what each setup allows, exact where it can be (`status` names), live where it can be (Steam's friends list over the debug port), and a marked guess otherwise (mini-profile). None needs injection: the app only reads a local port and a log file, and the only `steam://` address it ever asks the system to open is `steam://open/friends`. Each source fails closed, exact sources always win over guesses, and the window says what would help when no source can find a friend whose slot is empty. See "Finding friends in the match".

5. **In-process csst.at fallback**: When Leetify's API returns "not found", the app fetches profiles from csst.at directly in-process using Electron's `net.fetch` (see "csst.at fallback"). When it can't, the window says so and why.

6. **GSI config auto-write**: The app writes `gamestate_integration_cs2clean.cfg` into CS2's `cfg` folder at every start, when the file is missing or its content has changed (CS2 reads it only when it starts, so a CS2 that is already running needs one restart).

7. **Process isolation**: Steam coplay reading runs in a persistent separate utility process to prevent Steam client quirks from crashing the app without reloading native `koffi` bindings on every scan.

8. **Encrypted API keys**: The Leetify and Steam Web API keys are encrypted with the OS keychain (Windows DPAPI, Linux desktop keyring), and stored as plain text (with `0600` permissions) only when none is available.

## Прошлые матчи (1.1.9)

- `src/main/history.ts` хранит 20 последних матчей Премьер и Соревновательного в `history.json`: строки игроков, какими они были в матче, и новые ответы сайтов. Матч после перезапуска узнаётся по карте, времени и половине игроков.
- `src/main/scoreboard.ts` ищет матч на Leetify (`/v3/profile/matches`, `/v2/matches/{id}`) по карте, времени и составу: сначала у нас, потом у трёх игроков, которых Leetify знает. Через 3 минуты после матча, дальше всё реже, сутки; потом только когда матч открыт.
- Игроки проверяются заново, только пока матч открыт на странице, не чаще раза в 6 часов и никогда во время игры: текущее лобби первое.
- `src/renderer/board/past-model.ts` считает оба балла по нынешнему правилу, поэтому «было» и «стало» сравнимы.
