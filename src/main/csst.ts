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
 * When a csst.at page, opened in a window, is complete enough to read: its cstracker block (Premier) has stopped
 * loading, or the page has had 12 seconds. A JavaScript expression run in the page (browser-fetch.ts renderPage).
 */
export const CSST_READY = `(() => {
  const loading = document.querySelector('[data-slot="cstracker"] .provider-loader, [data-slot="leetify"] .provider-loader');
  return !loading || performance.now() > 12000;
})()`;

const PAGE_TIMEOUT_MS = 20_000;
/** The pause between one player's request and the next (ms). csst.at is a website, not an API: go easy on it. */
const DELAY_MS = 1200;
const CONCURRENCY = 2;
/** A player whose page showed nothing more in a window isn't opened in one again for this long (ms). */
const NOTHING_MORE_MS = 6 * 60 * 60 * 1000;

export interface CsstOptions {
  /** The Cloudflare-aware fetch. */
  fetchImpl: FetchImpl;
  /**
   * Opens a page in a hidden window and gives back its HTML once loaded, or null: csst.at loads Premier, and sometimes
   * the Leetify numbers, only in a browser. Without it the fetched page has to do.
   */
  render?: (url: string) => Promise<string | null>;
  origin?: string;
  delayMs?: number;
}

/** Premier or the Leetify numbers are missing: blocks the page loads in the browser. */
function lacking(summary: CsstSummary | null): boolean {
  return !!summary && (summary.premier === null || summary.aim === null);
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
function fillGaps(fetched: CsstPage, shown: CsstPage): CsstPage {
  const known = Object.fromEntries(Object.entries(fetched.summary ?? {}).filter(([, v]) => v !== null && v !== undefined));
  return {
    summary: shown.summary ? { ...shown.summary, ...known } : fetched.summary,
    leetify: fetched.leetify ?? shown.leetify,
  };
}

export class CsstSite implements PlayerSource<CsstPage> {
  readonly enabled = true;
  private readonly origin: string;
  /** Players whose page had no Premier or Leetify numbers in a window either (unranked, say), and until when that holds. */
  private readonly nothingMoreUntil = new Map<string, number>();

  constructor(private readonly o: CsstOptions) {
    this.origin = (o.origin ?? process.env.CS2CLEAN_CSST_ORIGIN ?? "https://csst.at").replace(/\/+$/, "");
  }

  async lookup(steamIds: string[]): Promise<PlayerAnswers<CsstPage>> {
    return askEach(steamIds, (id) => this.ask(id), { concurrency: CONCURRENCY, delayMs: this.o.delayMs ?? DELAY_MS });
  }

  private async ask(steamId: string): Promise<PlayerAnswer<CsstPage>> {
    const url = `${this.origin}/profile/${steamId}`;
    const html = await readSitePage(this.o.fetchImpl, url, PAGE_TIMEOUT_MS);
    if (html.kind !== "data") return html;
    let page = read(steamId, html.data);
    if (this.o.render && lacking(page.summary) && (this.nothingMoreUntil.get(steamId) ?? 0) < Date.now()) {
      const shown = await this.o.render(url).catch(() => null);
      if (shown) {
        page = fillGaps(page, read(steamId, shown));
        if (lacking(page.summary)) this.nothingMoreUntil.set(steamId, Date.now() + NOTHING_MORE_MS);
      }
    }
    return page.summary || page.leetify ? { kind: "data", data: page } : NOTHING;
  }
}
