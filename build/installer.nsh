# electron-builder takes this file into the installer and the uninstaller by its name.

# While "updating" lies beside the launcher, the launcher starts nothing (register.ts).
!macro holdLauncher FOLDER
  ${if} ${FileExists} "$R8\${FOLDER}\browser-link\host.bat"
    FileOpen $R9 "$R8\${FOLDER}\browser-link\updating" w
    FileClose $R9
  ${endif}
!macroend

# A browser with the extension starts the app's program again within seconds of its end. The
# uninstaller has just ended it, and a program that runs again cannot be deleted. So the browsers
# are held back first, as the app does before an update. Then what they started in the meantime is
# ended: the launchers that had looked before the file was there, and after them the program.
# The file stays. An app that is installed again takes it away when it starts.
!macro customUnInit
  ReadEnvStr $R8 APPDATA
  !insertmacro holdLauncher "otter-download-manager"
  !insertmacro holdLauncher "download-manager"
  ${if} $IsPowerShellAvailable == 0
    nsExec::Exec `"$PowerShellPath" -NoProfile -NonInteractive -C "Get-CimInstance -ClassName Win32_Process | ? {$$_.Name -eq 'cmd.exe' -and $$_.CommandLine -like '*download-manager\browser-link\host.bat*' -and $$_.CommandLine.IndexOf($$env:APPDATA, [StringComparison]::OrdinalIgnoreCase) -ge 0} | % { Stop-Process -Id $$_.ProcessId -Force }"`
    Pop $R9
  ${endif}
  !insertmacro KILL_PROCESS "${APP_EXECUTABLE_FILENAME}" 1
  # Windows lets go of the files a moment after the end of a program.
  Sleep 300
  ClearErrors
!macroend
