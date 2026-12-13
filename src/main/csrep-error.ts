// What can go wrong asking CSRep.GG, for csrep.ts (the website) and csrep-api.ts (its API).

import type { CsrepProfile } from "./csrep-parse";

export type CsrepErrorKind = "proxy-unreachable" | "cloudflare-blocked" | "invalid-key" | "rate-limit" | "http" | "network";

export class CsrepError extends Error {
  constructor(
    public readonly kind: CsrepErrorKind,
    message: string,
    public readonly status?: number,
    /** The players read before the problem stopped the batch (a challenge halfway through a lobby). */
    public readonly partial?: Map<string, CsrepProfile>,
  ) {
    super(message);
    this.name = "CsrepError";
  }
}
