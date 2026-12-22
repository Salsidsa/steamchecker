// The mouse's click, in the window and on the overlay page: made here with Web Audio, no sound file. A short burst of filtered
// noise for the body, a very short high tick for the edge. Like a real mouse it sounds twice, lower as the button goes down and
// lighter as it comes up; a switch turned on clicks higher than one turned off. Off with "Звук" or the M key, remembered in the
// page's own storage.

import { useEffect, useState } from "react";

const KEY = "steamchecker.clicks";
type Kind = "down" | "up" | "on" | "off";
/** The body's pitch, the tick's pitch, loudness. */
const SOUNDS: Record<Kind, [number, number, number]> = { down: [2400, 1700, 0.3], up: [3800, 2500, 0.16], on: [3200, 2600, 0.24], off: [1800, 1500, 0.24] };
let audio: AudioContext | null = null, rest: ReturnType<typeof setTimeout> | undefined;

export function click(kind: Kind): void {
  audio ??= new AudioContext();
  if (audio.state === "suspended") void audio.resume();
  // An open sound output costs a little all the time, and the game is running: closed a second after the last click.
  clearTimeout(rest);
  rest = setTimeout(() => void audio?.suspend(), 1000);
  const [body, edge, loud] = SOUNDS[kind];
  const t = audio.currentTime, out = audio.createGain();
  out.gain.value = loud;
  out.connect(audio.destination);
  const len = Math.floor(audio.sampleRate * 0.03), buf = audio.createBuffer(1, len, audio.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 6);
  const noise = audio.createBufferSource(), band = audio.createBiquadFilter();
  noise.buffer = buf;
  band.type = "bandpass";
  band.frequency.value = body;
  band.Q.value = 1.4;
  noise.connect(band).connect(out);
  noise.start(t);
  const tick = audio.createOscillator(), env = audio.createGain();
  tick.type = "square";
  tick.frequency.value = edge;
  env.gain.setValueAtTime(0.0001, t);
  env.gain.exponentialRampToValueAtTime(0.35, t + 0.002);
  env.gain.exponentialRampToValueAtTime(0.0001, t + 0.025);
  tick.connect(env).connect(out);
  tick.start(t);
  tick.stop(t + 0.03);
}

/**
 * The mouse clicks wherever it is pressed on the page, while on; [on, toggle]. Let go on a group of choices it clicks "on" for the
 * first one ("вкл") and "off" for the others. A button pressed from the keyboard clicks too; one with data-clicks="self" never.
 */
export function useClicks(): [boolean, () => void] {
  const [on, setOn] = useState(() => localStorage.getItem(KEY) !== "off");
  const toggle = () => {
    click(on ? "off" : "on");
    setOn(!on);
  };
  useEffect(() => {
    localStorage.setItem(KEY, on ? "on" : "off");
    const at = (e: Event) => (e.target as Element | null)?.closest?.("button") ?? null;
    const release = (b: HTMLButtonElement | null) => {
      const group = b?.closest(".choice");
      click(group ? (b === group.firstElementChild ? "on" : "off") : "up");
    };
    const onDown = (e: MouseEvent) => { if (on && at(e)?.dataset.clicks !== "self") click("down"); };
    const onUp = (e: MouseEvent) => { if (on && at(e)?.dataset.clicks !== "self") release(at(e)); };
    // The mouse has been heard already; a click that no mouse made (detail 0) is the keyboard's.
    const onClick = (e: MouseEvent) => { const b = at(e); if (on && b && e.detail === 0 && b.dataset.clicks !== "self") release(b); };
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
      if (typing || e.ctrlKey || e.altKey || e.metaKey || (e.key.toLowerCase() !== "m" && e.key.toLowerCase() !== "ь")) return;
      toggle();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("mouseup", onUp);
    document.addEventListener("click", onClick);
    addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("mouseup", onUp);
      document.removeEventListener("click", onClick);
      removeEventListener("keydown", onKey);
    };
    // `toggle` is made anew with `on`, which this effect follows.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on]);
  return [on, toggle];
}
