// Reading one player's page from a website behind Cloudflare (csrep.gg, csst.at), and telling what the answer means. The
// fetch is browser-fetch.ts's: Electron's own Chromium session, which passes Cloudflare's challenge when it can.

import { isChallengeResponse, type FetchImpl } from "./cloudflare";
import { missed, NOTHING, type PlayerAnswer } from "./player-source";

const ACCEPT_PAGE = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";

/** The page's HTML; "nothing" when the site has no such page. Never throws. */
export async function readSitePage(fetchImpl: FetchImpl, url: string, timeoutMs: number): Promise<PlayerAnswer<string>> {
  let res: Response;
  let body: string;
  try {
    res = await fetchImpl(url, { headers: { Accept: ACCEPT_PAGE }, signal: AbortSignal.timeout(timeoutMs) });
    if (res.status === 404) return NOTHING;
    body = await res.text(); // a page cut short is no page: it must not read as "nothing known"
  } catch (e) {
    const timedOut = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
    return missed("unavailable", timedOut ? "истекло время ожидания" : `ошибка сети (${e instanceof Error ? e.message : String(e)})`);
  }
  if (isChallengeResponse(res.status, res.headers.get("cf-mitigated"), body))
    return missed("check", "нужна проверка Cloudflare");
  if (res.status === 429) return missed("busy", "сайт просит подождать (HTTP 429)");
  if (!res.ok) return missed("unavailable", `HTTP ${res.status}`);
  return { kind: "data", data: body };
}
