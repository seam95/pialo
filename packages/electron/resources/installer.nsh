# electron-builder inserts this file at the top of the NSIS installer and
# uninstaller scripts. The build.nsis.include option in package.json points
# here.
#
# An executable that declares no DPI awareness is scaled by Windows as a
# bitmap, so the installer and the uninstaller look blurred at a display scale
# factor above 100 percent. NSIS scales its own dialogs when the manifest
# declares DPI awareness.
!define USER_FOLDER_INCLUDE "${__FILEDIR__}\installer-user-folder.nsh"
!define INSTALLER_INCLUDE_DIR "${__FILEDIR__}"

!macro customHeader
  !include "${USER_FOLDER_INCLUDE}"
  ManifestDPIAware true

  !include "getProcessInfo.nsh"
  Var pid

  !ifndef BUILD_UNINSTALLER
    !include "${INSTALLER_INCLUDE_DIR}\installer-swap.nsh"
  !endif
!macroend

!macro customCheckAppRunning
  !ifndef BUILD_UNINSTALLER
    !include "${INSTALLER_INCLUDE_DIR}\installer-swap-templates.nsh"
  !endif
  !insertmacro IS_POWERSHELL_AVAILABLE
  !insertmacro _CHECK_APP_RUNNING
!macroend

!macro customInstall
  RMDir /r "${RETIRED_DIR}"
!macroend

!define RUN_ONCE_KEY "Software\Microsoft\Windows\CurrentVersion\RunOnce"
!define RUN_ONCE_NAME "!${APP_GUID}"

!macro customUnInstall
  DeleteRegValue HKCU "${RUN_ONCE_KEY}" "${RUN_ONCE_NAME}"
!macroend
