# Download manager

A personal download manager for Windows. It splits each download into several connections to
make it faster, keeps a queue, resumes after a pause or a restart, and sorts finished files into
folders by type.

It has a list with pause, resume and delete, a Settings screen, a speed limit, a schedule for
downloads marked "Download later", a tray icon, and it updates itself from this repository's
releases. With its extension loaded in Chrome, Edge or Brave it takes over the downloads you
start there (see [Browser capture](#browser-capture)). Video capture and torrents come in later
plans. The design is in [download-manager-design.md](download-manager-design.md).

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
| Capture         | Browser capture on or off, the file endings the browser keeps, a smallest size, and the sites where capture is off. See [Browser capture](#browser-capture).                                                |
| Browser link    | Whether Chrome, Edge and Brave are connected, **Repair browser link** and **Show extension folder**.                                                                                                        |
| Folders by type | Which file endings count as Video, Music and so on, and a folder of its own for each kind.                                                                                                                  |
| Updates         | The installed version, **Check now**, and **Update automatically**.                                                                                                                                         |

Notes on the schedule group:

- Only downloads marked "Download later" follow the schedule. Every other download starts right
  away. The schedule works while the app is running, so leave it in the tray.
- A stop time earlier than the start time means the hours run past midnight.
- **Shut down Windows when downloads are done** counts down 60 seconds with a Cancel button, then
  shuts the PC down and switches itself off, so it never fires twice.
- **Start with Windows** starts the app in the tray at sign-in. It works in the installed app.

## Browser capture

With the extension loaded, a download you start in Chrome, Edge or Brave goes to the app: the
browser's own download disappears, and the file shows up in the app's list. The app downloads it
with several connections and with the cookies the browser has for it, so files behind a login
work.

The browser asks the app, and the app says yes only after the server has given it the file and
the download has started, or waits its turn in the queue. Until then the browser's copy keeps
running, so when the app cannot take a download the browser simply carries on. The worst case of
this handover is two copies of a file, never none. From then on the download is the app's: one
that fails later stays in the app's list with the reason, and the browser no longer has it.

### Load the extension

Install the app and start it once. Then, in each browser you use:

1. In the app, open **Settings**, go to **Browser link** and click **Show extension folder**.
   The folder is `%APPDATA%\download-manager\extension`.
2. In the browser, open the Extensions page: `chrome://extensions`, `edge://extensions` or
   `brave://extensions`.
3. Switch on **Developer mode**.
4. Click **Load unpacked** and pick that folder.
5. Back in the app, **Browser link** says **Connected** for that browser. If it says
   **Not connected**, restart the browser. If it says **Not linked**, click
   **Repair browser link**.

The extension's button in the browser's toolbar says whether the app is connected, and has a
switch that turns capture off for the site you are on. A right-click on a link offers
**Download later**, which puts the link in the app for the schedule.

Good to know:

- Switch off the extensions of other download managers, such as IDM or FDM. Two of them taking
  the same download get in each other's way.
- The browser warns about extensions loaded in developer mode. That is expected: the extension is
  not in a store.
- The app refreshes the extension folder each time it starts. The browser takes up a changed
  extension the next time the browser starts.
- Only the installed app writes the link into the registry. A copy run from source with
  `npm run dev` refuses **Repair browser link**.

### What stays with the browser

The browser downloads these itself, as if the app were not there:

- a file whose ending is on the **Blocked file types** list in Settings, for example `pdf`
- a file smaller than the size set under **Leave small files to the browser**
- anything from a site on the **Sites where capture is off** list, and everything while
  **Capture downloads from the browser** is off
- a link you click while holding `Alt`
- everything while the app is not running
- `blob:` and `data:` addresses, which a page makes up itself, and `ftp` addresses
- downloads in a private window
- web pages, as with "Save page as"
- files the browser flags as dangerous
- downloads another extension starts
- a download that is not new, such as one the browser picks up again after its own restart

Some downloads stay with the browser although nothing above applies. The app asks the server for
the file itself before it takes a download, and leaves it to the browser when it does not get the
same file: a link that works only once, a download that needs a form to be sent, a file the
server compresses on the way, or a server that does not answer within a few seconds. The browser
also keeps a download the app cannot start, for example when its folder cannot be made.

### Link expired

A download the app took from a browser is one certain file. The app asks the server again before
every later start of it: when its turn in the queue comes, after a pause, when the schedule
starts it, and after the app was closed. It stops with **Link expired**, and keeps the part it
has, when the answer is not that file any more:

- the server says no, or sends the request round in circles
- the file has another size
- a part is on disk and the server now has another version of the file
- a web page comes in place of the file, which is what a site sends when you are signed out
- the download has cookies and its address now leads to another site, or through one

**Open source page** in the row's menu takes you back to the page the download came from, when
the browser named one. Start the download there again: when the server names the same file (the
same name, size and version), the app carries on with the same row. Otherwise the download gets
a row of its own.

When the server cannot be reached at all, the app asks five times, five seconds apart. After
that the download fails with that reason, and **Retry** asks again.

A download you add in the app yourself follows its address instead: when the file there has
changed, it starts again from zero and the row says so.

### Safety

- A file the app downloads is not checked by the browser's own download protection (Safe
  Browsing in Chrome and Brave, SmartScreen in Edge). Your antivirus still sees it like any
  other file. A file the browser has already flagged stays with the browser.
- A file the app took from a browser carries the same "downloaded from the internet" mark the
  browser would have given it. Windows asks before it runs such a program, and Office opens such
  a document protected. **Unblock** in the file's Properties takes the mark off. A drive that
  cannot hold the mark, such as most memory sticks, gets none, as with a browser. A download you
  add in the app yourself carries no mark.
- The extension reads the cookies the browser has for the address of a download and hands them
  to the app. The app keeps them encrypted while the download is unfinished, drops them when it
  is done, and never shows them in its window. Its own requests send them to the site they were
  given for and to no other, and before every later start it checks that the address still
  leads to that site and nowhere else. One limit remains: the engine that does the downloading
  passes its headers on when a server redirects it. If a site begins to redirect a download to
  another site after the app has checked, or while that download is running, the other site gets
  the cookies too.

### Remove it

Remove the extension on each browser's Extensions page. Uninstalling the app leaves three small
registry entries behind, one per browser. Each only names a file in
`%APPDATA%\download-manager\browser-link`, and none does anything once the app is gone. These
commands remove them:

```powershell
reg delete "HKCU\Software\Google\Chrome\NativeMessagingHosts\com.abhijithkm.download_manager" /f
```

```powershell
reg delete "HKCU\Software\Microsoft\Edge\NativeMessagingHosts\com.abhijithkm.download_manager" /f
```

```powershell
reg delete "HKCU\Software\BraveSoftware\Brave-Browser\NativeMessagingHosts\com.abhijithkm.download_manager" /f
```

### Check it by hand

No test drives a real browser. After loading the extension, and after a change to it, go through
this list once in each browser:

1. Click a plain download link. The browser's download disappears and the file appears in the
   app.
2. Click a link that redirects to the file. The same happens.
3. Sign in to a site and download a file that only signed-in people get. The app downloads it.
4. Add `pdf` under **Blocked file types** and click a link to a PDF. The browser handles it.
5. Hold `Alt` and click a download link. The browser downloads it.
6. Quit the app from the tray and click a download link. The browser downloads it, and the
   extension's button says the app is not running.
7. Start the app again. A few seconds later the extension's button says it is connected. Use its
   switch to turn capture off for the site and click a download link there. The browser
   downloads it, and Settings lists the site under **Sites where capture is off**. Switch it on
   again.
8. Right-click a download link and choose **Download later**. The file appears in the app,
   marked "Download later".
9. Press Ctrl+S on a page ("Save page as"). The browser saves the page.
10. In the app, **Settings** > **Browser link** says **Connected** for this browser.
11. Right-click a zip file or a program the app took from the browser and open **Properties**.
    The General tab says the file came from another computer, and offers **Unblock**.

Once, in any one browser: leave the browser open while the app installs an update (**Restart and
update**). The update goes through, and the extension's button says it is connected again within
a minute of the app coming back. No check here has run a real installer, so this one counts.

The design's list also names three video checks: a direct video, an HLS stream and a protected
video. They wait for video capture.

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
- While an update is being installed, the browsers cannot reach the app: each open browser runs
  a small helper from the app's own files, and the app holds those helpers back until it has
  started again. The extension finds the app again within a minute after that, or with the next
  download.
- Before you run an installer yourself (the Setup file from the releases page, to reinstall or
  to go back a version), close Chrome, Edge and Brave. Otherwise those helpers can make the
  installer say that the app is still running.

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

| What                                 | Where                                                                                                                                                                              |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Finished files                       | Your `Downloads` folder, in `Video`, `Music`, `Documents`, `Programs`, `Archives` or `Other`, unless Settings says otherwise                                                       |
| A download in progress               | The same folder, with an `.aria2` file beside it until it is done                                                                                                                  |
| The list of downloads, settings      | `%APPDATA%\download-manager\downloads.db` (SQLite)                                                                                                                                 |
| A downloaded update, until installed | `%LOCALAPPDATA%\download-manager-updater`                                                                                                                                          |
| The browser extension                | `%APPDATA%\download-manager\extension`, copied there from the app each time it starts                                                                                              |
| The browser link                     | `%APPDATA%\download-manager\browser-link`: the launcher the browsers start, its manifest, `link.json` while the app runs, and a file named `updating` while an update is installed |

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
- `src/shared` holds the types both sides use. `src/shared/capture.ts` is what the app and the
  extension share: the extension's fixed ID, the messages between them and the capture rules.
- `src/extension` is the browser extension (Manifest V3): the decision whether to offer a
  download (`decide.ts`), the offer itself (`capture.ts`), the link to the app (`link.ts`), the
  popup and a small script in each page that notices a click with `Alt` held.
  `npm run build:extension` builds it into `out/extension`; `npm run dev` and `npm run build`
  do that too.
- `src/main/capture` is the app's side of it. The browser starts a small relay
  (`src/main/native-host.ts`, `relay.ts`) through a launcher the app writes and registers
  (`register.ts`). The relay passes messages over a pipe on this computer (`link.ts`), every
  message is checked (`messages.ts`), and `service.ts` answers the offers. A finished file from
  a browser gets its "downloaded from the internet" mark in `src/main/files/internet-mark.ts`.
