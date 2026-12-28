# electron-builder takes this file into the installer and the uninstaller by its name.

# While "updating" lies beside the launcher, the launcher starts nothing (register.ts).
!macro holdLauncher FOLDER
  ${if} ${FileExists} "$R8\${FOLDER}\browser-link\host.bat"
    FileOpen $R9 "$R8\${FOLDER}\browser-link\updating" w
    FileClose $R9
  ${endif}
!macroend

# electron-builder declares these itself only while nobody adds to its look for the running app.
!macro customHeader
  !include "getProcessInfo.nsh"
  Var pid
!macroend

# A browser with the extension runs a helper, also while the app is closed. The helper is the app's
# own program, and the files of a program that runs can be neither deleted nor replaced.
# electron-builder's look for the running app is not enough. It overlooks a program that runs only
# once, as with one browser and the app closed: PowerShell 5.1 gives no Count for a single process.
# And it gives up when browsers start their helpers again while it ends them. Then an uninstall
# leaves files behind, and an update stops with "Failed to uninstall old application files".
# So that look, with its question to close the app, is taken only when the app itself runs. After
# it the browsers are held back, as the app does before an update. Then what they started is ended:
# the launchers that had looked before the file was there, and after them the programs.
# The installer does it as well as the uninstaller: the version it replaces may have an uninstaller
# that does not.
# The file stays. The app takes it away when it starts.
!macro customCheckAppRunning
  !insertmacro IS_POWERSHELL_AVAILABLE
  ${GetProcessInfo} 0 $pid $1 $2 $3 $4
  # The folder goes by the environment, as its name may hold an apostrophe.
  System::Call 'kernel32::SetEnvironmentVariable(t "DM_APP_FOLDER", t "$INSTDIR")'
  StrCpy $R9 0
  ${if} $IsPowerShellAvailable == 0
    nsExec::Exec `"$PowerShellPath" -NoProfile -NonInteractive -C "if (Get-CimInstance -ClassName Win32_Process | ? {$$_.Path -and $$_.ProcessId -ne '$pid' -and $$_.Path.StartsWith($$env:DM_APP_FOLDER + '\', [StringComparison]::OrdinalIgnoreCase) -and $$_.CommandLine -notlike '*\native-host.js*'}) { exit 0 } else { exit 1 }"`
    Pop $R9
  ${endif}
  ${if} $R9 != 1
    !insertmacro _CHECK_APP_RUNNING
  ${endif}
  ReadEnvStr $R8 APPDATA
  !insertmacro holdLauncher "otter-download-manager"
  !insertmacro holdLauncher "download-manager"
  ${if} $IsPowerShellAvailable == 0
    nsExec::Exec `"$PowerShellPath" -NoProfile -NonInteractive -C "Get-CimInstance -ClassName Win32_Process | ? {$$_.Name -eq 'cmd.exe' -and $$_.CommandLine -like '*download-manager\browser-link\host.bat*' -and $$_.CommandLine.IndexOf($$env:APPDATA, [StringComparison]::OrdinalIgnoreCase) -ge 0} | % { Stop-Process -Id $$_.ProcessId -Force }"`
    Pop $R9
    # Not KILL_PROCESS: it ends the uninstaller too when the installer has to run it from the app's
    # folder.
    nsExec::Exec `"$PowerShellPath" -NoProfile -NonInteractive -C "Get-CimInstance -ClassName Win32_Process | ? {$$_.Path -and $$_.ProcessId -ne '$pid' -and $$_.Path.StartsWith($$env:DM_APP_FOLDER + '\', [StringComparison]::OrdinalIgnoreCase)} | % { Stop-Process -Id $$_.ProcessId -Force }"`
    Pop $R9
  ${else}
    !insertmacro KILL_PROCESS "${APP_EXECUTABLE_FILENAME}" 1
  ${endif}
  # Windows lets go of the files a moment after the end of a program.
  Sleep 300
  ClearErrors
!macroend
