# Download manager

A personal download manager for Windows. It splits each download into several connections to
make it faster, keeps a queue, resumes after a pause or a restart, and sorts finished files into
folders by type.

This is the core app: add a web address, watch the list, pause, resume and delete. Browser
capture, video capture, settings, torrents and the tray come in later plans. The design is in
[download-manager-design.md](download-manager-design.md).

## What you need

- Windows 10 or 11
- Node.js 22.12 or newer (built and tested with Node.js 26)
- PowerShell 7 (`pwsh`)

## Set up

```powershell
npm install
```

```powershell
pwsh scripts/fetch-tools.ps1
```

The second command downloads aria2, the program that does the downloading, checks it against the
SHA-256 in `scripts/tools.lock.json`, and puts `aria2c.exe` and its licence text in
`resources/bin`. The app opens
without it, but shows "Download engine could not start" and cannot download.

## Run

```powershell
npm run dev
```

Click **Add URL**, paste an address that starts with `http`, `https` or `ftp`, and press Enter.

- Select rows with a click, Ctrl+click or Shift+click, then use **Resume**, **Pause** or
  **Delete**. The arrow keys, Delete and Ctrl+A work too.
- Double-click a finished row to open the file.
- The **...** button on a row, or a right-click, gives Show in folder, Copy address, Restart,
  and Retry on a failed row.
- **Clear finished** removes finished rows from the list. The files stay.

## Test

```powershell
npm test
```

Some tests start the real `aria2c.exe` against a server on this computer. They are skipped when
`resources/bin/aria2c.exe` is missing, so run `fetch-tools.ps1` first to run all of them.

```powershell
npm run typecheck
```

```powershell
npm run lint
```

## Build the installer

```powershell
npm run build:win
```

This makes `dist\download-manager-<version>-setup.exe`. It installs the app for the current
user with `aria2c.exe` inside, so the computer it is installed on needs neither Node.js nor the
set-up steps above. The installer is not signed, so Windows SmartScreen asks before running it.

The packing step stops with "could not open file" when the path of the project folder is longer
than about 170 characters. Move the project to a shorter path, or map the folder above it to a
drive letter with `subst`, run `npm run build` in the real folder, then run
`npx electron-builder --win --publish never` from the mapped one.

The programs by others that the installer carries are listed in
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

## Where things live

| What                   | Where                                                                                        |
| ---------------------- | -------------------------------------------------------------------------------------------- |
| Finished files         | Your `Downloads` folder, in `Video`, `Music`, `Documents`, `Programs`, `Archives` or `Other` |
| A download in progress | The same folder, with an `.aria2` file beside it until it is done                            |
| The list of downloads  | `%APPDATA%\download-manager\downloads.db` (SQLite)                                           |

Nothing is overwritten: a second file with the same name is saved as `name (1).ext`.

## How it is built

- `src/main` is the Electron main process. It owns the database (`store`), the queue
  (`downloads/manager.ts`) and the engine (`engine/aria2`), which starts `aria2c.exe` and talks
  to it on `127.0.0.1` with a secret made new at each start.
- `src/preload` gives the window a small, typed set of calls. The window has no access to Node.
- `src/renderer` is the window, written in React. All colours and sizes are in
  `src/renderer/src/theme.css`.
- `src/shared` holds the types both sides use.
