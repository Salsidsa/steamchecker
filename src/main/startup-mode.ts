// How the app comes up: in the tray (the installed app, always), with a notification when the person started it
// themselves and silently when Windows did (autostart passes AUTOSTART_ARG). In development the window opens instead.

/** What Windows' autostart entry passes (the installer's checkbox and Settings write the same entry). */
export const AUTOSTART_ARG = "--minimized";

/** The app's AppUserModelId: names its autostart entry in the registry, and groups its taskbar icon and notifications. */
export const APP_USER_MODEL_ID = "local.steamchecker.overlay";

export function startupMode(argv: readonly string[], isPackaged: boolean): { showWindow: boolean; notify: boolean } {
  if (!isPackaged) return { showWindow: true, notify: false };
  return { showWindow: false, notify: !argv.includes(AUTOSTART_ARG) };
}
