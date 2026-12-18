// Fetching csrep.gg and csst.at through Electron's own Chromium, so Cloudflare's check can be passed.
//
// One persistent session ("persist:cf") keeps the cf_clearance cookies across restarts. Requests go out with
// session.fetch: Chromium's network stack, the session's cookies, and the same User-Agent as its windows.
//
// That User-Agent is Electron's own, app name included. Don't replace it: session.setUserAgent doesn't reach a page's
// workers, so Cloudflare's check sees two names in one visit and rejects everybody, the person's own click included
// (csrep.gg, up to 1.0.6). Going by its real name, the app is let in, mostly without a click.
//
// When an answer is Cloudflare's challenge, a *hidden* window opens the page and lets Chromium pass it. Some sites (from
// some networks) want a click on "Verify you are human": a hidden window can't do that, and the app never clicks it for
// the person. The site is then reported through `onStatus` ("needs-check"), left alone for a while (SiteCheckGate), and
// the person passes the check in a visible window when they choose (verify(), from a button in the app's window). No
// window ever pops up over the game by itself. The rules (what a challenge is, asking once more) are in cloudflare.ts.
//
// Every window stays on the site it was opened for, at most two are open at once, and none outlives its task.
// Hard rule, as everywhere in the app: this only talks to the two websites. It never touches CS2.

import { BrowserWindow, session as electronSession, type Session } from "electron";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  isChallengeDocument,
  isChallengeResponse,
  SiteCheckGate,
  Slots,
  withChallengeSolver,
  WindowBudget,
  withPageFallback,
  type FetchImpl,
  type WindowLimit,
} from "./cloudflare";
import { debug, logLine, warn } from "./logger";

export const CF_PARTITION = "persist:cf";
/** How long a hidden window may take to pass a challenge on its own; still the challenge after that means a click. */
const HIDDEN_TIMEOUT_MS = 20_000;
/** How long the person has to pass the check in the visible window. */
const VISIBLE_TIMEOUT_MS = Number(process.env.CF_INTERACTIVE_TIMEOUT_MS) || 180_000;
/** After a site wanted a click, hidden tries wait this long (unless the person passes the check first). */
const HIDDEN_RETRY_MS = 10 * 60_000;
/** HTTP "Too Many Requests". */
const TOO_MANY = 429;
/** Windows open at once, all tasks together (each is a whole Chromium page). */
const MAX_WINDOWS = 2;
const POLL_MS = 400;
/** The most of a page's HTML read back from a window. */
const MAX_HTML_CHARS = 2_000_000;
/** A page a window has just loaded is reused for this long instead of opening it again (ms). */
const RECENT_PAGE_MS = 30_000;

export type SiteStatus = "ok" | "needs-check";

export interface BrowserFetcherEvents {
  /** A site started wanting the person to pass its check ("needs-check"), or let us through again ("ok"). */
  onStatus?: (host: string, status: SiteStatus) => void;
  /** Per site, when a page of it is complete enough to read: a JavaScript expression run in the page. Default: once loaded. */
  ready?: Record<string, string>;
  /** Per site, how many of its pages may be opened in hidden windows in how long. Default: no limit. */
  limits?: Record<string, WindowLimit>;
}

/** What renderPage read from the window: the document's HTML once the page (not the challenge) has loaded. */
export interface RenderedPage {
  /** The HTTP status the page came with. */
  status: number;
  url: string;
  title: string;
  html: string;
}

type OpenOutcome =
  | { kind: "ok"; page: RenderedPage }
  | { kind: "needs-click" }
  | { kind: "timeout" }
  | { kind: "closed" };

