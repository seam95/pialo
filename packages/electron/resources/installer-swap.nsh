# Puts an unpacked version in place of the installed one in a single step, so
# an install interrupted at any moment leaves the old version or the new one.

!define STAGED_DIR "$INSTDIR\.update-new"
!define RETIRED_DIR "$INSTDIR\.update-old"

!define ERROR_SHARING_VIOLATION 32
!define ERROR_TRANSACTIONAL_CONFLICT 6800
!define LAST_TRANSACTION_ERROR 6860
!define FILE_SUPPORTS_TRANSACTIONS 0x00200000

Var ownsInstallDir
Var swapTransaction
Var swapError
Var flushStatus

Function abandonInstall
  SetOutPath $TEMP
  RMDir /r "${STAGED_DIR}"
  ${if} ${isForceRun}
  ${andIf} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
    HideWindow
    ${StdUtils.ExecShellAsUser} $0 "$INSTDIR\${APP_EXECUTABLE_FILENAME}" "open" ""
  ${endIf}
  SetErrorLevel 2
  Quit
FunctionEnd

Function flushStagedFile
  System::Call 'kernel32::CreateFileW(w R9, i 0x40000000, i 7, p 0, i 3, i 0, p 0) p .R0'
  ${if} $R0 != -1
    System::Call 'ntdll::NtFlushBuffersFileEx(p R0, i 2, p 0, i 0, p $flushStatus) i .R1'
    System::Call 'kernel32::CloseHandle(p R0)'
  ${endIf}
  Push $R0
FunctionEnd

Function flushStagedVersion
  System::Alloc 16
  Pop $flushStatus
  ${Locate} "${STAGED_DIR}" "/L=F /G=1" "flushStagedFile"
  System::Free $flushStatus
  System::Call 'kernel32::CreateFileW(w "${STAGED_DIR}\${UNINSTALL_FILENAME}", i 0x40000000, i 7, p 0, i 3, i 0, p 0) p .R0'
  System::Call 'kernel32::FlushFileBuffers(p R0)'
  System::Call 'kernel32::CloseHandle(p R0)'
FunctionEnd

Function moveEntries
  StrCpy $swapError 0
  FindFirst $R3 $R4 "$R0\*.*"
  ${doWhile} $R4 != ""
    ${if} $R4 != "."
    ${andIf} $R4 != ".."
    ${andIf} "$R0\$R4" != "${STAGED_DIR}"
    ${andIf} "$R0\$R4" != "${RETIRED_DIR}"
      ${if} $R2 == ""
      ${orIf} ${FileExists} "$R2\$R4"
        ${if} $swapTransaction == 0
          System::Call 'kernel32::MoveFileW(w "$R0\$R4", w "$R1\$R4") i .R5 ?e'
        ${else}
          System::Call 'kernel32::MoveFileTransactedW(w "$R0\$R4", w "$R1\$R4", p 0, p 0, i 0, p $swapTransaction) i .R5 ?e'
        ${endIf}
        Pop $R6
        ${if} $R5 == 0
          StrCpy $swapError $R6
          ${exitDo}
        ${endIf}
      ${endIf}
    ${endIf}
    FindNext $R3 $R4
  ${loop}
  FindClose $R3
FunctionEnd

Function retireOldVersion
  StrCpy $R0 "$INSTDIR"
  StrCpy $R1 "${RETIRED_DIR}"
  ${if} $ownsInstallDir == "1"
    StrCpy $R2 ""
  ${else}
    StrCpy $R2 "${STAGED_DIR}"
  ${endIf}
  Call moveEntries
FunctionEnd

Function placeNewVersion
  StrCpy $R0 "${STAGED_DIR}"
  StrCpy $R1 "$INSTDIR"
  StrCpy $R2 ""
  Call moveEntries
FunctionEnd

