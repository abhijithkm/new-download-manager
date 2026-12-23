# Download manager

A personal download manager for Windows. It splits each download into several connections to
make it faster, keeps a queue, resumes after a pause or a restart, and sorts finished files into
folders by type.

It has a list with pause, resume and delete, a Settings screen, a speed limit, a schedule for
downloads marked "Download later", a tray icon, and it updates itself from this repository's
releases. Browser capture, video capture and torrents come in later plans. The design is in
[download-manager-design.md](download-manager-design.md).

## Install

Download `download-manager-<version>-setup.exe` from the
[latest release](https://github.com/abhijithkm/new-download-manager/releases/latest) and run it.
It installs for the current user and needs nothing else on the computer.

The installer is not signed, so Windows SmartScreen asks before running it: choose **More info**,
then **Run anyway**. Each release lists the SHA-256 of its installer, to compare with the file
you downloaded.

Version 0.1.0 cannot update itself. Install 0.2.0 or newer over it once by hand; your list of
downloads is kept. From then on the app updates itself (see [Updates](#updates)).

The rest of this page is for building the app from its source.

## What you need

- Windows 10 or 11
- Node.js 22.13 or newer (built and tested with Node.js 26)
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
- Tick **Download later** in the Add dialog, or pick it from a row's menu, to leave a download to
  the schedule. With the schedule off it waits until you resume it. **Download now** in the same
  menu takes the mark off.
- Closing the window leaves the app running in the tray, so downloads and the schedule carry on.
  Click the tray icon to open the window again; right-click it and choose **Quit** to stop the
  app.
- The installed app takes a web address on its command line:
  `download-manager.exe https://example.com/file.zip`. If the app is already running, the
  download is added to it.

## Settings

The **Settings** button is in the header. A change is saved when you leave the field or press
Enter; tick boxes save at once. A value the app cannot use is refused with the reason under the
field.

| Group           | What it sets                                                                                                                                                                                                |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Downloads       | Connections per download (1 to 16), downloads at the same time (1 to 10), the download folder, and what the window does when a download starts from outside it: show, minimize, or stay in the system tray. |
| Speed limit     | A limit in KB/s for all downloads together.                                                                                                                                                                 |
| Schedule        | The days and hours in which downloads marked "Download later" run, shut down Windows when downloads are done, and start with Windows.                                                                       |
| File types      | File endings that browser capture will leave to the browser. It has no effect until the browser extension exists.                                                                                           |
| Folders by type | Which file endings count as Video, Music and so on, and a folder of its own for each kind.                                                                                                                  |
| Updates         | The installed version, **Check now**, and **Update automatically**.                                                                                                                                         |

Notes on the schedule group:

- Only downloads marked "Download later" follow the schedule. Every other download starts right
  away. The schedule works while the app is running, so leave it in the tray.
- A stop time earlier than the start time means the hours run past midnight.
- **Shut down Windows when downloads are done** counts down 60 seconds with a Cancel button, then
  shuts the PC down and switches itself off, so it never fires twice.
- **Start with Windows** starts the app in the tray at sign-in. It works in the installed app.

## Updates

The installed app updates itself from this repository's releases.

- With **Update automatically** on (the default), it looks 10 seconds after it starts and every
  6 hours after that. A newer version is downloaded in the background and installed when you
  quit the app. The app never restarts by itself. **Restart and update** in Settings installs it
  right away; running downloads pause and continue after the restart.
- With it off, the app does not look by itself. **Check now** in Settings says whether a newer
  version exists. Nothing is downloaded or installed until you click **Download** and then
  **Restart and update**.
- An update that is ready is not installed on the quit that follows "Shut down when done". It
  is installed the next time you quit the app.

The installer is not signed. An update is accepted only when its SHA-512 matches the one in the
release's `latest.yml`, so the safety of an update rests on who can publish releases in this
repository. Updates do not work when the app is run from source with `npm run dev`.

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

This makes three files in `dist`:

- `download-manager-<version>-setup.exe`, the installer. It installs the app for the current
  user with `aria2c.exe` inside, so the computer it is installed on needs neither Node.js nor
  the set-up steps above. It is not signed, so Windows SmartScreen asks before running it.
- `download-manager-<version>-setup.exe.blockmap`, which lets an update download only the parts
  that changed.
- `latest.yml`, which names the version and the SHA-512 of the installer. The app reads it to
  find out whether a newer version exists.

The packing step stops with "could not open file" when the path of the project folder is longer
than about 170 characters. Move the project to a shorter path, or map the folder above it to a
drive letter with `subst`, run `npm run build` in the real folder, then run
`npx electron-builder --win --publish never` from the mapped one.

The icon of the app, the installer, the tray and the notifications is drawn from one file,
`build/icon.svg`. After changing it, run `npm run icon`. That writes `build/icon.png` and
`resources/icon.png`, which are kept in the repository, so a build does not need this step.

The programs by others that the installer carries are listed in
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

## Make a release

Installed apps update from the newest release of this repository, so a release is what ships a
new version.

1. Raise `version` in `package.json` (and the two matching lines at the top of
   `package-lock.json`), commit and push.
2. Build the installer as above.
3. Make the release. The tag is the version with a `v` in front, and all three files go in:

   ```powershell
   gh release create v0.2.0 dist/download-manager-0.2.0-setup.exe dist/download-manager-0.2.0-setup.exe.blockmap dist/latest.yml --title "Download manager 0.2.0" --notes "What changed"
   ```

A release without `latest.yml` is invisible to installed apps. A draft or a pre-release is not
offered to them either. The repository has to be public: the app reads the releases without
signing in.

## Where things live

| What                                 | Where                                                                                                                        |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| Finished files                       | Your `Downloads` folder, in `Video`, `Music`, `Documents`, `Programs`, `Archives` or `Other`, unless Settings says otherwise |
| A download in progress               | The same folder, with an `.aria2` file beside it until it is done                                                            |
| The list of downloads, settings      | `%APPDATA%\download-manager\downloads.db` (SQLite)                                                                           |
| A downloaded update, until installed | `%LOCALAPPDATA%\download-manager-updater`                                                                                    |

Nothing is overwritten: a second file with the same name is saved as `name (1).ext`.

## How it is built

- `src/main` is the Electron main process. It owns the database (`store`), the queue
  (`downloads/manager.ts`) and the engine (`engine/aria2`), which starts `aria2c.exe` and talks
  to it on `127.0.0.1` with a secret made new at each start. Settings are checked there
  (`settings`), and so are the schedule and the shut-down countdown (`schedule`), the updater
  (`updates`, on top of `electron-updater`) and the tray, notifications and command line
  (`index.ts`, `shell`).
- `src/preload` gives the window a small, typed set of calls. The window has no access to Node.
- `src/renderer` is the window, written in React. All colours and sizes are in
  `src/renderer/src/theme.css`. The window has no Windows title bar: a strip at the top of the
  page drags it, and Windows draws its three buttons over that strip. The main process holds the
  strip's height and colours in `src/main/shell/chrome.ts`, and a test keeps the two in step.
- `src/shared` holds the types both sides use.