/** What the page says about itself on each poll: small, so polling doesn't haul the whole document across. */
interface PageState {
  url: string;
  title: string;
  challenged: boolean;
  ready: boolean;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

/** The page is on the site it was opened for (or a subdomain of it). */
function onSite(url: string, host: string): boolean {
  if (!/^https?:/.test(url)) return false;
  const h = hostOf(url);
  return h === host || h.endsWith(`.${host}`);
}

function urlOf(input: string | URL | Request): string {
  if (typeof input === "string") return input;
  return input instanceof URL ? input.href : input.url;
}

function withHeader(headers: RequestInit["headers"], name: string, value: string): Headers {
  const h = new Headers(headers);
  if (!h.has(name)) h.set(name, value);
  return h;
}

/** The page's state, worked out inside it: Cloudflare's challenge leaves `_cf_chl_opt` and its form behind. */
function stateScript(readyScript: string): string {
  return `(() => {
    const title = document.title || "";
    const challenged = typeof window._cf_chl_opt !== "undefined"
      || !!document.querySelector("#challenge-form, #cf-challenge-running")
      || /^(just a moment|один момент|attention required|please wait)/i.test(title.trim());
    let ready = false;
    try { ready = !!(${readyScript}); } catch (e) { ready = false; }
    return { url: location.href, title, challenged, ready };
  })()`;
}

/**
 * The page's HTML without what nobody reads here: scripts, styles, and the cookie consent dialog, which lists a thousand
 * advertisers in 4.7 MB of markup and stood before everything else on csrep.gg (seen 2026-12-18).
 */
const HTML_SCRIPT = `(() => {
  const copy = document.documentElement ? document.documentElement.cloneNode(true) : null;
  if (copy) for (const el of copy.querySelectorAll('script, style, noscript, [id^="CybotCookiebot"]')) el.remove();
  const html = copy ? copy.outerHTML : "";
  return html.length > ${MAX_HTML_CHARS} ? html.slice(0, ${MAX_HTML_CHARS}) : html;
})()`;

export class BrowserFetcher {
  readonly session: Session;
  readonly userAgent: string;
  /** A fetch that passes Cloudflare's challenge in a hidden window when it can (see cloudflare.ts withChallengeSolver). */
  readonly fetch: FetchImpl;
  private readonly gate = new SiteCheckGate(HIDDEN_RETRY_MS);
  private readonly windows = new Slots(MAX_WINDOWS);
  private readonly budget: WindowBudget;
  private readonly sessionFetch: FetchImpl;
  /** The visible check per site, so a second press of the button doesn't open another window. */
  private readonly checks = new Map<string, Promise<boolean>>();
  /** Pages windows have just loaded, by URL (a solved challenge's page, reused by the page fallback). */
  private readonly recentPages = new Map<string, { page: RenderedPage; at: number }>();

  constructor(private readonly events: BrowserFetcherEvents = {}, partition = CF_PARTITION) {
    this.budget = new WindowBudget(events.limits ?? {});
    this.session = electronSession.fromPartition(partition);
    this.userAgent = this.session.getUserAgent();
    // The pages need no camera, notifications or the like.
    this.session.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    this.sessionFetch = (input, init) =>
      this.session.fetch(urlOf(input), {
        ...init,
        credentials: "include",
        headers: withHeader(init?.headers, "User-Agent", this.userAgent),
      } as RequestInit);
    const solving = withChallengeSolver(this.sessionFetch, (pageUrl) => this.solveHidden(pageUrl), undefined, {
      onPassed: (url) => this.notePassed(hostOf(url)),
    });
    // Cloudflare may let a window with the person's cf_clearance through while still challenging plain requests:
    // a page request then takes its HTML from a window.
    this.fetch = withPageFallback(solving, async (url) => {
      const recent = this.recentPages.get(url);
      if (recent && Date.now() - recent.at < RECENT_PAGE_MS) return recent.page;
      return this.renderPage(url);
    });
  }

  /**
   * The person asked to pass a site's check: its page opens in a visible window. True once Cloudflare let them through,
   * which is confirmed by asking the site again outside the window; false when they closed it or ran out of time.
   */
  verify(pageUrl: string): Promise<boolean> {
    const host = hostOf(pageUrl);
    const running = this.checks.get(host);
    if (running) return running;
    const p = this.open(pageUrl, { visible: true, readyScript: "true", timeoutMs: VISIBLE_TIMEOUT_MS })
      .then(async (o) => {
        // The window reached the site itself; Cloudflare's cookie (or a plain request getting the page) confirms it.
        const passed = o.kind === "ok" && ((await this.hasClearance(pageUrl)) || (await this.answersWithPage(pageUrl)));
        logLine(`check ${host}: window ${o.kind}, ${passed ? "passed" : "not passed"}`);
        if (!passed) return false;
        this.notePassed(host);
        return true;
      })
      .catch((e: unknown) => {
        warn("cf", `Check of ${host} failed:`, e instanceof Error ? e.message : e);
        return false;
      })
      .finally(() => this.checks.delete(host));
    this.checks.set(host, p);
    return p;
  }

