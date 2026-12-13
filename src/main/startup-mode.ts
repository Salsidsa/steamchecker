// How the app comes up: in the tray (the installed app, always), with a notification when the person started it
// themselves, silently when Windows did (autostart passes AUTOSTART_ARG), and with an "updated" notification when the
// installer of an update started it (UPDATED_ARG). In development the window opens instead.

/** What Windows' autostart entry passes (the installer's checkbox and Settings write the same entry). */
export const AUTOSTART_ARG = "--minimized";

/** What electron-builder's installer passes when it starts the app after installing an update over it. */
export const UPDATED_ARG = "--updated";

/** The app's AppUserModelId: names its autostart entry in the registry, and groups its taskbar icon and notifications. */
export const APP_USER_MODEL_ID = "local.steamchecker.overlay";

export function startupMode(
  argv: readonly string[],
  isPackaged: boolean,
  platform: string = process.platform,
): { showWindow: boolean; notify: boolean; updated: boolean } {
  // Outside Windows a tray icon may not show at all (GNOME without AppIndicator): the window opens.
  if (!isPackaged || platform !== "win32") return { showWindow: true, notify: false, updated: false };
  const updated = argv.includes(UPDATED_ARG);
  return { showWindow: false, notify: !updated && !argv.includes(AUTOSTART_ARG), updated };
}
