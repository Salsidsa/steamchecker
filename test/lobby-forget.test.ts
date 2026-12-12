import { describe, expect, it, vi } from "vitest";
import { LobbyService, type LobbyAnswer } from "../src/main/lobby";

const A = "76561198000000101";

describe("LobbyService.forgetWhere", () => {
  it("asks again for the matching players but keeps showing what it knew until the new answer arrives", async () => {
    vi.useFakeTimers();
    try {
      let round = 0;
      let release!: () => void;
      const lookup = vi.fn(async (ids: string[]): Promise<LobbyAnswer[]> => {
        round++;
        if (round === 2) await new Promise<void>((r) => (release = r));
        return ids.map((steamId) => ({ steamId, classification: "NORMAL", totalMatches: 5, csrep: round === 2 ? { trustScore: 90, bansCount: 0, flagsCount: 0, cs2Hours: 10, inventoryUsd: null } : null }));
      });
      const lobby = new LobbyService(lookup, () => {}, { debounceMs: 0 });
      lobby.setMatch({ map: "de_nuke", mode: "premier", phase: "warmup", localSteamId: null, players: [{ slot: 0, name: "A", steamId: A, side: "CT", isLocal: false }] });
      await vi.advanceTimersByTimeAsync(10);
      expect(lobby.rows()[0].status).toBe("ok");

      lobby.forgetWhere((c) => !c.csrep);
      await vi.advanceTimersByTimeAsync(10);
      expect(lookup).toHaveBeenCalledTimes(2);
      expect(lobby.rows()[0]).toMatchObject({ status: "ok", classification: "NORMAL" }); // still shown while asking again

      release();
      await vi.advanceTimersByTimeAsync(10);
      expect(lobby.rows()[0].csrep?.trustScore).toBe(90);
      lobby.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});
