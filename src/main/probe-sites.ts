// Developer tool: checks that csrep.gg and csst.at can be read through the Cloudflare-aware fetcher, and saves what
// came back as fixtures for the parsers' tests.
//
//   npm run probe -- <steamId64> [outDir] [--only=csrep|csst] [--render] [--verify]
//
// Runs as an Electron main script (it needs Chromium). Uses its own data folder, so the app's cookies are untouched.

import { app } from "electron";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { BrowserFetcher } from "./browser-fetch";
import { isChallengeResponse } from "./cloudflare";
import { CSST_READY } from "./leetify-hero";

const args = process.argv.slice(2).filter((a) => a.trim() !== "" && !a.startsWith("--") && !a.endsWith(".js"));
const steamId = args.find((a) => /^\d{17}$/.test(a)) ?? "76561198034202275";
const outDir = resolve(args.find((a) => !/^\d{17}$/.test(a)) ?? "fixtures/live");

app.setPath("userData", join(tmpdir(), "steamchecker-probe"));

async function probeFetch(f: BrowserFetcher, name: string, url: string, headers: Record<string, string> = {}): Promise<void> {
  const started = Date.now();
  try {
    const res = await f.fetch(url, { headers, signal: AbortSignal.timeout(90_000) });
    const body = await res.text();
    const challenged = isChallengeResponse(res.status, res.headers.get("cf-mitigated"), body);
    console.log(`[fetch] ${name}: HTTP ${res.status}, ${body.length} chars, challenged=${challenged}, ${Date.now() - started} ms`);
    writeFileSync(join(outDir, `${name}.html`), body);
  } catch (e) {
    console.log(`[fetch] ${name}: failed: ${e instanceof Error ? e.message : String(e)}`);
  }
}

async function probeRender(f: BrowserFetcher, name: string, url: string, ready: string): Promise<void> {
  const started = Date.now();
  const page = await f.renderPage(url, ready, 40_000);
  if (!page) {
    console.log(`[render] ${name}: no page`);
    return;
  }
  console.log(`[render] ${name}: "${page.title}", ${page.html.length} chars, ${Date.now() - started} ms`);
  writeFileSync(join(outDir, `${name}.rendered.html`), page.html);
}

app.whenReady().then(async () => {
  mkdirSync(outDir, { recursive: true });
  const fetcher = new BrowserFetcher({ onStatus: (host, status) => console.log(`[cf] ${host}: ${status}`) });
  console.log("UA:", fetcher.userAgent);
  const only = process.argv.find((a) => a.startsWith("--only="))?.slice(7);
  if (process.argv.includes("--verify")) {
    console.log("[verify] csrep.gg: pass the check in the window that opened...");
    console.log("[verify] csrep.gg:", (await fetcher.verify("https://csrep.gg/")) ? "passed" : "not passed");
  }
  if (!only || only === "csrep")
    await probeFetch(fetcher, "csrep-player", `https://csrep.gg/player/${steamId}`, { Accept: "text/html,application/xhtml+xml,*/*;q=0.8" });
  const profileUrl = `https://csst.at/profile/${steamId}`;
  if (!only || only === "csst") await probeFetch(fetcher, "csst-profile", profileUrl, { Accept: "text/html,application/xhtml+xml,*/*;q=0.8" });
  const elementId = `leetify-extra-meta-${steamId}`;
  if (!only || only === "csst") await probeFetch(fetcher, "csst-leetify-extra", `https://csst.at/${steamId}/leetify-extra`, {
    "HX-Request": "true", "HX-Trigger": elementId, "HX-Target": elementId, "HX-Current-URL": profileUrl, Referer: profileUrl, Accept: "*/*",
  });
  if (only === "api") {
    const res = await fetcher.fetch(`https://csrep.gg/api/players?ids=${steamId}`, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(60_000) });
    const body = await res.text();
    console.log(`[api] HTTP ${res.status} ${res.headers.get("content-type")} cf-mitigated=${res.headers.get("cf-mitigated")} body: ${body.slice(0, 160).replace(/\s+/g, " ")}`);
  }
  const frag = process.argv.find((a) => a.startsWith("--frag="))?.slice(7);
  if (frag)
    await probeFetch(fetcher, `csst-${frag}`, `https://csst.at/${steamId}/${frag}`, {
      "HX-Request": "true", "HX-Current-URL": profileUrl, Referer: profileUrl, Accept: "*/*",
    });
  if (process.argv.includes("--render")) {
    if (!only || only === "csrep")
      await probeRender(fetcher, "csrep-player", `https://csrep.gg/player/${steamId}`, "document.body && document.body.innerText.length > 500");
    if (!only || only === "csst" || only === "none")
      await probeRender(fetcher, "csst-profile", profileUrl, CSST_READY);
  }
  console.log("saved to", outDir);
  app.quit();
});
