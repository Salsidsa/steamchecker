// The bridge for the Steam-overlay page (web.html): the page is served by the app's local server
// (main/web-overlay-server.ts) and reads the app's state from it every second. It can only look: every action is a no-op.
// Imported first by web.tsx, so bridge.ts finds it on window.cs2clean.

import type { AppState, Bridge, PastMatchView } from "../shared/types";

const POLL_MS = 1000;

/** The version of the app this page came from. */
let version: string | null = null;

async function readState(): Promise<AppState> {
  const res = await fetch("state", { cache: "no-store" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const s = (await res.json()) as AppState;
  // The page stays open in the overlay while the app updates itself: without this it would show the new state the old way.
  if (version !== null && s.version !== version) location.reload();
  version = s.version;
  return s;
}

/** A match of the history; null when the app no longer has it. Throws while the app can't be asked. */
export async function readPast(id: string): Promise<PastMatchView | null> {
  const res = await fetch(`past/${id}`, { cache: "no-store" });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as PastMatchView;
}

function httpBridge(): Bridge {
  const base: Partial<Bridge> = {
    getState: readState,
    onState(listener) {
      let last = "";
      let stopped = false;
      const tick = async () => {
        try {
          const s = await readState();
          const text = JSON.stringify(s);
          if (text !== last && !stopped) {
            last = text;
            listener(s);
          }
        } catch {
          /* the app is closed or restarting: try again on the next tick */
        }
      };
      const timer = setInterval(() => void tick(), POLL_MS);
      return () => {
        stopped = true;
        clearInterval(timer);
      };
    },
  };
  // Everything else the windows can ask for does nothing here: this page only shows.
  return new Proxy(base, {
    get: (target, key: string) => (key in target ? target[key as keyof Bridge] : async () => undefined),
  }) as Bridge;
}

if (!window.cs2clean) window.cs2clean = httpBridge();
