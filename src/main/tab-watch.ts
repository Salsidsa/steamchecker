// Watches whether TAB (CS2's scoreboard key) is held in CS2, so the overlay can show the lobby next to the scoreboard.
//
// How (Windows only): every few dozen milliseconds, user32's GetAsyncKeyState says whether TAB is down, and only while
// it is, GetForegroundWindow + its title and class say whether CS2 is the window in front. No keyboard hook is
// installed, no key is taken from the game (TAB keeps opening CS2's scoreboard), and the CS2 process itself is never
// opened, read or touched: these are the same questions any program may ask Windows about the desktop.

import { warn } from "./logger";
import { isCs2Window, TabHoldTracker } from "./tab-hold";

const VK_TAB = 0x09;
/** Polling while CS2 runs: fast enough that the list comes up with the scoreboard. */
const FAST_MS = 40;
/** Polling while it doesn't (or showing on TAB is off): just enough to notice it starting. */
const SLOW_MS = 1000;

export interface DesktopProbe {
  tabDown(): boolean;
  /** Title and class name of the window in front; null when there is none. */
  foreground(): { title: string; className: string } | null;
}

/** user32 through koffi (already used for Steam's players list); null off Windows or when it can't be loaded. */
export function user32Probe(): DesktopProbe | null {
  if (process.platform !== "win32") return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const koffi = require("koffi") as typeof import("koffi", { with: { "resolution-mode": "import" } });
    const lib = koffi.load("user32.dll");
    const GetAsyncKeyState = lib.func("short __stdcall GetAsyncKeyState(int vKey)") as (vk: number) => number;
    const GetForegroundWindow = lib.func("void * __stdcall GetForegroundWindow()") as () => unknown;
    const GetWindowTextW = lib.func("int __stdcall GetWindowTextW(void *hWnd, void *buf, int max)") as (h: unknown, b: Buffer, n: number) => number;
    const GetClassNameW = lib.func("int __stdcall GetClassNameW(void *hWnd, void *buf, int max)") as (h: unknown, b: Buffer, n: number) => number;
    const buf = Buffer.alloc(512);
    const read = (fn: (h: unknown, b: Buffer, n: number) => number, hwnd: unknown): string => {
      buf.fill(0);
      const n = fn(hwnd, buf, buf.length / 2);
      return n > 0 ? buf.toString("utf16le", 0, n * 2) : "";
    };
    return {
      tabDown: () => (GetAsyncKeyState(VK_TAB) & 0x8000) !== 0,
      foreground: () => {
        const hwnd = GetForegroundWindow();
        return hwnd ? { title: read(GetWindowTextW, hwnd), className: read(GetClassNameW, hwnd) } : null;
      },
    };
  } catch (e) {
    warn("tab", "Couldn't load user32 for the TAB key:", e instanceof Error ? e.message : e);
    return null;
  }
}

export class TabWatcher {
  private timer: NodeJS.Timeout | null = null;
  private readonly tracker = new TabHoldTracker();

  /**
   * `onChange(true)` when TAB goes down in CS2, `onChange(false)` when it comes up (or CS2 loses focus). `active` says
   * whether to watch closely right now (CS2 running and showing on TAB switched on).
   */
  constructor(
    private readonly onChange: (held: boolean) => void,
    private readonly active: () => boolean,
    private readonly probe: DesktopProbe | null = user32Probe(),
  ) {}

  get supported(): boolean {
    return this.probe !== null;
  }

  start(): void {
    if (!this.probe || this.timer) return;
    this.tick();
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.tracker.reset()) this.onChange(false);
  }

  private tick = (): void => {
    const probe = this.probe!;
    const active = this.active();
    try {
      let change;
      if (!active) change = this.tracker.reset();
      else {
        const down = probe.tabDown();
        // The window in front only matters while TAB is down.
        const fg = down ? probe.foreground() : null;
        change = this.tracker.update(down, !!fg && isCs2Window(fg.title, fg.className));
      }
      if (change) this.onChange(change === "held");
    } catch (e) {
      warn("tab", "TAB check failed:", e instanceof Error ? e.message : e);
    }
    this.timer = setTimeout(this.tick, active ? FAST_MS : SLOW_MS);
  };
}