  /**
   * Opens a page in a hidden window of the session and gives back its HTML once Cloudflare's challenge is gone and
   * `readyScript` (a JavaScript expression run in the page) is true. Null when it didn't get there, or when the site is
   * known to want a click (it is left alone until the person passes its check). Status 429 without a window when the site
   * has had all the pages it puts up with for now.
   */
  async renderPage(pageUrl: string, readyScript = this.events.ready?.[hostOf(pageUrl)] ?? "true", timeoutMs = HIDDEN_TIMEOUT_MS): Promise<RenderedPage | null> {
    const host = hostOf(pageUrl);
    if (!this.gate.mayTryHidden(host)) return null;
    if (!this.budget.take(host)) return { status: TOO_MANY, url: pageUrl, title: "", html: "" };
    const o = await this.open(pageUrl, { visible: false, readyScript, timeoutMs });
    if (o.kind === "ok" && o.page.status === TOO_MANY) {
      logLine(`hidden window ${pageUrl}: too many requests`);
      this.budget.refused(host);
      return o.page;
    }
    if (o.kind === "needs-click") this.noteNeedsClick(host);
    if (o.kind !== "ok") {
      logLine(`hidden window ${pageUrl}: ${o.kind}`);
      return null;
    }
    this.recentPages.set(pageUrl, { page: o.page, at: Date.now() });
    for (const [url, p] of this.recentPages) if (Date.now() - p.at > RECENT_PAGE_MS) this.recentPages.delete(url);
    return o.page;
  }

  private async solveHidden(pageUrl: string): Promise<boolean> {
    return ((await this.renderPage(pageUrl))?.status ?? TOO_MANY) !== TOO_MANY;
  }

  /** Cloudflare's clearance cookie for the site is in the session. */
  private async hasClearance(pageUrl: string): Promise<boolean> {
    try {
      return (await this.session.cookies.get({ url: pageUrl, name: "cf_clearance" })).length > 0;
    } catch {
      return false;
    }
  }

  /** The site answers a plain request with its page (not the challenge, not an error page). */
  private async answersWithPage(pageUrl: string): Promise<boolean> {
    try {
      const res = await this.sessionFetch(pageUrl, { headers: { Accept: "text/html" } });
      const body = await res.text();
      return res.status < 400 && !isChallengeResponse(res.status, res.headers.get("cf-mitigated"), body);
    } catch {
      return false;
    }
  }

  private notePassed(host: string): void {
    if (this.gate.passed(host)) this.events.onStatus?.(host, "ok");
  }

  private noteNeedsClick(host: string): void {
    if (this.gate.needsClick(host)) this.events.onStatus?.(host, "needs-check");
  }

  private open(pageUrl: string, o: { visible: boolean; readyScript: string; timeoutMs: number }): Promise<OpenOutcome> {
    // The visible check doesn't queue behind hidden work: the person is waiting for it.
    return o.visible ? this.openWindow(pageUrl, o) : this.windows.run(() => this.openWindow(pageUrl, o));
  }

