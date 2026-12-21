import { describe, expect, it, vi } from "vitest";
import { LobbyService, type LobbyAnswer } from "../src/main/lobby";

const A = "76561198000000101";

describe("LobbyService, asked again", () => {
  it("asks again on a later scan, and keeps what a site said before when it had no time for the player this round", async () => {
    vi.useFakeTimers();
    try {
      const said = [{ trustScore: 99 }, null, { trustScore: 97 }] as (LobbyAnswer["csrep"])[];
      let round = 0;
      const lookup = vi.fn(async (ids: string[]): Promise<LobbyAnswer[]> => {
        const csrep = said[round++];
        return ids.map((steamId) => ({ steamId, classification: "NORMAL", totalMatches: 5, csrep, ...(round < 3 ? { recheckAfterMs: 60_000 } : {}) }));
      });
      const lobby = new LobbyService(lookup, () => {}, { debounceMs: 0 });
      const scan = async () => {
        lobby.setMatch({ map: "de_nuke", mode: "competitive", phase: "live", localSteamId: null, players: [{ slot: 0, name: "A", steamId: A, side: "CT", isLocal: false }] });
        await vi.advanceTimersByTimeAsync(10);
        return lobby.rows()[0].csrep?.trustScore;
      };
      expect(await scan()).toBe(99);
      expect(lookup).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(61_000);
      expect(await scan()).toBe(99); // csrep.gg was busy
      expect(lookup).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(61_000);
      expect(await scan()).toBe(97);
      lobby.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("LobbyService, halfway through asking again", () => {
  it("keeps what a site said before while that site is still out, and after it had no time", async () => {
    vi.useFakeTimers();
    try {
      let round = 0, release!: () => void;
      const lookup = async (ids: string[], onEarly?: (a: LobbyAnswer[]) => void): Promise<LobbyAnswer[]> => {
        const answer = (csrep: LobbyAnswer["csrep"]) => ids.map((steamId) => ({ steamId, classification: "NORMAL", totalMatches: 5, csrep, recheckAfterMs: 60_000 }) as LobbyAnswer);
        if (++round === 1) return answer({ trustScore: 26 } as LobbyAnswer["csrep"]);
        onEarly?.(answer(null)); // Leetify's numbers are here, csrep.gg is still being asked
        await new Promise<void>((r) => (release = r));
        return answer(null); // and had no time
      };
      const lobby = new LobbyService(lookup, () => {}, { debounceMs: 0 });
      const scan = async () => {
        lobby.setMatch({ map: "de_nuke", mode: "competitive", phase: "live", localSteamId: null, players: [{ slot: 0, name: "A", steamId: A, side: "CT", isLocal: false }] });
        await vi.advanceTimersByTimeAsync(10);
        return lobby.rows()[0].csrep?.trustScore;
      };
      expect(await scan()).toBe(26);
      await vi.advanceTimersByTimeAsync(61_000);
      expect(await scan()).toBe(26); // halfway
      release();
      await vi.advanceTimersByTimeAsync(10);
      expect(lobby.rows()[0].csrep?.trustScore).toBe(26);
      lobby.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});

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
