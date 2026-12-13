// The siren: the sound file the person chose (assets/siren.mp3), at the volume set in Settings.

import sirenUrl from "../../assets/siren.mp3?url";

let current: HTMLAudioElement | null = null;

export function playSiren(volume = 0.22): void {
  try {
    current?.pause(); // a new alert starts the sound over rather than layering it
    current = new Audio(sirenUrl);
    current.volume = Math.min(1, Math.max(0, volume));
    void current.play().catch(() => {
      /* no audio device, or the page may not play sound */
    });
  } catch {
    /* no audio support */
  }
}
