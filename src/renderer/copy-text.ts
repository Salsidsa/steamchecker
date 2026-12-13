// Copying text from a page. The app's window asks the main process (Electron's clipboard: the page's own clipboard API is
// turned down there, since the app grants pages no permissions). The Steam-overlay page has no such call and uses the
// browser's clipboard, which a page on 127.0.0.1 may use; an old-style copy is the last resort.

import { useEffect, useRef, useState } from "react";
import { bridge } from "./bridge";

/** How long a button says "copied" (or that it failed). */
const FEEDBACK_MS = 1500;

/**
 * A copy button's state: `copy(text)` copies, and `result` says how it went for a moment ("copied" or "failed"), then
 * goes back to null.
 */
export function useCopy(): { result: "copied" | "failed" | null; copy: (text: string) => Promise<void> } {
  const [result, setResult] = useState<"copied" | "failed" | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  const copy = async (text: string) => {
    const ok = await copyText(text);
    setResult(ok ? "copied" : "failed");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setResult(null), FEEDBACK_MS);
  };
  return { result, copy };
}

/** Puts `text` on the clipboard; false when nothing worked. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if ((await bridge.copyText(text)) === true) return true;
  } catch {
    /* no main process to ask: the browser's ways below */
  }
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    /* refused: the old way */
  }
  return copyWithSelection(text);
}

function copyWithSelection(text: string): boolean {
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.select();
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    area.remove();
  }
}
