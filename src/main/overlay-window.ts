// Overlay window geometry, type, and z-order helpers for Linux (XWayland / KWin).
//
// On KDE Plasma Wayland, normal `xdg_toplevel` windows ignore client-requested (x, y) coordinates
// and `alwaysOnTop`, and even XWayland `alwaysOnTop` windows sit below fullscreen `gamescope -f`.
// Using X11 `_NET_WM_WINDOW_TYPE_NOTIFICATION` (`type: "notification"`) and re-applying bounds and
// z-order after mapping keeps the overlay at top-left and above fullscreen windows.

// Wide enough for a player's CSRep and csst.at line under their name.
export const OVERLAY_SIZE = { width: 430, height: 680 };
export const OVERLAY_OFFSET = { x: 24, y: 120 };

/** Delays (in ms) after showInactive() to re-apply bounds and always-on-top while the WM maps the window. */
export const OVERLAY_SETTLE_RETRIES_MS = [50, 150, 400];

export interface OverlayBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface OverlayWindowTarget {
  setBounds(bounds: OverlayBounds): void;
  setAlwaysOnTop(flag: boolean, level?: "normal" | "floating" | "torn-off-menu" | "modal-panel" | "main-menu" | "status" | "pop-up-menu" | "screen-saver"): void;
  moveTop(): void;
  isDestroyed(): boolean;
}

/**
 * The overlay's bounds in the display's work area: near its top-left corner, or its top-right one (clear of CS2's
 * radar and of the scoreboard in the middle) when `side` is "right" and the work area's width is known.
 */
export function overlayBounds(workArea: { x: number; y: number; width?: number }, side: "left" | "right" = "left"): OverlayBounds {
  const x = side === "right" && workArea.width
    ? workArea.x + workArea.width - OVERLAY_SIZE.width - OVERLAY_OFFSET.x
    : workArea.x + OVERLAY_OFFSET.x;
  return { x, y: workArea.y + OVERLAY_OFFSET.y, ...OVERLAY_SIZE };
}

/** Extra BrowserWindow options for Linux so KWin places the overlay in NotificationLayer and honors (x, y). */
export function linuxOverlayWindowOptions(platform: string = process.platform): { type?: "notification" } {
  return platform === "linux" ? { type: "notification" } : {};
}

/** Applies overlay bounds and always-on-top now, and on Linux repeats shortly after showInactive() settles. */
export function keepOverlayPositionedAndOnTop(
  win: OverlayWindowTarget,
  bounds: OverlayBounds,
  platform: string = process.platform,
  later: (fn: () => void, ms: number) => unknown = setTimeout,
): void {
  const apply = () => {
    if (win.isDestroyed()) return;
    win.setBounds(bounds);
    win.setAlwaysOnTop(true, "screen-saver");
    win.moveTop();
  };
  apply();
  if (platform !== "linux") return;
  for (const ms of OVERLAY_SETTLE_RETRIES_MS) {
    later(apply, ms);
  }
}
