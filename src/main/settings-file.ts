// settings.json in the app's data folder, kept free of Electron so the tests can run it (main.ts passes in the real
// OS keychain).
//
// A save starts from what is on disk and only replaces the entries the store owns: an entry it doesn't know (one an
// older build wrote, such as `lastUpdateCheck`) is left as it is.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import type { Settings, SettingsStore } from "./controller";

/** What the file needs from the OS keychain (Electron's safeStorage in the app). */
export interface KeyCrypto {
  isAvailable(): boolean;
  /** Returns the encrypted text as base64. */
  encrypt(plain: string): string;
  decrypt(base64: string): string;
}

/**
 * The entries `save` writes itself. Everything else in the file is left alone. The second group belongs
 * to features that are gone (the CSRep API and FlareSolverr, the overlay window and its hotkeys): it is listed so that the
 * next save drops it (a key stays nowhere).
 */
const OWN_KEYS = new Set([
  "leetifyKey", "leetifyKeyEnc", "steamApiKey", "steamApiKeyEnc", "faceitKey", "faceitKeyEnc",
  "siren", "sirenVolume", "sirenThreshold", "autoOpenFriendsList", "csrepEnabled",

  "csrepApiKey", "csrepApiKeyEnc", "flaresolverrUrl",
  "overlayOpacity", "overlayScale", "autoHideOnLive", "hotkeys", "showOnTab", "overlaySide",
]);

/** The file's entries, or none when it is missing, unreadable or not a JSON object. */
function readRaw(file: string): Record<string, unknown> {
  try {
    const raw: unknown = JSON.parse(readFileSync(file, "utf8"));
    return raw !== null && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function decryptKey(enc: unknown, plain: unknown, keychain: KeyCrypto): string | null {
  if (typeof enc === "string" && enc && keychain.isAvailable()) {
    try {
      return keychain.decrypt(enc);
    } catch {
      // One unreadable keychain entry must not wipe out the remaining settings.
    }
  }
  return typeof plain === "string" && plain ? plain : null;
}

/** The API keys are encrypted with the OS keychain when there is one, and stored as plain text when there isn't. */
export function settingsFileStore(file: string, keychain: KeyCrypto): SettingsStore {
  return {
    load(): Settings {
      if (!existsSync(file)) return {};
      try {
        const raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
        const leetifyKey = decryptKey(raw.leetifyKeyEnc, raw.leetifyKey, keychain);
        const steamApiKey = decryptKey(raw.steamApiKeyEnc, raw.steamApiKey, keychain);
        const faceitKey = decryptKey(raw.faceitKeyEnc, raw.faceitKey, keychain);
        return {
          leetifyKey,
          steamApiKey,
          faceitKey,
          csrepEnabled: typeof raw.csrepEnabled === "boolean" ? raw.csrepEnabled : undefined,
          siren: typeof raw.siren === "boolean" ? raw.siren : undefined,
          sirenVolume: typeof raw.sirenVolume === "number" && Number.isFinite(raw.sirenVolume) ? raw.sirenVolume : undefined,
          sirenThreshold: raw.sirenThreshold === "high" || raw.sirenThreshold === "very_high" ? raw.sirenThreshold : undefined,
          autoOpenFriendsList: typeof raw.autoOpenFriendsList === "boolean" ? raw.autoOpenFriendsList : undefined,
        };
      } catch {
        return {};
      }
    },
    save(s: Settings) {
      const out: Record<string, unknown> = {
        siren: s.siren,
        sirenVolume: s.sirenVolume,
        sirenThreshold: s.sirenThreshold,
        autoOpenFriendsList: s.autoOpenFriendsList,
        csrepEnabled: s.csrepEnabled,
      };
      if (s.leetifyKey && keychain.isAvailable()) out.leetifyKeyEnc = keychain.encrypt(s.leetifyKey);
      else if (s.leetifyKey) out.leetifyKey = s.leetifyKey;
      if (s.steamApiKey && keychain.isAvailable()) out.steamApiKeyEnc = keychain.encrypt(s.steamApiKey);
      else if (s.steamApiKey) out.steamApiKey = s.steamApiKey;
      if (s.faceitKey && keychain.isAvailable()) out.faceitKeyEnc = keychain.encrypt(s.faceitKey);
      else if (s.faceitKey) out.faceitKey = s.faceitKey;
      // What this store doesn't own stays as it was.
      for (const [k, v] of Object.entries(readRaw(file))) if (!OWN_KEYS.has(k)) out[k] = v;
      writeFileSync(file, JSON.stringify(out, null, 2), { encoding: "utf8", mode: 0o600 });
    },
  };
}
