// Cloudflare challenge handling, without Electron, so it can be tested directly.
//
// csrep.gg and csst.at sit behind Cloudflare. A plain HTTP client gets a 403 "Just a moment..." page; a real Chromium
// passes the JavaScript challenge and gets a cf_clearance cookie that later requests from the same session (same
// cookies, same User-Agent) can reuse. browser-fetch.ts owns the Chromium part (a hidden window); this file holds the
// rules: what a challenge looks like, which page to open to solve one, and "solve, then ask once more".

export type FetchImpl = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

/**
 * Markers that only Cloudflare's challenge page carries. Not "challenge-platform" (every page behind Cloudflare loads
 * /cdn-cgi/challenge-platform/.../jsd/main.js) nor "challenges.cloudflare.com" (a site may embed a Turnstile widget).
 */
const CHALLENGE_MARKERS = ["_cf_chl_opt", "cf-challenge-running", "cf_chl_prog"];

/** Titles of Cloudflare's waiting page (it follows the browser's language). */
const CHALLENGE_TITLES = [/^just a moment/i, /^один момент/i, /^attention required/i, /^please wait/i];

/** True when an HTTP answer is Cloudflare's challenge rather than the page that was asked for. */
export function isChallengeResponse(status: number, cfMitigated: string | null, body: string): boolean {
  if (cfMitigated?.toLowerCase() === "challenge") return true;
  if (status === 404) return false;
  return CHALLENGE_MARKERS.some((m) => body.includes(m));
}

/** True while a loaded document is still Cloudflare's challenge (checked in the solving window). */
export function isChallengeDocument(title: string, html: string): boolean {
  const t = title.trim();
  if (CHALLENGE_TITLES.some((re) => re.test(t))) return true;
  return CHALLENGE_MARKERS.some((m) => html.includes(m));
}

/**
 * The User-Agent of a plain Chrome of the same version as Electron's Chromium, in Chrome's reduced form. Electron's
 * default UA carries "Electron/x.y" and the app's name, which bot filters single out. The window that solves the
 * challenge and the requests that reuse its cookie must send the same UA, or Cloudflare rejects the cookie.
 */
