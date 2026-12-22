// csst.at: one request per player for their profile page (https://csst.at/profile/<steamId>), read twice: the Leetify
// numbers csst.at mirrors (the fallback for players Leetify's API has no profile for) and the summary the player list
// shows (Premier, FACEIT, the Steam account). In the app the fetch is browser-fetch.ts's, which carries Chromium's network
// stack and passes Cloudflare's challenge when there is one.

import type { CsstSummary } from "../shared/types";
import type { FetchImpl } from "./cloudflare";
import { parseCsstAtHtml } from "./csst-parse";
import { parseCsstProfile } from "./csst-profile-parse";
import type { LeetifyProfile } from "./leetify";
import { debug } from "./logger";
import { askEach, NOTHING, type PlayerAnswer, type PlayerAnswers, type PlayerSource } from "./player-source";
import { readSitePage } from "./site-page";

/** What a player's csst.at page says; at least one of the two is there. */
export interface CsstPage {
  summary: CsstSummary | null;
  /** The Leetify numbers csst.at mirrors, in the shape of Leetify's own answer. */
  leetify: LeetifyProfile | null;
}

/**
 * What a block of the page holds while it is loading: a spinner, or, in the Leetify block, the request its numbers come
 * in (the block itself arrives first, with empty places for them).
 */
const LOADING = /provider-loader|id="leetify-extra-meta-[^>]*\shx-get=/;
/** The page's blocks (data-slot) the app reads numbers from. Others, like the match history, keep a spinner until clicked. */
const SLOTS = ["leetify", "faceit", "cstracker"];

/** One of those blocks is still loading on this page. */
function stillLoading(html: string): boolean {
  return SLOTS.some((slot) => {
    const from = html.indexOf(`data-slot="${slot}"`);
    if (from === -1) return false;
    const to = html.indexOf('data-slot="', from + 1);
    return LOADING.test(html.slice(from, to === -1 ? undefined : to));
  });
}

/** How long the window may take to show a player's page (ms). */
export const CSST_RENDER_MS = 20_000;
/** After this long in the window the page is read as it is (ms): what did load is worth more than nothing. */
const READ_ANYWAY_MS = 14_000;

/**
 * When a csst.at page, opened in a window, is complete enough to read: Leetify's, FACEIT's and cstracker's (Premier)
 * blocks have loaded, or it has had its time. A JavaScript expression run in the page (browser-fetch.ts renderPage).
 */
export const CSST_READY = `(${JSON.stringify(SLOTS)}.every((slot) => {
  const block = document.querySelector('[data-slot="' + slot + '"]');
  return !block || !${LOADING}.test(block.innerHTML);
}) || performance.now() > ${READ_ANYWAY_MS})`;

const PAGE_TIMEOUT_MS = 20_000;
/** The pause between one player's request and the next (ms). csst.at is a website, not an API: go easy on it. */
const DELAY_MS = 1200;
const CONCURRENCY = 2;
/** A player whose page showed nothing more in a window isn't opened in one again for this long (ms). */
const NOTHING_MORE_MS = 6 * 60 * 60 * 1000;
/** A page that never finishes loading in a window is taken for what it is after this many windows. */
const MAX_UNFINISHED = 3;
/**
 * Those windows count at most once in this long (ms): they are meant for a page that takes minutes, and a lobby that asks
 * every 15 seconds (Leetify down) must not use them up in half a minute.
 */
const COUNT_EVERY_MS = 2 * 60_000;
/** Players whose page as a window showed it is remembered, at most (see shownBefore). */
const MAX_SHOWN = 300;

export interface CsstOptions {
  /** The Cloudflare-aware fetch. */
  fetchImpl: FetchImpl;
  /**
   * Opens a page in a hidden window and gives back its HTML once loaded, or null: csst.at loads the Leetify, FACEIT and
   * Premier numbers only in a browser (the fetched page has the Steam account). Without it the fetched page has to do.
   */
  render?: (url: string) => Promise<string | null>;
  origin?: string;
  delayMs?: number;
  now?: () => number;
}

/** Premier, FACEIT or the Leetify numbers are missing: blocks the page loads in the browser. All of them, for a player new to the site. */
function lacking(summary: CsstSummary | null): boolean {
  return !summary || (summary.premier === null || summary.aim === null || summary.faceitPending === true);
}

function read(steamId: string, html: string): CsstPage {
  const page = { summary: parseCsstProfile(html, steamId), leetify: parseCsstAtHtml(html, steamId) };
  debug("csst", steamId, "→ parsed:", page.leetify ? "leetify" : "-", page.summary ? "summary" : "-");
  return page;
}

/**
 * The page as fetched, with its gaps filled from the same page as a browser window showed it. Never the other way round:
 * the window's stats carry extra numbers the browser adds (the comparison with pros).
 */
