import { beforeEach, describe, expect, it, vi } from "vitest";

// The session as Electron makes it: it has a name of its own, the one its windows, frames and workers all go by.
const OWN_NAME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) steamchecker/1.0.7 Chrome/156.0.8078.100 Electron/45.3.3 Safari/537.36";
const session = vi.hoisted(() => ({ setUserAgent: vi.fn(), getUserAgent: vi.fn(), setPermissionRequestHandler: vi.fn(), fetch: vi.fn() }));
vi.mock("electron", () => ({ BrowserWindow: class {}, session: { fromPartition: () => session } }));

import { BrowserFetcher } from "../src/main/browser-fetch";

describe("BrowserFetcher's name (User-Agent)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    session.getUserAgent.mockReturnValue(OWN_NAME);
    session.fetch.mockResolvedValue(new Response("<html>page</html>"));
  });

  // Until 1.0.6 the session went by a made-up Chrome name. Electron gives that to pages but not to their workers, so
  // Cloudflare's check saw two names in one visit, and turned the person away after every click.
  it("is the browser's own: the session isn't given another one", () => {
    new BrowserFetcher();
    expect(session.setUserAgent).not.toHaveBeenCalled();
  });

  it("is the same on plain requests as in the windows", async () => {
    await new BrowserFetcher().fetch("https://csrep.gg/player/76561198000000001", { headers: { Accept: "text/html" } });
    const headers = new Headers(session.fetch.mock.calls[0][1].headers);
    expect(headers.get("User-Agent")).toBe(OWN_NAME);
    expect(headers.get("Accept")).toBe("text/html");
  });
});
