// The only bridge between the window and the main process. Pages get these calls and nothing else
// (no Node, no API key).

import { contextBridge, ipcRenderer } from "electron";
import type { AppState, Bridge } from "../shared/types";

const bridge: Bridge = {
  getState: () => ipcRenderer.invoke("state:get"),
  onState(listener) {
    const handler = (_e: unknown, s: AppState) => listener(s);
    ipcRenderer.on("state", handler);
    return () => ipcRenderer.removeListener("state", handler);
  },
  setApiKey: (key) => ipcRenderer.invoke("leetify:set-key", key),
  clearApiKey: () => ipcRenderer.invoke("leetify:clear-key"),
  setStartWithWindows: (on) => ipcRenderer.invoke("startup:set", on),
  setAutoOpenFriendsList: (on) => ipcRenderer.invoke("friends-window:set", on),
  setSiren: (on) => ipcRenderer.invoke("siren:set", on),
  setSirenVolume: (volume) => ipcRenderer.invoke("siren:set-volume", volume),
  setSirenThreshold: (threshold) => ipcRenderer.invoke("siren:set-threshold", threshold),
  testSiren: () => ipcRenderer.invoke("siren:test"),
  openSirenIgnoreList: () => ipcRenderer.invoke("siren:open-ignore-list"),
  openPlayer: (steamId) => ipcRenderer.invoke("player:open", steamId),
  addPlayer: (input) => ipcRenderer.invoke("player:add", input),
  removePlayer: (steamId) => ipcRenderer.invoke("player:remove", steamId),
  openLeetify: () => ipcRenderer.invoke("leetify:open"),
  openDeveloperPage: () => ipcRenderer.invoke("leetify:developer"),
  openSteamDeveloper: () => ipcRenderer.invoke("steam:open-developer"),
  setSteamApiKey: (key) => ipcRenderer.invoke("steam:set-key", key),
  clearSteamApiKey: () => ipcRenderer.invoke("steam:clear-key"),
  setCsrepEnabled: (on) => ipcRenderer.invoke("csrep:set-enabled", on),
  openCsrepPlayer: (steamId) => ipcRenderer.invoke("csrep:open-player", steamId),
  openCsstPlayer: (steamId) => ipcRenderer.invoke("csst:open-player", steamId),
  verifySite: (host) => ipcRenderer.invoke("site:verify", host),
  checkForUpdates: () => ipcRenderer.invoke("update:check"),
  installUpdate: () => ipcRenderer.invoke("update:install"),
  openReleases: () => ipcRenderer.invoke("update:open-releases"),
  copyText: (text) => ipcRenderer.invoke("clipboard:write", text),
  fitWindow: (pageHeight) => ipcRenderer.invoke("window:fit", pageHeight),
  windowShown: () => ipcRenderer.invoke("window:shown"),
  onWindowShown(listener) {
    const handler = (_e: unknown, shown: boolean) => listener(shown === true);
    ipcRenderer.on("window:shown", handler);
    return () => ipcRenderer.removeListener("window:shown", handler);
  },
};

contextBridge.exposeInMainWorld("cs2clean", bridge);
