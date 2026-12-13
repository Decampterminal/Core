Unicode true
RequestExecutionLevel user
!include MUI2.nsh
!include x64.nsh
Name "decapm"
OutFile "${SETUP}"
!ifdef SIGNED_BUILD
  ; NSIS embeds the uninstaller in the setup file. Abort if its publisher
  ; signature or timestamp cannot be applied and validated before embedding.
  !uninstfinalize 'powershell.exe -NoProfile -NonInteractive -File "publisher.ps1" -Mode Sign -Path "%1"' = 0
!endif
InstallDir "$LOCALAPPDATA\Programs\decapm"
SetCompressor /SOLID zlib
Icon "${ICON}"
UninstallIcon "${ICON}"
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "decapm"
VIAddVersionKey "FileDescription" "decapm Setup"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "decapm"
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\decapm"
!define MUI_ICON "${ICON}"
!define MUI_UNICON "${ICON}"
!define MUI_FINISHPAGE_RUN "$INSTDIR\decapm.exe"
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "decapm requires 64-bit Windows."
    Abort
  ${EndIf}
FunctionEnd

Section "Install"
  SetShellVarContext current
  SetOutPath "$INSTDIR"
  !ifdef NSIS_WIN32_MAKENSIS
  File /r "${PAYLOAD}\*"
  !else
  File /r "${PAYLOAD}/*"
  !endif
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\decapm.lnk" "$INSTDIR\decapm.exe"
  CreateShortcut "$DESKTOP\decapm.lnk" "$INSTDIR\decapm.exe"
  WriteRegStr HKCU "${KEY}" "DisplayName" "decapm"
  WriteRegStr HKCU "${KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${KEY}" "DisplayIcon" "$INSTDIR\decapm.exe"
  WriteRegStr HKCU "${KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "${KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${KEY}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  Delete "$SMPROGRAMS\decapm.lnk"
  Delete "$DESKTOP\decapm.lnk"
  DeleteRegKey HKCU "${KEY}"
  !include "${REMOVEFILES}"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
