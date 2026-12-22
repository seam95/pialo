!macroundef setInstallModePerUser
!macro setInstallModePerUser
  StrCpy $installMode CurrentUser
  SetShellVarContext current
  ReadRegStr $perUserInstallationFolder HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
  ${if} $perUserInstallationFolder != ""
    StrCpy $INSTDIR $perUserInstallationFolder
  ${else}
    StrCpy $INSTDIR "$LocalAppData\Programs\${APP_FILENAME}"
  ${endIf}
  !insertmacro GetDParameter $R0
  ${if} $R0 != ""
    StrCpy $INSTDIR $R0
  ${endIf}
!macroend
