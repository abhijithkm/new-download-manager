# electron-builder takes this file into the installer and the uninstaller by its name.

# While "updating" lies beside the launcher, the launcher starts nothing (register.ts).
!macro holdLauncher FOLDER
  ${if} ${FileExists} "$R8\${FOLDER}\browser-link\host.bat"
    FileOpen $R9 "$R8\${FOLDER}\browser-link\updating" w
    FileClose $R9
  ${endif}
!macroend

# A browser with the extension runs the app's program, and a program that runs cannot be deleted.
# electron-builder's own look for the app is not enough. It overlooks a program that runs only once,
# as with one browser and the app closed: PowerShell 5.1 gives no Count for a single process. And
# what it ends, the browsers start again within seconds.
# So the browsers are held back first, as the app does before an update. Then what they started is
# ended: the launchers that had looked before the file was there, and after them the programs.
# The file stays. An app that is installed again takes it away when it starts.
!macro customUnInit
  ReadEnvStr $R8 APPDATA
  !insertmacro holdLauncher "otter-download-manager"
  !insertmacro holdLauncher "download-manager"
  ${if} $IsPowerShellAvailable == 0
    nsExec::Exec `"$PowerShellPath" -NoProfile -NonInteractive -C "Get-CimInstance -ClassName Win32_Process | ? {$$_.Name -eq 'cmd.exe' -and $$_.CommandLine -like '*download-manager\browser-link\host.bat*' -and $$_.CommandLine.IndexOf($$env:APPDATA, [StringComparison]::OrdinalIgnoreCase) -ge 0} | % { Stop-Process -Id $$_.ProcessId -Force }"`
    Pop $R9
    # Not KILL_PROCESS: it ends the uninstaller too when the installer has to run it from the app's
    # folder. The folder goes by the environment, as its name may hold an apostrophe.
    System::Call 'kernel32::SetEnvironmentVariable(t "DM_APP_FOLDER", t "$INSTDIR")'
    nsExec::Exec `"$PowerShellPath" -NoProfile -NonInteractive -C "Get-CimInstance -ClassName Win32_Process | ? {$$_.Path -and $$_.ProcessId -ne '$pid' -and $$_.Path.StartsWith($$env:DM_APP_FOLDER + '\', [StringComparison]::OrdinalIgnoreCase)} | % { Stop-Process -Id $$_.ProcessId -Force }"`
    Pop $R9
  ${else}
    !insertmacro KILL_PROCESS "${APP_EXECUTABLE_FILENAME}" 1
  ${endif}
  # Windows lets go of the files a moment after the end of a program.
  Sleep 300
  ClearErrors
!macroend
