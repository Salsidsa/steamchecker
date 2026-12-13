import { describe, expect, it } from "vitest";
import { CsrepError } from "../src/main/csrep-error";
import type { CsrepProfile } from "../src/main/csrep-parse";
import { ENRICHMENT_RECHECK_MS, lookupLobbyPlayers, type LobbyLookupDeps } from "../src/main/lobby-lookup";

const A = "76561198000000501";
const B = "76561198000000502";

const profile = (steamId: string): CsrepProfile => ({
  steamId, trustScore: 88, bansCount: 0, flagsCount: 0, cs2Hours: 500, inventoryUsd: null, reactionMs: null, preaim: null,
  aimAccuracy: null, headAccuracy: null, statisticalTrust: null, accountFlagsScore: null, anomaliesScore: null,
  accountBonusPct: null, kdRatio: null, adr: null, hltvRating: null, kastPct: null, wallbangKillPct: null, smokeKillPct: null,
});

describe("lookupLobbyPlayers when Cloudflare stops CSRep halfway", () => {
  it("keeps CSRep for the players read before, and asks again soon only for the rest", async () => {
    const reports: string[] = [];
    const d = {
      leetify: { apiKey: null, profile: async () => { throw new Error("unused"); } },
      csrep: {
        enabled: true, flaresolverrUrl: null, apiKey: null,
        fetchPlayers: async () => { throw new CsrepError("cloudflare-blocked", "challenge", 403, new Map([[A, profile(A)]])); },
      },
      faceit: { apiKey: null },
      skipLeetify: true,
      scrape: async () => ({ profiles: new Map(), status: { state: "ready", problem: null, reason: null, detail: null } }),
      onKeyRequired: () => {},
      onSource: () => {},
      onLeetifyReach: () => {},
      report: (r) => reports.push(`${r.site}:${r.kind}`),
    } as unknown as LobbyLookupDeps;
    const out = await lookupLobbyPlayers(d, [A, B]);
    const a = out.find((x) => x.steamId === A)!;
    const b = out.find((x) => x.steamId === B)!;
    expect(a.csrep?.trustScore).toBe(88);
    expect(a.recheckAfterMs).toBeUndefined();
    expect(b.csrep ?? null).toBeNull();
    expect(b.recheckAfterMs).toBe(ENRICHMENT_RECHECK_MS);
    expect(reports).toContain("csrep:blocked");
  });
});
