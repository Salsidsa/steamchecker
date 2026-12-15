import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { settingsFileStore, type KeyCrypto } from "../src/main/settings-file";

/** A keychain that "encrypts" by wrapping the text, so a test can tell encrypted from plain. */
function keychain(available = true): KeyCrypto {
  return {
    isAvailable: () => available,
    encrypt: (plain) => Buffer.from(`enc:${plain}`).toString("base64"),
    decrypt: (base64) => Buffer.from(base64, "base64").toString().replace(/^enc:/, ""),
  };
}

let dir: string;
let file: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "cs2clean-settings-"));
  file = join(dir, "settings.json");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const onDisk = () => JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;

describe("settings file: save and load", () => {
  it("loads nothing when there is no file yet", () => {
    expect(settingsFileStore(file, keychain()).load()).toEqual({});
  });

  it("keeps the FACEIT key across a restart, encrypted on disk", () => {
    settingsFileStore(file, keychain()).save({ faceitKey: "F-key" });
    expect(onDisk().faceitKeyEnc).toBe(Buffer.from("enc:F-key").toString("base64"));
    expect(onDisk()).not.toHaveProperty("faceitKey");
    expect(settingsFileStore(file, keychain()).load().faceitKey).toBe("F-key");
  });

  it("keeps the FACEIT key as plain text where there is no keychain", () => {
    settingsFileStore(file, keychain(false)).save({ faceitKey: "F-key" });
    expect(onDisk().faceitKey).toBe("F-key");
    expect(settingsFileStore(file, keychain(false)).load().faceitKey).toBe("F-key");
  });

  it("forgets a removed FACEIT key", () => {
    const store = settingsFileStore(file, keychain());
    store.save({ faceitKey: "F-key" });
    store.save({ faceitKey: null });
    expect(onDisk()).not.toHaveProperty("faceitKeyEnc");
    expect(store.load().faceitKey).toBeNull();
  });

  it("round-trips the keys, siren and friends-list setting", () => {
    const store = settingsFileStore(file, keychain());
    store.save({ leetifyKey: "L-key", steamApiKey: "S-key", siren: false, autoOpenFriendsList: false });
    expect(store.load()).toEqual({ leetifyKey: "L-key", steamApiKey: "S-key", faceitKey: null, siren: false, autoOpenFriendsList: false });
  });

  it("keeps the keys encrypted on disk when the keychain is available", () => {
    settingsFileStore(file, keychain()).save({ leetifyKey: "L-key", steamApiKey: "S-key" });
    const raw = onDisk();
    expect(raw.leetifyKeyEnc).toBeTypeOf("string");
    expect(raw.steamApiKeyEnc).toBeTypeOf("string");
    expect(raw).not.toHaveProperty("leetifyKey");
    expect(raw).not.toHaveProperty("steamApiKey");
    expect(readFileSync(file, "utf8")).not.toContain("L-key");
  });

  it("stores the keys as plain text when there is no keychain, and reads them back", () => {
    const store = settingsFileStore(file, keychain(false));
    store.save({ leetifyKey: "L-key", steamApiKey: "S-key" });
    expect(onDisk()).toMatchObject({ leetifyKey: "L-key", steamApiKey: "S-key" });
    expect(store.load()).toMatchObject({ leetifyKey: "L-key", steamApiKey: "S-key" });
  });

  it("replaces a plain-text key with an encrypted one once a keychain is there", () => {
    writeFileSync(file, JSON.stringify({ leetifyKey: "old-plain" }));
    settingsFileStore(file, keychain()).save({ leetifyKey: "old-plain" });
    expect(onDisk()).not.toHaveProperty("leetifyKey");
    expect(onDisk()).toHaveProperty("leetifyKeyEnc");
  });

  it("removes a key from the file when it is cleared", () => {
    const store = settingsFileStore(file, keychain());
    store.save({ leetifyKey: "L-key", steamApiKey: "S-key" });
    store.save({ leetifyKey: null, steamApiKey: null });
    const raw = onDisk();
    for (const k of ["leetifyKey", "leetifyKeyEnc", "steamApiKey", "steamApiKeyEnc"]) expect(raw).not.toHaveProperty(k);
    expect(store.load()).toMatchObject({ leetifyKey: null, steamApiKey: null });
  });

  it("starts over when the file is not valid JSON", () => {
    writeFileSync(file, "{ not json");
    const store = settingsFileStore(file, keychain());
    expect(store.load()).toEqual({});
    store.save({ siren: true });
    expect(store.load()).toMatchObject({ siren: true });
  });
});

