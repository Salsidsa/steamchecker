// The window's click: made here with Web Audio, no sound file. A short burst of filtered noise for the body of the click, a very
// short high tick for its edge; a switch turned on clicks higher than one turned off. Off with the menu's "Звук" or the M key,
// remembered in the window's own storage.

import { useEffect, useState } from "react";

const KEY = "steamchecker.clicks";
let audio: AudioContext | null = null;

export function click(kind: "tap" | "on" | "off" = "tap"): void {
  audio ??= new AudioContext();
  const t = audio.currentTime, out = audio.createGain();
  out.gain.value = 0.22;
  out.connect(audio.destination);
  const len = Math.floor(audio.sampleRate * 0.03), buf = audio.createBuffer(1, len, audio.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 6);
  const noise = audio.createBufferSource(), band = audio.createBiquadFilter();
  noise.buffer = buf;
  band.type = "bandpass";
  band.frequency.value = kind === "off" ? 1800 : 3200;
  band.Q.value = 1.4;
  noise.connect(band).connect(out);
  noise.start(t);
  const tick = audio.createOscillator(), env = audio.createGain();
  tick.type = "square";
  tick.frequency.value = kind === "on" ? 2600 : kind === "off" ? 1500 : 2100;
  env.gain.setValueAtTime(0.0001, t);
  env.gain.exponentialRampToValueAtTime(0.35, t + 0.002);
  env.gain.exponentialRampToValueAtTime(0.0001, t + 0.025);
  tick.connect(env).connect(out);
  tick.start(t);
  tick.stop(t + 0.03);
}

/**
 * Clicks for every button of the page while on; [on, toggle]. A button in a group of choices clicks "on" for the first one
 * ("вкл") and "off" for the others.
 */
export function useClicks(): [boolean, () => void] {
  const [on, setOn] = useState(() => localStorage.getItem(KEY) !== "off");
  const toggle = () => {
    click(on ? "off" : "on");
    setOn(!on);
  };
  useEffect(() => {
    localStorage.setItem(KEY, on ? "on" : "off");
    const onClick = (e: MouseEvent) => {
      const b = (e.target as Element | null)?.closest?.("button");
      if (!on || !b || b.disabled || b.dataset.clicks === "self") return;
      const group = b.closest(".choice");
      click(group ? (b === group.firstElementChild ? "on" : "off") : "tap");
    };
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
      if (typing || e.ctrlKey || e.altKey || e.metaKey || (e.key.toLowerCase() !== "m" && e.key.toLowerCase() !== "ь")) return;
      toggle();
    };
    document.addEventListener("click", onClick);
    addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("click", onClick);
      removeEventListener("keydown", onKey);
    };
    // `toggle` is made anew with `on`, which this effect follows.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on]);
  return [on, toggle];
}
