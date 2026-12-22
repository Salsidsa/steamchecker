// Persistent disk cache for settled player lookups (player-cache.json).
// Avoids re-fetching recently checked players across app restarts while respecting TTL and entry caps.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { PlayerReputation } from "../shared/reputation-types";
import type { CsrepSummary, CsstSummary, EvidenceClass, PlayerDetail } from "../shared/types";

export interface CachedPlayerEntry {
  classification: EvidenceClass | null;
  totalMatches: number;
  name: string | null;
  detail: PlayerDetail | null;
  reputation: PlayerReputation | null;
  csrep: CsrepSummary | null;
  csst?: CsstSummary | null;
  note: string | null;
  at: number;
  recheckAfterMs: number | null;
  /** Only what some of the sites said, shown until the player's retry: due at once, so it is never read back from disk. */
  partial?: boolean;
}

export interface PlayerCacheStore {
  load(): Map<string, CachedPlayerEntry>;
  save(entries: ReadonlyMap<string, CachedPlayerEntry>): void;
}

const DEFAULT_TTL_MS = 6 * 60 * 60 * 1000;
const DEFAULT_MAX_ENTRIES = 500;
const STEAM64_RE = /^\d{17}$/;
/**
 * The cache's format. A file without this one is dropped, so a fix to what is looked up shows at once rather than after
 * up to six hours: 3 — wrong csst.at numbers read from the page as a browser shows it (1.0.2); 4 — csst.at answers
 * without the Leetify numbers it loads later, and rosters cut short (up to 1.0.6); 5 — players a site had failed to answer
 * for, kept as if it had nothing on them (up to 1.0.1); 6 — csst.at's rebuilt page read before its numbers came (up to
 * 1.0.4); 7 — csst.at answers without its colours, which the class goes by (up to 1.0.8); 8 — csrep.gg pages read before
 * they had a score, and players csst.at was only starting to load, kept as if that was all (up to 1.0.10); 9 — players new to csst.at, whose page had only loading
 * blocks, kept as if they had no statistics (up to 1.1.4).
 */
const FORMAT = 9;
const FORMAT_KEY = "__format";

function isValidEntry(v: unknown): v is CachedPlayerEntry {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  return typeof o.at === "number" && Number.isFinite(o.at) && typeof o.totalMatches === "number";
}

/** JSON-backed persistent player cache with TTL pruning and bounded entry count. */
export function playerCacheFileStore(
  file: string,
  opts: { ttlMs?: number; maxEntries?: number; now?: () => number } = {},
): PlayerCacheStore {
  const ttlMs = opts.ttlMs ?? DEFAULT_TTL_MS;
  const maxEntries = opts.maxEntries ?? DEFAULT_MAX_ENTRIES;
  const now = opts.now ?? Date.now;

  return {
    load(): Map<string, CachedPlayerEntry> {
      const out = new Map<string, CachedPlayerEntry>();
      if (!existsSync(file)) return out;
      try {
        const raw = JSON.parse(readFileSync(file, "utf8")) as unknown;
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
        if ((raw as Record<string, unknown>)[FORMAT_KEY] !== FORMAT) return out;
        const t = now();
        const fresh: [string, CachedPlayerEntry][] = [];
        for (const [id, entry] of Object.entries(raw as Record<string, unknown>)) {
          if (!STEAM64_RE.test(id) || !isValidEntry(entry)) continue;
          const entryTtl = entry.recheckAfterMs ?? ttlMs;
          if (t - entry.at <= entryTtl) fresh.push([id, entry]);
        }
        fresh.sort((a, b) => b[1].at - a[1].at);
        for (const [id, entry] of fresh.slice(0, maxEntries)) {
          out.set(id, entry);
        }
      } catch {
        return new Map();
      }
      return out;
    },

    save(entries: ReadonlyMap<string, CachedPlayerEntry>): void {
      try {
        const sorted = [...entries.entries()]
          .filter(([id]) => STEAM64_RE.test(id))
          .sort((a, b) => b[1].at - a[1].at)
          .slice(0, maxEntries);
        const obj: Record<string, CachedPlayerEntry | number> = { [FORMAT_KEY]: FORMAT };
        for (const [id, entry] of sorted) obj[id] = entry;
        mkdirSync(dirname(file), { recursive: true });
        const tmp = `${file}.tmp`;
        writeFileSync(tmp, JSON.stringify(obj), { encoding: "utf8", mode: 0o600 });
        renameSync(tmp, file);
      } catch {
        // Cache persistence is best-effort; never crash on disk errors.
      }
    },
  };
}
