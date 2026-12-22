// One clock for every painter of a page (text-art.ts): up to 60 frames a second while somebody can see it, and nothing while
// nobody can. Who decides differs: the app's window moves while it is on screen and not in the tray (useWindowShown, as main.ts
// tells it, since the window keeps running there for the siren); the Steam-overlay page moves only while it is being used, for
// 10 seconds after the mouse or a key (useAwakeWhileUsed), so it costs the game nothing once the overlay is closed and the game
// has the mouse again. With reduced motion asked for, each picture is drawn once and stays still.

import { useEffect, useRef, useState } from "react";
import { fontsReady, type Painter } from "./text-art";

/** 60 frames a second at most: a faster screen (144 Hz) gets the same, rather than twice the work. */
const FRAME_MS = 1000 / 60 - 1;
const painters = new Set<Painter>();
const still = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
let awake = true, running = false, last = 0;

function frame(time: number): void {
  if (!awake || painters.size === 0 || still) {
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
  if (running || !awake) return;
  running = true;
  requestAnimationFrame(frame);
}

/** Lets the pictures move, or stops them where they are. */
export function setAwake(on: boolean): void {
  awake = on;
  wake();
}

/** How long the overlay page keeps moving after the mouse or a key (ms). */
const REST_MS = 10_000;

/**
 * The overlay page moves while it is used: from the mouse or a key until 10 seconds after, and never while hidden. In the game
 * the overlay has the mouse only while it is open, so a page left pinned over the game stops by itself. Returns whether it
 * moves, for what the page animates by itself (board.css keys off it).
 */
export function useAwakeWhileUsed(): boolean {
  const [on, setOn] = useState(true);
  useEffect(() => {
    let rest: number | undefined;
    const sleep = () => {
      clearTimeout(rest);
      setAwake(false);
      setOn(false);
    };
    const use = () => {
      if (document.hidden) return sleep();
      clearTimeout(rest);
      rest = window.setTimeout(sleep, REST_MS);
      if (!awake) setAwake(true);
      setOn(true);
    };
    const seen = () => (document.hidden ? sleep() : use());
    for (const e of ["pointermove", "pointerdown", "keydown", "wheel"]) addEventListener(e, use, { passive: true });
    document.addEventListener("visibilitychange", seen);
    use();
    return () => {
      clearTimeout(rest);
      for (const e of ["pointermove", "pointerdown", "keydown", "wheel"]) removeEventListener(e, use);
      document.removeEventListener("visibilitychange", seen);
    };
  }, []);
  return on;
}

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
    let gone = false;
    const fit = () => {
      if (gone) return;
      p.resize();
      p.paint(performance.now());
    };
    void fontsReady().then(fit);
    const seen = new ResizeObserver(fit);
    seen.observe(c);
    painters.add(p);
    wake();
    return () => {
      gone = true;
      seen.disconnect();
      painters.delete(p);
      painter.current = null;
    };
    // `make` is the component's own and never changes meaning: the painter lives as long as the canvas.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return { canvas, painter };
}
