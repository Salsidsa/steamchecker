import { useEffect, useRef } from "react";
import type { AppState } from "../shared/types";
import { playSiren } from "./siren";

/** Plays the siren each time the app raises a new alert: a flagged player found in this match, or a press of "test". */
export function useSiren(s: AppState | null): void {
  const seen = useRef<number | null>(null);
  const seq = s?.alert.seq ?? null;
  const volume = s?.siren.volume ?? 0;
  useEffect(() => {
    if (seq === null) return;
    if (seen.current !== null && seq > seen.current) playSiren(volume);
    seen.current = seq;
  }, [seq, volume]);
}
