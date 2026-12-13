// What can go wrong asking CSRep.GG, for csrep.ts (the website) and csrep-api.ts (its API).

export type CsrepErrorKind = "proxy-unreachable" | "cloudflare-blocked" | "invalid-key" | "rate-limit" | "http" | "network";

export class CsrepError extends Error {
  constructor(
    public readonly kind: CsrepErrorKind,
    message: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = "CsrepError";
  }
}
