import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startWebOverlayServer, type WebOverlayServer } from "../src/main/web-overlay-server";

const TOKEN = "t0k3n-abcdefghijklmnopqrstuvwxyz012345";
let dir: string;
let server: WebOverlayServer;
let port: number;

function get(path: string, headers: Record<string, string> = {}, method = "GET"): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path, method, headers: { Host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (c) => (body += c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    req.on("error", reject);
    req.end();
  });
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "sc-web-"));
  mkdirSync(join(dir, "assets"));
  writeFileSync(join(dir, "web.html"), "<html>page</html>");
  writeFileSync(join(dir, "assets", "web-abc.js"), "console.log(1)");
  writeFileSync(join(dir, "secret.txt"), "nope");
  server = await startWebOverlayServer({ token: TOKEN, ports: [0], staticDir: dir, getState: () => ({ hello: "state" }), getPast: (id) => (id === "123" ? { id } : null) });
  port = (server.server.address() as AddressInfo).port;
});

afterAll(() => {
  server.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("web overlay server", () => {
  it("listens on 127.0.0.1 only", () => {
    expect((server.server.address() as AddressInfo).address).toBe("127.0.0.1");
  });

  it("serves a past match by its number, and nothing else under that name", async () => {
    expect(JSON.parse((await get(`/${TOKEN}/past/123`)).body)).toEqual({ id: "123" });
    for (const x of ["124", "abc", "..%2fsecret.txt", ""]) expect((await get(`/${TOKEN}/past/${x}`)).status).toBe(404);
    expect((await get("/wrong/past/123")).status).toBe(404);
  });

  it("serves the page and the state with the token", async () => {
    const page = await get(`/${TOKEN}/`);
    expect(page.status).toBe(200);
    expect(page.body).toContain("page");
    expect(page.headers["content-type"]).toContain("text/html");
    const state = await get(`/${TOKEN}/state`);
    expect(state.status).toBe(200);
    expect(JSON.parse(state.body)).toEqual({ hello: "state" });
    expect(state.headers["cache-control"]).toBe("no-store");
  });

  it("serves the page's assets", async () => {
    const js = await get(`/${TOKEN}/assets/web-abc.js`);
    expect(js.status).toBe(200);
    expect(js.headers["content-type"]).toContain("javascript");
  });

  it("gives nothing without the right token", async () => {
    expect((await get("/")).status).toBe(404);
    expect((await get("/state")).status).toBe(404);
    expect((await get("/wrong-token/state")).status).toBe(404);
  });

  it("refuses another Host (DNS rebinding)", async () => {
    expect((await get(`/${TOKEN}/state`, { Host: "evil.example:80" })).status).toBe(403);
  });

  it("only answers GET", async () => {
    expect((await get(`/${TOKEN}/state`, {}, "POST")).status).toBe(405);
  });

  it("never lets other sites read it (no CORS headers)", async () => {
    const res = await get(`/${TOKEN}/state`, { Origin: "https://evil.example" });
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("serves only the page and its assets, nothing else from the folder", async () => {
    expect((await get(`/${TOKEN}/secret.txt`)).status).toBe(404);
    expect((await get(`/${TOKEN}/assets/../secret.txt`)).status).toBe(404);
    expect((await get(`/${TOKEN}/assets/..%2Fsecret.txt`)).status).toBe(404);
    expect((await get(`/${TOKEN}/assets/missing.js`)).status).toBe(404);
  });

  it("knows its address", () => {
    expect(server.url).toBe(`http://127.0.0.1:${port}/${TOKEN}/`);
  });
});