export function chromeUserAgent(chromeVersion: string, platform: string): string {
  const major = chromeVersion.split(".")[0] || "140";
  const os = platform === "win32"
    ? "Windows NT 10.0; Win64; x64"
    : platform === "darwin"
      ? "Macintosh; Intel Mac OS X 10_15_7"
      : "X11; Linux x86_64";
  return `Mozilla/5.0 (${os}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
}

/**
 * The page to open in the solving window for a request that hit the challenge. Normally the same URL; an HTMX fragment
 * (csst.at's /<steamId>/leetify-extra) isn't a page a browser would open, so its player's profile page is used.
 */
export function challengePageFor(url: string): string {
  try {
    const u = new URL(url);
    const csstFragment = /^\/(\d{17})\/[\w-]+$/.exec(u.pathname);
    if (u.hostname.endsWith("csst.at") && csstFragment) return `${u.origin}/profile/${csstFragment[1]}`;
    return u.toString();
  } catch {
    return url;
  }
}

function urlOf(input: string | URL | Request): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return url;
  }
}

/** How long the request sent again after a solved challenge may take (ms). */
const RETRY_TIMEOUT_MS = 20_000;

/** Told when an answer turned out to be the real page (not Cloudflare's challenge). */
export interface SolverHooks {
  onPassed?: (url: string) => void;
}

/**
 * Wraps a fetch: when an answer is Cloudflare's challenge, `solve` opens the matching page in a real browser (once per
 * site at a time, however many requests are waiting), then the request is sent once more. When solving fails, the
 * challenged answer comes back as it was (its body still readable), so callers report it like any other 403.
 */
export function withChallengeSolver(
  fetchFn: FetchImpl,
  solve: (pageUrl: string) => Promise<boolean>,
  pageFor: (url: string) => string = challengePageFor,
  hooks: SolverHooks = {},
): FetchImpl {
  const solving = new Map<string, Promise<boolean>>();

  const solveOnce = (url: string): Promise<boolean> => {
    const origin = originOf(url);
    const running = solving.get(origin);
    if (running) return running;
    const p = solve(pageFor(url))
      .catch(() => false)
      .finally(() => solving.delete(origin));
    solving.set(origin, p);
    return p;
  };

  /** The answer as it is, and whether it is the challenge (its body is read from a copy, so the caller can still read it). */
  const inspect = async (res: Response): Promise<{ res: Response; challenged: boolean }> => {
    const cfMitigated = res.headers.get("cf-mitigated");
    if (res.status === 200 && !cfMitigated) {
      const body = await res.clone().text().catch(() => "");
      return { res, challenged: isChallengeResponse(200, null, body) };
    }
    if (res.status !== 403 && res.status !== 503 && res.status !== 429 && !cfMitigated) return { res, challenged: false };
    const body = await res.text().catch(() => "");
    const replay = new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
    return { res: replay, challenged: isChallengeResponse(res.status, cfMitigated, body) };
  };

  const settle = (url: string, r: { res: Response; challenged: boolean }): Response => {
    if (!r.challenged && r.res.ok) hooks.onPassed?.(url);
    return r.res;
  };

  return async (input, init) => {
    const url = urlOf(input);
    const first = await inspect(await fetchFn(input, init));
    if (!first.challenged) return settle(url, first);
    if (!(await solveOnce(url))) return first.res;
    // The caller's timeout may have run down while the window solved the challenge: the second request gets its own.
    return settle(url, await inspect(await fetchFn(input, { ...init, signal: AbortSignal.timeout(RETRY_TIMEOUT_MS) })));
  };
}

/** Runs async tasks with at most `size` of them at once (the Cloudflare windows: each is a whole Chromium page). */
export class Slots {
  private active = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(private readonly size: number) {}

  async run<T>(task: () => Promise<T>): Promise<T> {
    // A finished task hands its slot straight to the next one waiting, so a newcomer can't slip in between.
    if (this.active >= this.size) await new Promise<void>((r) => this.waiting.push(r));
    else this.active++;
    try {
      return await task();
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.active--;
    }
  }
}

/**
 * Remembers which sites want the person to click Cloudflare's check. A hidden window can't pass such a site, and each
 * try costs seconds, so after one failed try the site is left alone for `retryMs` (or until the person passes the
 * check). needsClick/passed say whether the state changed, so the app tells the person once, not per player.
 */
export class SiteCheckGate {
  private waiting = new Map<string, number>();

  constructor(private readonly retryMs: number, private readonly now: () => number = Date.now) {}

  mayTryHidden(host: string): boolean {
    const since = this.waiting.get(host);
    return since === undefined || this.now() - since > this.retryMs;
  }

  /** The site wants a click; true when that is news. */
  needsClick(host: string): boolean {
    const news = !this.waiting.has(host);
    this.waiting.set(host, this.now());
    return news;
  }

  /** The site let us through; true when it had been waiting for a click. */
  passed(host: string): boolean {
    return this.waiting.delete(host);
  }
}

/**
 * Wraps a fetch for page requests (Accept: text/html): when the answer is still Cloudflare's challenge, `render` loads
 * the page in a real browser window of the same session, and its HTML stands in for the answer. Cloudflare may let a
 * window with the person's cf_clearance through while still challenging plain requests that lack a browser's headers.
 * Anything else (API, HTMX fragments) is left as it is.
 */
export function withPageFallback(fetchFn: FetchImpl, render: (url: string) => Promise<string | null>): FetchImpl {
  return async (input, init) => {
    const res = await fetchFn(input, init);
    const accept = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined)).get("Accept") ?? "";
    if (!accept.includes("text/html") || (res.status !== 403 && res.status !== 503 && res.status !== 200)) return res;
    const body = await res.clone().text().catch(() => "");
    if (!isChallengeResponse(res.status, res.headers.get("cf-mitigated"), body)) return res;
    const html = await render(urlOf(input)).catch(() => null);
    return html ? new Response(html, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } }) : res;
  };
}
