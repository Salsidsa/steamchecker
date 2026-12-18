// The player list for the Steam overlay's browser (see main/web-overlay-server.ts): every player of the match with
// CSRep's and csst.at's numbers, driven by the mouse. Reads the app's state over the local server.

import "./web-bridge"; // first: bridge.ts must find the HTTP bridge
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Board } from "./overlay/Board";
import { useAppState } from "./useAppState";
import "./overlay/overlay.css";

const Page = () => <Board s={useAppState()} />;

const root = document.getElementById("root");
if (root)
  createRoot(root).render(
    <StrictMode>
      <Page />
    </StrictMode>,
  );