  private async openWindow(pageUrl: string, o: { visible: boolean; readyScript: string; timeoutMs: number }): Promise<OpenOutcome> {
    const host = hostOf(pageUrl);
    const win = new BrowserWindow({
      show: false,
      width: 520,
      height: 720,
      title: `Проверка Cloudflare — ${host}`,
      autoHideMenuBar: true,
      // Turnstile needs a page that paints and keeps its timers at full speed, even while the window is hidden.
      paintWhenInitiallyHidden: true,
      webPreferences: { session: this.session, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
    });
    const wc = win.webContents;
    wc.setWindowOpenHandler(() => ({ action: "deny" }));
    // The window stays on the site it was opened for: no link or redirect takes it (and the session's cookies) elsewhere.
    // Only the page itself is held to its site: Cloudflare's widget lives in a frame on challenges.cloudflare.com.
    const stayOnSite = (e: { preventDefault: () => void; isMainFrame?: boolean }, url: string) => {
      if (e.isMainFrame === false || onSite(url, host)) return;
      logLine(`blocked navigation of ${host} window to ${url.slice(0, 120)}`);
      e.preventDefault();
    };
    wc.on("will-navigate", stayOnSite);
    wc.on("will-redirect", stayOnSite);
    wc.setAudioMuted(true);
    let status = 200;
    wc.on("did-navigate", (_e, _url, code) => { if (code >= 200 && code <= 599) status = code; });
    if (o.visible) {
      win.center();
      win.show();
    }
    wc.loadURL(pageUrl).catch((e: unknown) => debug("cf", "loadURL", pageUrl, e instanceof Error ? e.message : e));
    const started = Date.now();
    try {
      for (;;) {
        if (win.isDestroyed()) return { kind: "closed" };
        const state = await this.pageState(win, host, o.readyScript);
        // "Too many requests" comes with a challenge of its own; passing that isn't what the site asks for.
        if (state && !o.visible && status === TOO_MANY) return { kind: "ok", page: { status, url: state.url, title: state.title, html: "" } };
        // An error page has nothing to wait for.
        if (state && !state.challenged && (state.ready || status >= 400)) {
          const html = await this.pageHtml(win);
          if (html === null) return { kind: "closed" };
          if (!isChallengeDocument(state.title, html)) {
            debug("cf", "page ready:", pageUrl, `${html.length} chars`, `${Date.now() - started} ms`);
            return { kind: "ok", page: { status, url: state.url, title: state.title, html } };
          }
        }
        const elapsed = Date.now() - started;
        if (elapsed > o.timeoutMs) {
          await this.screenshot(win, "timeout");
          // Still the challenge after all this time in a hidden window: it wants a click.
          if (!o.visible && state?.challenged) return { kind: "needs-click" };
          // The site itself, not all of it there yet: what did load is worth more than nothing.
          const html = state && !state.challenged ? await this.pageHtml(win) : null;
          if (state && html !== null) return { kind: "ok", page: { status, url: state.url, title: state.title, html } };
          warn("cf", `Gave up on ${pageUrl} after ${elapsed} ms`);
          return { kind: "timeout" };
        }
        await sleep(POLL_MS);
      }
    } catch (e) {
      // The person closed the window between two looks at it.
      if (win.isDestroyed()) return { kind: "closed" };
      throw e;
    } finally {
      if (!win.isDestroyed()) win.destroy();
    }
  }

  /** The page's state once it has loaded on its own site; null while it is loading, navigating or elsewhere. */
  private async pageState(win: BrowserWindow, host: string, readyScript: string): Promise<PageState | null> {
    if (win.isDestroyed()) return null;
    const wc = win.webContents;
    // The page itself, not its frames: an advert may keep loading for as long as anyone looks.
    if (wc.isLoadingMainFrame() || !onSite(wc.getURL(), host)) return null;
    try {
      const state = (await wc.executeJavaScript(stateScript(readyScript))) as PageState;
      return onSite(state.url, host) ? state : null;
    } catch {
      return null; // navigating (the challenge reloads the page when it passes)
    }
  }

  private async pageHtml(win: BrowserWindow): Promise<string | null> {
    if (win.isDestroyed()) return null;
    try {
      return (await win.webContents.executeJavaScript(HTML_SCRIPT)) as string;
    } catch {
      return null;
    }
  }

  /** Debugging aid: with CF_SHOT_DIR set, saves what the window shows (to see what a stuck challenge wants). */
  private async screenshot(win: BrowserWindow, tag: string): Promise<void> {
    const dir = process.env.CF_SHOT_DIR;
    if (!dir || win.isDestroyed()) return;
    try {
      const img = await win.webContents.capturePage();
      writeFileSync(join(dir, `cf-${hostOf(win.webContents.getURL())}-${tag}-${Date.now()}.png`), img.toPNG());
    } catch (e) {
      debug("cf", "screenshot failed", e instanceof Error ? e.message : e);
    }
  }
}
