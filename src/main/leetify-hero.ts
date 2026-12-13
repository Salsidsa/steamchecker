// csst.at: one request per player for their profile page (https://csst.at/profile/<steamId>), read twice: the Leetify
// numbers csst.at mirrors (the fallback for players Leetify's API has no profile for) and the summary the overlay shows
// (Premier, FACEIT, the Steam account). In the app the fetch is browser-fetch.ts's, which carries Chromium's network
// stack and passes Cloudflare's challenge when there is one.

import type { CsstSummary } from "../shared/types";
import type { LeetifyProfile } from "./leetify";
import { isChallengeResponse } from "./cloudflare";
import { parseCsstAtHtml } from "./csst-parse";
import { parseCsstProfile } from "./csst-profile-parse";
import { debug, warn } from "./logger";

export { parseCsstAtHtml } from "./csst-parse";

export type HeroProblem =
  | "site-unreachable"
  | "timeout"
  | "crashed";

export interface HeroStatus {
  state: "ready" | "unavailable";
  problem: HeroProblem | null;
  /** What happened, in plain words, for the window. Null when ready. */
  reason: string | null;
  /** The raw error text behind it, for the log. */
  detail: string | null;
}

export const HERO_READY: HeroStatus = { state: "ready", problem: null, reason: null, detail: null };

export interface HeroScrape {
  profiles: Map<string, LeetifyProfile>;
  /** What the overlay shows from each player's csst.at page; absent from stand-ins that don't read it. */
  summaries?: Map<string, CsstSummary>;
  status: HeroStatus;
  /**
   * Players csst.at failed to answer for (a request that threw, or an HTTP error other than "not found") while it did
   * answer for others, with what went wrong. Not the same as having no data on them: they are worth asking again.
   */
  failed?: ReadonlyMap<string, string>;
}

export type FetchImpl = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

const DEFAULT_ORIGIN = "https://csst.at";
/**
 * When a csst.at page, opened in a window, is complete enough to read: its cstracker block (Premier) has stopped
 * loading, or the page has had 8 seconds. A JavaScript expression run in the page (browser-fetch.ts renderPage).
 */
export const CSST_READY = `(() => {
  const loading = document.querySelector('[data-slot="cstracker"] .provider-loader, [data-slot="leetify"] .provider-loader');
  return !loading || performance.now() > 12000;
})()`;
const REQUEST_TIMEOUT_MS = 20_000;
/** The pause between one player's request to csst.at and the next, in ms. csst.at is a website, not an API: go easy on it. */
export const SCRAPE_DELAY_MS = 1200;
const SCRAPE_CONCURRENCY = 2;

let fetchOverride: FetchImpl | null = null;
let originOverride: string | null = null;
/** Opens a page in a window and gives back its HTML once loaded (browser-fetch.ts renderPage); null: no windows (tests). */
let renderOverride: ((url: string) => Promise<string | null>) | null = null;
/** Players whose page, opened in a window, had no Premier or Leetify numbers either, and until when that is the answer. */
const nothingMoreUntil = new Map<string, number>();
const NOTHING_MORE_TTL_MS = 6 * 60 * 60 * 1000;
const statusListeners = new Set<(s: HeroStatus) => void>();

/**
 * Configures the csst.at scraper: main.ts passes browser-fetch.ts's fetch, and its renderPage for the parts csst.at's
 * page only loads in a browser (Premier, from its cstracker block).
 */
export function configureHero(o: {
  fetchImpl?: FetchImpl;
  origin?: string;
  dataDir?: string;
  renderImpl?: ((url: string) => Promise<string | null>) | null;
}): void {
  if (o.fetchImpl !== undefined) fetchOverride = o.fetchImpl;
  if (o.origin !== undefined) originOverride = o.origin;
  if (o.renderImpl !== undefined) renderOverride = o.renderImpl;
}

/** Subscribes to fallback status updates; returns an unsubscribe function. */
export function onHeroStatus(fn: (s: HeroStatus) => void): () => void {
  statusListeners.add(fn);
  return () => statusListeners.delete(fn);
}

function unavailable(problem: HeroProblem, reason: string, detail: string | null = null): HeroStatus {
  return { state: "unavailable", problem, reason, detail };
}

function firstLine(text: string): string {
  return text.split(/\r?\n/, 1)[0]?.trim() || text;
}

function reported(s: HeroStatus): HeroStatus {
  if (s.state === "unavailable") warn("hero", `${s.problem}:`, s.reason, s.detail ?? "");
  for (const fn of statusListeners) fn(s);
  return s;
}

/** The fallback failed in a way nobody planned for (a bug here). Still a status, never an exception. */
export function unexpectedHeroFailure(e: unknown): HeroStatus {
  const text = e instanceof Error ? (e.stack ?? e.message) : String(e);
  return reported(unavailable("crashed", `The csst.at fallback hit an unexpected error: ${firstLine(text)}`, text));
}

/** Reports readiness immediately: no external browser or native sidecar is required. */
export async function checkHeroRuntime(): Promise<HeroStatus> {
  return reported(HERO_READY);
}

