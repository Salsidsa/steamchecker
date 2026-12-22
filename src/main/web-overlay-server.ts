// The player list as a web page for the Steam overlay's browser (Shift+Tab -> web browser, then pin the window), so it
// shows in CS2 in exclusive fullscreen too: Steam's own overlay draws in the game; this app never injects into it.
//
// Safe by construction:
// - listens on 127.0.0.1 only: nothing on the network or the internet can reach it;
// - everything sits under a long random token in the path: without it, every request gets 404;
// - read-only: GET of the page, its assets, the app's state and a past match; no setting can be changed through it (asking for
//   a past match lets the app look its players up again, no more often than it would by itself);
// - the Host header must be 127.0.0.1/localhost with this port (no DNS rebinding), and no CORS headers are ever sent, so
//   a website open in a browser can't read the answers;
// - only the page and files directly in its assets folder are served, never anything else from disk.

import { timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join } from "node:path";

export const WEB_OVERLAY_PORTS = [37216, 37217, 37218, 37219, 37220];
const PAGE = "web.html";
const ASSET_NAME = /^[\w-]+(\.[\w-]+)*\.(js|css|woff2?|svg|png)$/;
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

export interface WebOverlayOptions {
  token: string;
  /** Ports tried in order (the first free one is used, so the page's address stays the same); 0 = any. */
  ports: number[];
  /** The built pages (dist/renderer): web.html and its assets folder. */
  staticDir: string;
  getState: () => unknown;
  /** A match of the history by its id; null when there is none. */
  getPast?: (id: string) => unknown;
}

export interface WebOverlayServer {
  server: Server;
  /** The page's address, token included, for the Steam overlay's browser. */
  url: string;
  close(): void;
}

function sameToken(given: string, token: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

function send(res: ServerResponse, status: number, body: string | Buffer, type = "text/plain; charset=utf-8", cache = "no-store"): void {
  res.writeHead(status, {
    "Content-Type": type,
    "Cache-Control": cache,
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "X-Frame-Options": "DENY",
  });
  res.end(body);
}

function sendFile(res: ServerResponse, file: string, cache: string): void {
  if (!existsSync(file) || !statSync(file).isFile()) return send(res, 404, "Not found");
  send(res, 200, readFileSync(file), TYPES[extname(file).toLowerCase()] ?? "application/octet-stream", cache);
}

/** Answers one request: the page, its assets or the state, after the host, method and token checks. */
function handle(o: WebOverlayOptions, port: () => number, req: IncomingMessage, res: ServerResponse): void {
  const host = (req.headers.host ?? "").toLowerCase();
  if (host !== `127.0.0.1:${port()}` && host !== `localhost:${port()}`) return send(res, 403, "Forbidden");
  if (req.method !== "GET") return send(res, 405, "Method not allowed");
  const path = (req.url ?? "/").split("?")[0];
  const parts = path.split("/").slice(1); // "/<token>/assets/x.js" -> ["<token>", "assets", "x.js"]
  if (parts.length < 2 || !sameToken(parts[0], o.token)) return send(res, 404, "Not found");
  const rest = parts.slice(1);
  if (rest.length === 1 && rest[0] === "") return sendFile(res, join(o.staticDir, PAGE), "no-store");
  if (rest.length === 1 && rest[0] === "state") return send(res, 200, JSON.stringify(o.getState()), "application/json; charset=utf-8");
  if (rest.length === 2 && rest[0] === "past" && /^\d{1,16}$/.test(rest[1])) {
    const past = o.getPast?.(rest[1]) ?? null;
    return past ? send(res, 200, JSON.stringify(past), "application/json; charset=utf-8") : send(res, 404, "Not found");
  }
  if (rest.length === 2 && rest[0] === "assets" && ASSET_NAME.test(rest[1]))
    return sendFile(res, join(o.staticDir, "assets", rest[1]), "max-age=3600");
  return send(res, 404, "Not found");
}

function listen(server: Server, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const onError = () => {
      server.off("listening", onListening);
      resolve(false);
    };
    const onListening = () => {
      server.off("error", onError);
      resolve(true);
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, "127.0.0.1");
  });
}

/** Starts the server on the first free port of `ports`; rejects when none is free. */
export async function startWebOverlayServer(o: WebOverlayOptions): Promise<WebOverlayServer> {
  let actualPort = 0;
  const server = createServer((req, res) => {
    try {
      handle(o, () => actualPort, req, res);
    } catch {
      if (!res.headersSent) send(res, 500, "Error");
    }
  });
  for (const port of o.ports) {
    if (await listen(server, port)) {
      actualPort = (server.address() as AddressInfo).port;
      return { server, url: `http://127.0.0.1:${actualPort}/${o.token}/`, close: () => server.close() };
    }
  }
  throw new Error(`no free port among ${o.ports.join(", ")}`);
}
