// The player list for the Steam overlay's browser (see main/web-overlay-server.ts). Same panel as the app's overlay
// window, without the siren, reading the state over the local server.

import "./web-bridge"; // first: bridge.ts must find the HTTP bridge
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Overlay } from "./overlay-view";
import "./style.css";

const root = document.getElementById("root");
if (root)
  createRoot(root).render(
    <StrictMode>
      <Overlay siren={false} pinned />
    </StrictMode>,
  );