describe("settings file: what a save leaves alone", () => {
  it("keeps what an older build wrote, such as the time of its last update check", () => {
    writeFileSync(file, JSON.stringify({ lastUpdateCheck: 1_700_000_000_000 }));
    settingsFileStore(file, keychain()).save({ siren: false, leetifyKey: "L-key" });
    expect(onDisk()).toMatchObject({ siren: false, lastUpdateCheck: 1_700_000_000_000 });
  });

  it("drops the CSRep API key and the FlareSolverr address an older build saved (those features are gone)", () => {
    writeFileSync(file, JSON.stringify({ csrepApiKey: "c-key", csrepApiKeyEnc: "enc", flaresolverrUrl: "http://localhost:8191/v1", siren: true }));
    settingsFileStore(file, keychain()).save({ siren: false });
    const disk = onDisk();
    expect(disk).toMatchObject({ siren: false });
    expect(disk).not.toHaveProperty("csrepApiKey");
    expect(disk).not.toHaveProperty("csrepApiKeyEnc");
    expect(disk).not.toHaveProperty("flaresolverrUrl");
  });

  it("drops what the overlay window saved (it is gone, with its hotkeys)", () => {
    const overlay = { overlayOpacity: 0.8, overlayScale: 1.1, autoHideOnLive: false, hotkeys: { cycle: "F9" }, showOnTab: true, overlaySide: "left" };
    writeFileSync(file, JSON.stringify({ ...overlay, siren: true, sirenVolume: 0.4 }));
    const store = settingsFileStore(file, keychain());
    expect(store.load()).toMatchObject({ siren: true, sirenVolume: 0.4 }); // an old file still loads
    store.save(store.load());
    for (const k of Object.keys(overlay)) expect(onDisk()).not.toHaveProperty(k);
    expect(onDisk()).toMatchObject({ siren: true, sirenVolume: 0.4 });
  });

  it("keeps entries it doesn't know, such as ones a newer version wrote", () => {
    writeFileSync(file, JSON.stringify({ siren: true, somethingNew: { a: 1 } }));
    settingsFileStore(file, keychain()).save({ siren: false });
    expect(onDisk()).toMatchObject({ siren: false, somethingNew: { a: 1 } });
  });

  it("changes its own entries even when the file has older values for them", () => {
    writeFileSync(file, JSON.stringify({ siren: true, sirenVolume: 0.9, lastUpdateCheck: 5 }));
    settingsFileStore(file, keychain()).save({ siren: false, sirenVolume: 0.1 });
    expect(onDisk()).toMatchObject({ siren: false, sirenVolume: 0.1, lastUpdateCheck: 5 });
  });

  it("saves and loads the siren's settings", () => {
    const store = settingsFileStore(file, keychain());
    store.save({
      siren: true,
      sirenVolume: 0.45,
      sirenThreshold: "very_high",
    });
    expect(store.load()).toMatchObject({
      siren: true,
      sirenVolume: 0.45,
      sirenThreshold: "very_high",
    });
  });

  it("ignores invalid siren settings on load", () => {
    writeFileSync(file, JSON.stringify({
      sirenVolume: "loud",
      sirenThreshold: "invalid",
    }));
    const loaded = settingsFileStore(file, keychain()).load();
    expect(loaded.sirenVolume).toBeUndefined();
    expect(loaded.sirenThreshold).toBeUndefined();
  });
});