export function fillGaps(fetched: CsstPage, shown: CsstPage): CsstPage {
  const { faceitPending, tones, ...numbers } = fetched.summary ?? {};
  const known = Object.fromEntries(Object.entries(numbers).filter(([, v]) => v !== null && v !== undefined));
  return {
    summary: shown.summary ? {
      ...shown.summary, ...known, faceitPending: faceitPending === false ? false : shown.summary.faceitPending,
      // A number goes with the colour, or the lack of one, of its own page.
      tones: {
        aim: known.aim === undefined ? shown.summary.tones?.aim : tones?.aim,
        preaim: known.preaim === undefined ? shown.summary.tones?.preaim : tones?.preaim,
        reaction: known.reactionMs === undefined ? shown.summary.tones?.reaction : tones?.reaction,
      },
    } : fetched.summary,
    leetify: fetched.leetify ?? shown.leetify,
  };
}

export class CsstSite implements PlayerSource<CsstPage> {
  readonly enabled = true;
  private readonly origin: string;
  /** Players whose page had no Premier or Leetify numbers in a window either (unranked, say), and until when that holds. */
  private readonly nothingMoreUntil = new Map<string, number>();
  /** How many times in a row a player's page wasn't there yet, or a window didn't finish showing it, and when it last counted. */
  private readonly unfinished = new Map<string, { times: number; at: number }>();
  /**
   * The page as a window last showed it, by player. While no window is opened for them (nothingMoreUntil) the fetched page
   * alone has no Leetify or FACEIT numbers, and must not replace the ones they were seen with.
   */
  private readonly shownBefore = new Map<string, CsstPage>();

  constructor(private readonly o: CsstOptions) {
    this.origin = (o.origin ?? process.env.CS2CLEAN_CSST_ORIGIN ?? "https://csst.at").replace(/\/+$/, "");
  }

  async lookup(steamIds: string[]): Promise<PlayerAnswers<CsstPage>> {
    return askEach(steamIds, (id) => this.ask(id), { concurrency: CONCURRENCY, delayMs: this.o.delayMs ?? DELAY_MS });
  }

  private async ask(steamId: string): Promise<PlayerAnswer<CsstPage>> {
    const url = `${this.origin}/profile/${steamId}`;
    const html = await readSitePage(this.o.fetchImpl, url, PAGE_TIMEOUT_MS);
    // 404 is also what the site says of a player it is only starting to load ("Loading profile…", seen 2026-12-21).
    if (html.kind === "nothing" && this.mayLookAgain(`${steamId} 404`)) return { kind: "data", data: { summary: null, leetify: null }, unfinished: true };
    if (html.kind !== "data") return html;
    this.unfinished.delete(`${steamId} 404`); // counted apart from the windows below: those are only starting
    let page = read(steamId, html.data);
    let unfinished = false;
    const before = this.shownBefore.get(steamId);
    // Nothing to read and nothing on its way: not a player's page, and a window would show no more.
    const hopeful = page.summary !== null || stillLoading(html.data);
    if (this.o.render && hopeful && lacking(page.summary) && (this.nothingMoreUntil.get(steamId) ?? 0) < this.now()) {
      const shown = await this.o.render(url).catch(() => null);
      // A window that failed or showed less than the one before doesn't take the numbers away.
      const seen = shown ? read(steamId, shown) : null, kept = seen && before ? fillGaps(seen, before) : seen ?? before;
      if (seen && kept) this.remember(steamId, kept);
      if (kept) page = fillGaps(page, kept);
      unfinished = lacking(page.summary) && (!shown || stillLoading(shown)) && this.mayLookAgain(steamId);
      if (!unfinished) {
        this.unfinished.delete(steamId);
        if (lacking(page.summary)) this.nothingMoreUntil.set(steamId, this.now() + NOTHING_MORE_MS);
      }
    } else if (before && lacking(page.summary)) page = fillGaps(page, before);
    if (!page.summary && !page.leetify && !unfinished) return NOTHING;
    return unfinished ? { kind: "data", data: page, unfinished } : { kind: "data", data: page };
  }

  /** Counts a page that wasn't there yet or didn't finish; false once there have been enough of them. */
  private mayLookAgain(steamId: string): boolean {
    const now = this.now(), last = this.unfinished.get(steamId);
    const next = !last ? { times: 1, at: now } : now - last.at >= COUNT_EVERY_MS ? { times: last.times + 1, at: now } : last;
    this.unfinished.set(steamId, next);
    return next.times < MAX_UNFINISHED;
  }

  private remember(steamId: string, shown: CsstPage): void {
    this.shownBefore.delete(steamId); // to the end: the oldest go first
    this.shownBefore.set(steamId, shown);
    if (this.shownBefore.size > MAX_SHOWN) this.shownBefore.delete(this.shownBefore.keys().next().value!);
  }

  private now(): number {
    return (this.o.now ?? Date.now)();
  }
}
