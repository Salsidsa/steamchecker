# SteamChecker

See who you are playing with in CS2. SteamChecker finds the players of your match by itself, looks each one up on [csrep.gg](https://csrep.gg) and [csst.at](https://csst.at), and lists them inside the game through the Steam overlay (Shift+Tab), the most suspicious first.

**[Download for Windows](https://github.com/Salsidsa/steamchecker/releases/latest)**

![The players of the match, the most suspicious on top, with one player's details below](docs/screenshots/lobby.png)

*The app's interface is in Russian. The player names in the screenshots are made up.*

## Features

- **The whole lobby at a glance.** CSRep trust, aim, preaim, time to damage, K/D and the last FACEIT match of every player, with a suspicion score from 0 to 100.
- **A reason for every score.** Click a player to see what the points are for, how their numbers compare with the pros, and links to their profiles.
- **Parties.** Players who are friends on Steam get a tag; click it to see who plays together.
- **People you have met.** Steam friends are marked, and so is anyone you have already played with, with how many times and when.
- **Past matches.** Your last 20 Premier and Competitive matches, with scoreboards and what has changed about the players since.
- **Siren.** An optional sound when a very suspicious player is in your match. It never goes off for you.
- **Updates itself**, and only while CS2 is closed.

## Screenshots

| A past match | The list of past matches |
|---|---|
| ![Two teams with the scoreboard and each player's usual numbers](docs/screenshots/match.png) | ![The latest matches with their scores and the number of suspicious players](docs/screenshots/past-matches.png) |

The app's window, with the overlay address, the siren and the sites:

![The app's window](docs/screenshots/window.png)

## Is it safe?

SteamChecker doesn't touch the CS2 process: it injects nothing and doesn't read the game's memory.

- **The players** come from the Steam client's "recent players" list, which CS2 itself fills in when a match loads.
- **The state of the match** comes from Game State Integration, Valve's official interface. The app adds one small file, `gamestate_integration_steamchecker.cfg`, to the game's `cfg` folder.
- **The list in the game** is an ordinary web page opened in Steam's own overlay browser. Its address works only on your PC, and the page can only read the app's data.

Your match history stays on your PC.

## Installation

1. Download `SteamChecker-Setup-<version>.exe` from [Releases](https://github.com/Salsidsa/steamchecker/releases) and install it. The last page of the installer can turn on starting with Windows.
2. Start the app, then **restart CS2 once** so that it picks up the Game State Integration file.
3. In the app's window, press **Копировать** (Copy) to copy the overlay address.
4. In the game, press Shift+Tab, open Steam's web browser, paste the address and open it. It works in every display mode, stretched fullscreen included.

The app lives in the tray: click its icon to open the window; closing the window sends it back there.

If csrep.gg or csst.at asks to confirm that you are human, the app shows a button for it. You tick the box yourself, preferably before a match. The app never does it for you.

csrep.gg answers for a few players at a time: the first five usually take 15–20 seconds, the rest a couple of minutes.

## Where the data comes from

| Source | What is used |
|---|---|
| **csrep.gg** | Trust score, bans, flags, hours in CS2, inventory, K/D, ADR, HLTV rating |
| **csst.at** | Premier rating (now and peak), FACEIT (Elo, level, matches, win rate, K/D, HS%, ADR), Steam account age, aim, preaim, time to damage |
| **Leetify** (optional) | Match history, ratings and the scoreboards of past matches. Needs a free API key |

Answers are kept for 6 hours, and the sites are asked with pauses between requests.

## How players are rated

Only csst.at and CSRep count towards the score. Steam bans don't change it, but they are shown in the player's details. The more unusual a number is, the more points it gives:

| Sign | Points |
|---|---|
| Aim | from 86; 93 gives 20, 100 gives 30 |
| Time to damage | under 490 ms; 447 ms gives 25, 365 ms gives 50, 300 ms gives 60 |
| Preaim | under 7.5°; 6.5° gives 20, 5° gives 35, 3° gives 45 |
| Convicted of cheating by CSRep's Overwatch, for a match of the last 2 months | 70 |
| The same, for an older match or one whose date is unknown | 45 |
| CSRep statistical trust of 85 or lower, with a number CSRep shows in orange or red | 45 to 65 |
| CSRep statistical trust below 80, with nothing highlighted | 25 to 40 |
| FACEIT ban for cheating | 45 |
| FACEIT ban for something else, such as smurfing | 10 |
| CSRep trust below 80 for no known reason | 45 to 65 |

Of the CSRep signs, only the heaviest counts.

- **FACEIT.** A match in the last 4 months cancels the points for strong numbers: the player's level explains them. Numbers that would make a player High are the exception: they are cancelled only by a match in the last 2 weeks, and an older one leaves the player at Elevated with 20 points. While FACEIT activity is unknown, the numbers give 20 points at most.
- **FACEIT and convictions.** A FACEIT match in the last 2 weeks lowers a recent conviction from 70 points to 45. It doesn't change the other CSRep signs.
- **Few matches.** With fewer than 10 matches, the numbers give proportionally fewer points.
- **Red on csst.at.** One red number there makes a player at least High, unless there is a FACEIT match in the last 4 months.

| Level | In the app | Points |
|---|---|---|
| **Very high** | Очень высокий | 70 and up |
| **High** | Высокий | 45–69 |
| **Elevated** | Повышенный | 20–44 |
| **Normal** | Норма | under 20 |

The score is for comparing players with each other. It is not the probability of cheating, and a high one is a reason to look closer, not an accusation.

## API keys

Both keys are free and optional. Paste them into the sites panel of the app's window.

### Leetify API key

Adds match history and the scoreboards of past matches. Get one at [leetify.com/app/developer](https://leetify.com/app/developer).

### Steam Web API key

Shows who plays as a party. Get one at [steamcommunity.com/dev/apikey](https://steamcommunity.com/dev/apikey); `localhost` works as the domain name. Treat the key like a password. Parties are worked out from friends lists, so two players who both hide theirs won't be linked.

## If somebody is missing

Steam doesn't tell the app about your friends or about players who are invisible. They appear as `UNKNOWN` rows at the bottom of the list. Open such a player's profile in the Steam overlay, for example from the scoreboard, and they take their place in the list. This works in Premier, Competitive and Wingman.

You can also add `-condebug` to CS2's launch options and run `status` in the console: the app will use its output to find your friends in the match.

## Building from source

Needs Node.js 22.12 or newer.

```bash
npm install
npm start
```

If the Electron binary wasn't downloaded during the installation, run `node node_modules/electron/install.js`.

- `npm test` runs the tests, `npm run typecheck` checks the types.
- `npm run dev:ui` opens the interface in a normal browser with simulated data.
- `npm run dist` builds the installer.

## License

[GNU AGPL v3.0](LICENSE). SteamChecker is a modified version of [CS2Clean](https://github.com/papelblume/cs2clean) (by way of [enzomtpYT/cs2clean](https://github.com/enzomtpYT/cs2clean)), itself based on [cheatscanner.eu](https://github.com/EspectroDK/cheatscanner.eu)'s companion app. Modified since December 12, 2026; the commit history has every change.

Player data: [csrep.gg](https://csrep.gg), [csst.at](https://csst.at) and [Leetify](https://leetify.com). SteamChecker is not affiliated with them or with Valve.