Function swapInTransaction
  System::Call 'ktmw32::CreateTransaction(p 0, p 0, i 0, i 0, i 0, i 0, w "${PRODUCT_NAME}") p .R7'
  ${if} $R7 == -1
    StrCpy $swapError ${LAST_TRANSACTION_ERROR}
    Return
  ${endIf}
  StrCpy $swapTransaction $R7
  Call retireOldVersion
  ${if} $swapError == 0
    Call placeNewVersion
  ${endIf}
  ${if} $swapError == 0
    System::Call 'ktmw32::CommitTransaction(p $swapTransaction) i .R5 ?e'
    Pop $R6
    ${if} $R5 == 0
      StrCpy $swapError $R6
    ${endIf}
  ${endIf}
  System::Call 'kernel32::CloseHandle(p $swapTransaction)'
  StrCpy $swapTransaction 0
FunctionEnd

Function swapWithoutTransaction
  StrCpy $swapTransaction 0
  ${if} $ownsInstallDir == "1"
    WriteRegStr HKCU "${RUN_ONCE_KEY}" "${RUN_ONCE_NAME}" '"$EXEPATH" --updated /S'
  ${endIf}
  Call retireOldVersion
  ${if} $swapError == 0
    Call placeNewVersion
    StrCpy $R8 $swapError
    ${if} $swapError != 0
    ${andIf} $ownsInstallDir == "1"
      StrCpy $R0 "$INSTDIR"
      StrCpy $R1 "${STAGED_DIR}"
      StrCpy $R2 ""
      Call moveEntries
    ${endIf}
  ${else}
    StrCpy $R8 $swapError
  ${endIf}
  ${if} $R8 != 0
    StrCpy $R0 "${RETIRED_DIR}"
    StrCpy $R1 "$INSTDIR"
    StrCpy $R2 ""
    Call moveEntries
  ${endIf}
  StrCpy $swapError $R8
  DeleteRegValue HKCU "${RUN_ONCE_KEY}" "${RUN_ONCE_NAME}"
FunctionEnd

Function undoInterruptedSwap
  ReadRegStr $R0 HKCU "${RUN_ONCE_KEY}" "${RUN_ONCE_NAME}"
  ${if} $R0 == ""
    Return
  ${endIf}
  StrCpy $swapTransaction 0
  ${if} ${FileExists} "${RETIRED_DIR}\uninstallerIcon.ico"
    Delete "$INSTDIR\uninstallerIcon.ico"
  ${endIf}
  CreateDirectory "${STAGED_DIR}"
  StrCpy $R0 "$INSTDIR"
  StrCpy $R1 "${STAGED_DIR}"
  StrCpy $R2 "${RETIRED_DIR}"
  Call moveEntries
  ${if} $swapError == 0
    StrCpy $R0 "${RETIRED_DIR}"
    StrCpy $R1 "$INSTDIR"
    StrCpy $R2 ""
    Call moveEntries
  ${endIf}
  ${if} $swapError != 0
    SetErrorLevel 2
    Quit
  ${endIf}
  DeleteRegValue HKCU "${RUN_ONCE_KEY}" "${RUN_ONCE_NAME}"
FunctionEnd

Function swapVersions
  RMDir /r "${RETIRED_DIR}"
  ${if} ${FileExists} "${RETIRED_DIR}\*.*"
    StrCpy $swapError ${ERROR_SHARING_VIOLATION}
    Return
  ${endIf}
  CreateDirectory "${RETIRED_DIR}"

  StrCpy $R6 0
  System::Call 'kernel32::GetVolumePathNameW(w "$INSTDIR", w .R5, i ${NSIS_MAX_STRLEN})'
  System::Call 'kernel32::GetVolumeInformationW(w R5, p 0, i 0, p 0, p 0, *i .R6, p 0, i 0)'
  IntOp $R6 $R6 & ${FILE_SUPPORTS_TRANSACTIONS}
  ${if} $R6 != 0
    Call swapInTransaction
    ${if} $swapError <= ${ERROR_TRANSACTIONAL_CONFLICT}
    ${orIf} $swapError > ${LAST_TRANSACTION_ERROR}
      Return
    ${endIf}
  ${endIf}
  Call swapWithoutTransaction
FunctionEnd
