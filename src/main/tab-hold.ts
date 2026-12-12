// When is the person holding TAB in CS2 (the scoreboard key)? Pure logic, fed by tab-watch.ts with what Windows says
// about the keyboard and the foreground window, so it can be tested without either.

export type TabChange = "held" | "released";

/** CS2's own window: titled exactly "Counter-Strike 2" (a browser tab about CS2 has a longer title). */
export function isCs2Window(title: string, className: string): boolean {
  return title.trim() === "Counter-Strike 2" && className !== "Chrome_WidgetWin_1";
}

/** Turns samples of (TAB down?, CS2 in front?) into "held" / "released" changes; null when nothing changed. */
export class TabHoldTracker {
  private held = false;

  update(tabDown: boolean, cs2Focused: boolean): TabChange | null {
    const now = tabDown && cs2Focused;
    if (now === this.held) return null;
    this.held = now;
    return now ? "held" : "released";
  }

  /** Forgets a hold in progress; "released" when there was one. */
  reset(): TabChange | null {
    if (!this.held) return null;
    this.held = false;
    return "released";
  }
}
