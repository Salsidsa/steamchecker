// Adds what other sites say to a player's lobby answer: CSRep.GG (bans, flags, trust), FACEIT (level and Elo) and
// csst.at (Premier, FACEIT, the Steam account). Pure functions over LobbyAnswer, used by the controller.

import { faceitIdle } from "../shared/faceit-idle";
import type { CsstSummary, FaceitRankInfo } from "../shared/types";
import { toCsrepSummary, type CsrepProfile } from "./csrep";
import type { LobbyAnswer } from "./lobby";
import { mergeCsrepReputation } from "./reputation";

function tierToEvidenceClass(tier: string | undefined): "NORMAL" | "ELEVATED" | "HIGH" | "VERY_HIGH" | "INSUFFICIENT_DATA" {
  switch (tier) {
    case "BANNED":
    case "VERY_SUSPICIOUS": return "VERY_HIGH";
    case "SUSPICIOUS": return "HIGH";
    case "WATCH": return "ELEVATED";
    case "TRUSTED":
    case "NORMAL": return "NORMAL";
    default: return "INSUFFICIENT_DATA";
  }
}

const CLASS_SEVERITY = { INSUFFICIENT_DATA: -1, NORMAL: 0, ELEVATED: 1, HIGH: 2, VERY_HIGH: 3 } as const;

export function enrichAnswerWithCsrep(answer: LobbyAnswer, csrep: CsrepProfile | undefined): LobbyAnswer {
  if (!csrep) return answer;
  const reputation = mergeCsrepReputation(answer.reputation ?? null, csrep);
  const fromRep = tierToEvidenceClass(reputation?.tier);
  const baseSev = answer.classification ? CLASS_SEVERITY[answer.classification] : -2;
  const classification = CLASS_SEVERITY[fromRep] > baseSev
    ? fromRep
    : answer.classification;
  let detail = answer.detail ?? null;
  if (detail) {
    const needsFallback =
      (detail.metrics.reactionMs === null && csrep.reactionMs !== null) ||
      (detail.metrics.preaim === null && csrep.preaim !== null) ||
      (detail.metrics.headAccuracy === null && csrep.headAccuracy !== null);
    if (needsFallback) {
      detail = {
        ...detail,
        metrics: {
          ...detail.metrics,
          reactionMs: detail.metrics.reactionMs ?? csrep.reactionMs,
          preaim: detail.metrics.preaim ?? csrep.preaim,
          headAccuracy: detail.metrics.headAccuracy ?? csrep.headAccuracy,
        },
      };
    }
  }
  return {
    ...answer,
    classification,
    reputation,
    detail,
    csrep: toCsrepSummary(csrep),
  };
}

export function enrichAnswerWithFaceit(answer: LobbyAnswer, info: FaceitRankInfo | undefined): LobbyAnswer {
  if (!info) return answer;
  let detail = answer.detail ?? null;
  if (detail) {
    const needsFallback =
      (detail.metrics.faceit === null && info.level !== null) ||
      (detail.metrics.faceitElo === null && info.elo !== null);
    if (needsFallback) {
      detail = {
        ...detail,
        metrics: {
          ...detail.metrics,
          faceit: detail.metrics.faceit ?? info.level,
          faceitElo: detail.metrics.faceitElo ?? info.elo,
        },
      };
    }
  }
  return {
    ...answer,
    detail,
    faceit: info,
  };
}

/**
 * A FACEIT account idle for a year or more (csst.at's last match date): the class goes up to at least ELEVATED, and
 * the reputation says why. The answer is left as it is otherwise.
 */
function withFaceitIdle(answer: LobbyAnswer, csst: CsstSummary): LobbyAnswer {
  const idle = faceitIdle(csst.faceitLastMatch);
  if (!idle) return answer;
  const sev = answer.classification ? CLASS_SEVERITY[answer.classification] : -2;
  const classification = sev < CLASS_SEVERITY.ELEVATED ? "ELEVATED" : answer.classification;
  const reason = `Последний матч на FACEIT ${idle.text}`;
  const reputation = answer.reputation ? { ...answer.reputation, reasons: [...answer.reputation.reasons, reason] } : answer.reputation;
  return { ...answer, classification, reputation, note: answer.note ?? reason };
}

/**
 * Adds csst.at's summary to an answer. Where Leetify's API had no Premier rating or FACEIT level for the card, csst.at's
 * fill in; Leetify's own numbers are never replaced.
 */
export function enrichAnswerWithCsst(answer: LobbyAnswer, csst: CsstSummary | undefined): LobbyAnswer {
  if (!csst) return answer;
  const base = withFaceitIdle(answer, csst);
  const detail = base.detail
    ? {
      ...base.detail,
      metrics: {
        ...base.detail.metrics,
        premier: base.detail.metrics.premier ?? csst.premier,
        faceit: base.detail.metrics.faceit ?? csst.faceitLevel,
        faceitElo: base.detail.metrics.faceitElo ?? csst.faceitElo,
      },
    }
    : base.detail ?? null;
  return { ...base, detail, csst };
}