function csstOrigin(): string {
  return (originOverride ?? process.env.CS2CLEAN_CSST_ORIGIN ?? DEFAULT_ORIGIN).replace(/\/+$/, "");
}


/** The first read's values, and the later one's only where the first had none. */
function fillGaps(first: CsstSummary, later: CsstSummary): CsstSummary {
  const known = Object.fromEntries(Object.entries(first).filter(([, v]) => v !== null && v !== undefined)) as Partial<CsstSummary>;
  return { ...later, ...known };
}

/**
 * Fetches csst.at for the given players, pausing `delayMs` between two players. Always resolves: `profiles` holds the
 * players it found, `status` says whether the fallback itself worked, and when it didn't, why.
 */
export async function scrapeCsstAtProfiles(steamIds: string[], delayMs = SCRAPE_DELAY_MS): Promise<HeroScrape> {
  const profiles = new Map<string, LeetifyProfile>();
  const summaries = new Map<string, CsstSummary>();
  if (steamIds.length === 0) return { profiles, summaries, status: HERO_READY };

  const fetchImpl = fetchOverride ?? globalThis.fetch;
  const origin = csstOrigin();
  const errors = new Map<string, string>();

  try {
    let next = 0;
    let cloudflareBlocked = false;

    /**
     * Reads a page. `fillGaps`: the page as a browser window showed it, which only fills in what the fetched page
     * lacked (Premier): its stats carry extra numbers the browser adds (the comparison with pros), so what the fetched
     * page said is never replaced.
     */
    const readPage = (sid: string, html: string, o: { fillGaps?: boolean } = {}) => {
      const profile = parseCsstAtHtml(html, sid);
      const summary = parseCsstProfile(html, sid);
      debug("hero", sid, "→ parsed:", profile ? "leetify" : "-", summary ? "summary" : "-");
      if (profile && !(o.fillGaps && profiles.has(sid))) profiles.set(sid, profile);
      const before = summaries.get(sid);
      if (summary) summaries.set(sid, o.fillGaps && before ? fillGaps(before, summary) : summary);
    };

    const worker = async () => {
      while (next < steamIds.length && !cloudflareBlocked) {
        const i = next++;
        const sid = steamIds[i];
        try {
          debug("hero", "Fetching", sid);
          const res = await fetchImpl(`${origin}/profile/${sid}`, {
            headers: { Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" },
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
          });
          debug("hero", sid, "→ status", res.status);
          const body = res.status === 200 || res.status === 403 || res.status === 503 ? await res.text().catch(() => "") : "";
          const cf = isChallengeResponse(res.status, res.headers.get("cf-mitigated"), body);
          if (res.status === 200 && !cf) {
            readPage(sid, body);
            // Premier and, for a player csst.at hasn't shown lately, the Leetify numbers come from blocks the page loads
            // in the browser: open the page in a window for them, unless that was done lately and showed nothing more
            // (an unranked player without a Leetify profile).
            const lacking = (sm: CsstSummary | undefined) => !!sm && (sm.premier === null || sm.aim === null);
            if (renderOverride && lacking(summaries.get(sid)) && (nothingMoreUntil.get(sid) ?? 0) < Date.now()) {
              const rendered = await renderOverride(`${origin}/profile/${sid}`).catch(() => null);
              if (rendered) readPage(sid, rendered, { fillGaps: true });
              if (rendered && lacking(summaries.get(sid))) nothingMoreUntil.set(sid, Date.now() + NOTHING_MORE_TTL_MS);
            }
          }
          else if (res.status !== 404) {
            errors.set(sid, cf ? `Cloudflare challenge (HTTP ${res.status})` : `HTTP ${res.status}`);
            if (cf) cloudflareBlocked = true;
          }
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          debug("hero", sid, "→ fetch error:", msg);
          errors.set(sid, msg);
        }

        if (next < steamIds.length && !cloudflareBlocked && delayMs > 0) {
          const jitter = Math.floor(Math.random() * 400);
          await new Promise((r) => setTimeout(r, delayMs + jitter));
        }
      }
    };

    const workers = Math.max(1, Math.min(SCRAPE_CONCURRENCY, steamIds.length));
    await Promise.all(Array.from({ length: workers }, worker));

    if (errors.size > 0 && (errors.size === steamIds.length || cloudflareBlocked)) {
      const firstErr = errors.values().next().value ?? "Unknown error";
      const problem: HeroProblem = firstErr.toLowerCase().includes("timeout") || firstErr.toLowerCase().includes("aborted")
        ? "timeout"
        : "site-unreachable";
      const detail = Array.from(errors.entries()).map(([id, m]) => `${id}: ${m}`).join("\n");
      return { profiles, summaries, status: reported(unavailable(problem, `csst.at didn't answer: ${firstLine(firstErr)}`, detail)) };
    }

    return {
      profiles,
      summaries,
      status: reported(HERO_READY),
      failed: errors.size > 0 ? errors : undefined,
    };
  } catch (e) {
    return { profiles, summaries, status: unexpectedHeroFailure(e) };
  }
}
