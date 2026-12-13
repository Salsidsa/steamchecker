// The app's hidden overlay window: it shows nothing (the player list is in the Steam overlay's browser, web.html) and
// only plays the siren when the app raises an alert.

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { useAppState } from "./useAppState";
import { useSiren } from "./use-siren";

function SirenPlayer() {
  useSiren(useAppState());
  return null;
}

const root = document.getElementById("root");
if (root)
  createRoot(root).render(
    <StrictMode>
      <SirenPlayer />
    </StrictMode>,
  );
