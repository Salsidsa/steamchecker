// The in-game overlay window's page (the app's own see-through window over CS2). The panel is in overlay-view.tsx.

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Overlay } from "./overlay-view";
import "./style.css";

const root = document.getElementById("root");
if (root)
  createRoot(root).render(
    <StrictMode>
      <Overlay />
    </StrictMode>,
  );
