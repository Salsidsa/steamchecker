// One clock for every painter of the window (text-art.ts): about 20 frames a second while the window is on screen, none while
// it sits in the tray or is minimized. The window keeps running there (the siren plays from it), so the page can't tell by
// itself: main.ts says when it is shown. With reduced motion asked for, each picture is drawn once and stays still.

import { useEffect, useRef } from "react";
import { bridge } from "../bridge";
import type { Painter } from "./text-art";

const FRAME_MS = 50;
const painters = new Set<Painter>();
/**
 * The faces the pictures are drawn in. A face nothing on the page uses (the word's bold) is never fetched by itself, and a
 * canvas would quietly draw in another, so they are asked for before the first picture.
 */
const fonts = typeof document === "undefined" ? Promise.resolve()
  : Promise.all(['700 100px "Geist"', '400 9px "Geist Mono"', '500 10px "Geist Mono"'].map((f) => document.fonts.load(f, "AЖ"))).then(() => undefined, () => undefined);
const still = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
let shown = true, running = false, last = 0;

function frame(time: number): void {
  if (!shown || painters.size === 0 || still) {
    running = false;
    return;
  }
  if (time - last >= FRAME_MS) {
    last = time;
    for (const p of painters) p.paint(time);
  }
  requestAnimationFrame(frame);
}

function wake(): void {
  if (still) {
    for (const p of painters) p.paint(performance.now());
    return;
  }
  if (running || !shown) return;
  running = true;
  requestAnimationFrame(frame);
}

void bridge.windowShown?.().then((on) => {
  shown = on;
  wake();
});
bridge.onWindowShown?.((on) => {
  shown = on;
  wake();
});

/**
 * Keeps a painter on `canvas` while the component is there: made by `make`, resized with the canvas, and painted by the clock.
 * Returns it, for whoever wants to steer it (the field follows the pointer, the word changes).
 */
export function usePainter<P extends Painter>(make: (canvas: HTMLCanvasElement) => P): { canvas: React.RefObject<HTMLCanvasElement | null>; painter: React.RefObject<P | null> } {
  const canvas = useRef<HTMLCanvasElement>(null), painter = useRef<P>(null);
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const p = make(c);
    painter.current = p;
    const fit = () => {
      p.resize();
      p.paint(performance.now());
    };
    void fonts.then(fit);
    const seen = new ResizeObserver(fit);
    seen.observe(c);
    painters.add(p);
    wake();
    return () => {
      seen.disconnect();
      painters.delete(p);
      painter.current = null;
    };
    // `make` is the component's own and never changes meaning: the painter lives as long as the canvas.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return { canvas, painter };
}
