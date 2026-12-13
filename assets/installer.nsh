;; SteamChecker installer additions (electron-builder includes this file).
;; The finish page gets a "start with Windows" checkbox next to "run SteamChecker". It writes the same autostart entry as
;; the app's own setting (Settings > "Запускать вместе с Windows"): HKCU Run, named after the app's AppUserModelId
;; (src/main/startup-mode.ts), "<exe>" --minimized, so the app starts in the tray without a notification.

!define SC_AUTOSTART_KEY "Software\Microsoft\Windows\CurrentVersion\Run"
!define SC_AUTOSTART_NAME "local.steamchecker.overlay"

!macro customFinishPage
  Function StartApp
    ${if} ${isUpdated}
      StrCpy $1 "--updated"
    ${else}
      StrCpy $1 ""
    ${endif}
    ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" "$1"
  FunctionEnd

  Function EnableAutostart
    WriteRegStr HKCU "${SC_AUTOSTART_KEY}" "${SC_AUTOSTART_NAME}" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --minimized'
  FunctionEnd

  !define MUI_FINISHPAGE_RUN
  !define MUI_FINISHPAGE_RUN_TEXT "Запустить SteamChecker"
  !define MUI_FINISHPAGE_RUN_FUNCTION "StartApp"
  !define MUI_FINISHPAGE_SHOWREADME
  !define MUI_FINISHPAGE_SHOWREADME_TEXT "Запускать вместе с Windows (в трее)"
  !define MUI_FINISHPAGE_SHOWREADME_FUNCTION "EnableAutostart"
  !insertmacro MUI_PAGE_FINISH
!macroend

!macro customInstall
  ; A fresh install: the finish page's checkbox decides. An update (silent ones included) keeps the person's choice,
  ; made in Settings or at the first install; ticking the checkbox writes it again either way.
  ${ifNot} ${isUpdated}
    DeleteRegValue HKCU "${SC_AUTOSTART_KEY}" "${SC_AUTOSTART_NAME}"
  ${endIf}
!macroend

!macro customUnInstall
  ; An update runs the old uninstaller first: the entry stays. Only a real uninstall removes it.
  ${ifNot} ${isUpdated}
    DeleteRegValue HKCU "${SC_AUTOSTART_KEY}" "${SC_AUTOSTART_NAME}"
  ${endIf}
!macroend
