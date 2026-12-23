# Download manager: design

Date: 2026-12-22
Status: approved by the owner on 2026-12-22. Changed the same day at the
owner's request: the app updates itself from its GitHub releases (section
7.12), and the repository is public.
Working name: "Download manager" (real name not chosen yet)

Throughout this document, "decided" marks something the owner said or picked.
"Call" marks a choice made on the owner's behalf that they have seen and not
objected to, or have not yet seen. Calls can be overturned.

## 1. Intent

A free, personal replacement for Internet Download Manager (IDM) and Free
Download Manager (FDM) on the owner's Windows PC.

Why it is being built:

- IDM costs money. The owner likes it mainly for its video capture: a button
  that appears over a video on any page and downloads it.
- FDM is free but sometimes fails to take over a download from the browser.

So the two things that matter most are video capture that works on ordinary
sites, and browser capture that reliably takes over downloads.

## 2. Goals, non-goals, anti-goals

### Goals

1. Faster downloads through several connections per file, with pause and
   resume that survive a restart of the app or the PC.
2. Take over downloads from Chrome, Edge and Brave automatically.
3. Capture video from any site that serves it without DRM, through a button
   over the player and a list in the extension popup, with a choice of
   quality.
4. Manage downloads: list, queue, categories, pause, resume, delete, clear
   finished.
5. Torrents: magnet links and `.torrent` files.
6. Speed limiter, scheduler, shut down when done, automatic folders by file
   type, a file type filter for capture, and a choice of what the window
   does when a download starts. All of these are set in Settings.
7. Look and feel in the style of the owner's reference app (section 6).

### Non-goals

- Other people using it. No installer polish, no store listing for the
  extension. (The app does update itself, section 7.12. Decided: the owner
  asked for it after the first release.)
- Firefox.
- macOS or Linux.
- Downloading DRM-protected video (Netflix, Prime Video, Hotstar and
  similar). It is encrypted, and breaking DRM is illegal. The app says so
  when it meets such a video and does nothing else.
- A download engine written from scratch. Possible later (section 4).
- Site-specific video extractors written by us.

### Anti-goals

These would make it a failure even if everything technically works:

- The browser silently loses a download: capture cancels the browser's copy
  and the app then fails to start its own.
- Capture takes over files the owner wanted the browser to handle, such as
  PDFs they have blocked.
- The app needs regular fiddling to keep working.
- The main window is cluttered. Settings stay in Settings.

## 3. Constraints

- Windows 11, one user, one machine.
- Chromium browsers only: Chrome, Edge, Brave. Manifest V3.
- The extension is loaded unpacked in developer mode. Chrome shows a
  developer-mode warning for unpacked extensions; that is accepted.
- Some downloads cannot be handed to an outside app by any download manager:
  `blob:` and `data:` URLs created by page script, and some downloads that
  come from a form POST. These stay in the browser. This is a known limit,
  not a bug.
- Since `yt-dlp` 2025.11.12, YouTube needs an external JavaScript runtime
  next to `yt-dlp`. Deno is the default and recommended one (Deno 2.3 or
  later). The official `yt-dlp` executables already include the `yt-dlp-ejs`
  component.
- Video sites change often. `yt-dlp` must be easy to update from inside the
  app without updating the app itself.

## 4. Approaches

Three ways of building it were considered.

### A. Wrap proven engines (picked by the owner)

`aria2` does segmented HTTP/HTTPS/FTP downloads, resume, speed limiting and
BitTorrent, and is controlled over JSON-RPC. `yt-dlp` extracts and downloads
video from sites. `ffmpeg` merges separate audio and video streams. The app
itself is the window, the queue, the scheduler, the categories, the capture
filter, the browser extension and the link between browser and app.

Trade-offs: three bundled tools to ship and keep current; less control over
how a file is split; `aria2` allows at most 16 connections per server (per
its manual; the builder confirms against the bundled version); `aria2`
releases are infrequent, though the tool is stable.

### B. Own HTTP engine

Write the segmented downloader ourselves with IDM-style dynamic splitting
(when a segment finishes, split the largest remaining one and reuse the idle
connection). Torrents through a library. `yt-dlp` and `ffmpeg` still needed.

Trade-offs: full control and the best possible splitting; several more weeks
of work; resume edge cases and misbehaving servers become our bugs.

### C. Fork an existing open-source manager

Start from Xtreme Download Manager or similar and modify it.

Dropped: a large unfamiliar codebase to inherit, and the look would not be
the owner's.

### Why A

The goal is a working free tool, not learning how an engine works. Torrents
come with `aria2` at no extra cost. The engine sits behind one interface
(section 7.2), so approach B can replace `aria2` later without touching the
window or the extension.

### App shell (call)

Electron with TypeScript and React. One language across the app, the
extension and the browser link, and the reference look is plain CSS there.
Cost: more memory than a native app, roughly 150 to 250 MB idle. Tauri
(lighter, Rust backend) and C# with WPF were the alternatives. The owner was
offered them and did not choose otherwise.

## 5. What the owner sees and does

### 5.1 Ordinary download

The owner clicks a download link in the browser. The browser's own download
does not appear; the file shows up in the app's list instead and downloads
with several connections. It lands in the folder for its type.

Exceptions:

- The file's type is on the blocked list (for example PDF): the browser
  handles it as if the app did not exist.
- The owner holds `Alt` while clicking: the browser handles that one
  download. (Call.)
- The app is not running: the browser downloads normally. Nothing is lost.
  (Call. The alternative, starting the app automatically, is left out to
  keep behaviour predictable.)
- The URL is `blob:` or `data:`: the browser handles it.

What the window does when a download starts is the owner's choice in
Settings. Decided: the options "minimized" and "minimize to system tray".
Call: a third option "show window", and which one is the default.

- Show window: the app window comes to the front.
- Minimized: the window sits minimized on the taskbar.
- Minimize to system tray: no window and no taskbar button; the download
  runs behind the tray icon. (Default.)

This applies to every download that starts from outside the app window: a
captured download, the video button, a magnet or `.torrent` link. Adding by
hand inside the window leaves the window as it is. In the two quiet modes a
Windows notification says "Download started" with the file name, so a
capture is never silent. (Call.)

The quiet modes never touch a window that is already on screen. "Minimized"
only makes sure there is a taskbar button; "minimize to system tray" leaves
the window wherever it is. (Call.)

A web address given to the app's exe on the command line is added as a
download and counts as started from outside the window. Until the browser
extension exists this is the only outside source. (Call.)

### 5.2 Video

On a page with a video, a small "Download video" button appears over the
player. Clicking it opens a short list of qualities with format and size
where known. Picking one starts the download in the app. The same list is in
the extension's toolbar popup, which also covers players the button cannot
sit on. (Call: button plus popup.)

```
+---------------- video player ----------------+
|                        [Download video  v]   |
|                         1080p  MP4  210 MB   |
|                          720p  MP4  120 MB   |
+----------------------------------------------+
```

Streams delivered as HLS or DASH end up as one MP4 file. (Call.)

On a DRM-protected video the button reads "Protected video, can't download"
and does nothing.

### 5.3 Adding by hand

"Add URL" in the header takes a web address, a magnet link or a `.torrent`
file. Pasting a page address from a video site offers the quality list.

### 5.4 Torrents

Magnet links and `.torrent` files clicked in the browser open in the app.
The app shows the files in the torrent and lets the owner untick the ones
they do not want before starting. (Call.) Seeding stops when the download
completes. (Call: this is a download tool, and stopping keeps it simple.)

## 6. Main window

Decided: the look follows the owner's reference app (see the
screenshot). Decided: speed limit, schedule and shut-down controls live in
Settings, not in the main window.

The reference screenshot is saved next to this document as
`reference-ui.png`, on the owner's computer only: it shows data that is not
for publishing, so it is not in the repository. Take density, icon style and
card layout from it.

Style, read from that screenshot (values approximate; the builder samples
exact ones from the file):

- Soft lavender-blue page background, around `#EEF1FB`.
- White cards with a thin border and rounded corners, around 12 to 14 px.
- One solid blue primary button per screen, around `#2F6BF0`. Every other
  button is white with an outline.
- Small square pastel tiles holding an icon, one colour per meaning.
- Dark navy text, grey supporting text, bold titles. Segoe UI.

Window frame and icon. Asked for by the owner after the first version: a
window frame that fits the look, and an app icon. How each is done is a
call.

- The window does not show the Windows title bar, which is dark on a
  computer set to dark colours and sat badly on the light page. The page
  reaches the top edge of the window. A strip 36 px high along the top, in
  the page's colour, drags the window, and Windows draws only its three
  buttons (minimise, maximise, close) over the right end of the strip, in
  the page's colours. Snapping, the snap layouts on the maximise button and
  double-click to maximise work as in any window. The strip stays light
  above the dimmed backdrop of a dialog, as a title bar would. (Call.)
- The app icon is an original mark: two chevrons running down to a line,
  white on a blue rounded tile. One drawing, `build/icon.svg`, is the source
  of the icon of the installer and the exe, of the window and its taskbar
  button, of the tray and of the notifications. The header tile in the
  window shows the same mark. (Call.)

Layout:

```
+----------------------------------------------------------------------+
| [icon] Download manager                       [+ Add URL] [Settings] |
|        3 active - capture on        (tags: "limit on", "schedule on")|
+----------------------------------------------------------------------+
| [Speed now 12.6 MB/s] [Active 3] [Queued 2] [Done today 14]          |
+-----------+----------------------------------------------------------+
| All    19 | [Resume] [Pause] [Delete]               [Clear finished] |
| Video   6 |----------------------------------------------------------|
| Music   2 | [tile] Conference talk 1080p.mp4                    62%  |
| Documents | 744 MB of 1.2 GB - 8.4 MB/s - 52 s left - 8 connections  |
| Programs  | ======================------------                       |
| Archives  |----------------------------------------------------------|
| Torrents  | [tile] editor-setup-x64.exe                      Queued  |
|           | 85 MB - waiting in queue                                 |
+-----------+----------------------------------------------------------+
```

- Header: app icon and name, a status line, "Add URL" (the one primary
  button), Settings. Small tags appear in the header only while something is
  active: "limit on", "schedule on". (Call.)
- Summary row: four slim tiles. Speed now, active, queued, done today.
- Left: categories with counts. All, Video, Music, Documents, Programs,
  Archives, Torrents. Clicking one filters the list.
- Right: the download list. Each row has a coloured tile by type, the name,
  one line of facts (size, speed, time left, connections or peers), a
  progress bar while running, and a status pill (percentage, Queued, Paused,
  Done, Failed).
- Toolbar over the list: Resume, Pause, Delete act on the selected rows.
  "Clear finished" removes finished rows from the list and leaves the files
  on disk. (Decided: the button. Call: files stay.)
- Delete asks whether to remove the file from disk as well. (Call.)
- Double-clicking a finished row opens the file; a row menu offers "Show in
  folder", "Copy address", "Restart", and for unfinished rows "Download
  later" (section 7.9). (Call.)
- Closing the window keeps the app running in the system tray so capture and
  the schedule keep working. Quit is in the tray menu. (Call.)

## 7. How it is built

### 7.1 Parts

```
Browser (Chrome / Edge / Brave)
  extension (Manifest V3)
     | native messaging (JSON over stdin/stdout)
  native messaging host (tiny relay process started by the browser)
     | local pipe, this machine only
Electron app
  main process: queue, scheduler, store, engine control, tray
  renderer: React window
     | JSON-RPC on 127.0.0.1 with secret     | child processes
  aria2c                                     yt-dlp (+ Deno) -> ffmpeg
```

### 7.2 Engine interface

The main process talks to downloads through one interface with two
implementations: `aria2` jobs and `yt-dlp` jobs. The interface covers:
start, pause, resume, cancel, progress events (bytes done, total, speed,
connections or peers), completion, failure with a reason. Nothing above this
interface knows which engine runs a job. This is what lets an own engine
replace `aria2` later.

### 7.3 aria2

- Started by the app as a child process with RPC enabled, bound to
  `127.0.0.1`, on a free port, with a random secret generated at each start.
- Partly downloaded files resume after a restart: the app re-adds unfinished
  jobs from its own store with the same folder and file name, and `aria2`
  continues from the control file it keeps next to each partial file. The
  store stays the single list of jobs; `aria2`'s session file is not used.
- Connections per download come from Settings (default 8, range 1 to 16).
- The global speed limit is applied live through the RPC.
- Used for: ordinary HTTP/HTTPS/FTP downloads, direct video files found by
  sniffing, magnet links and `.torrent` files.
- Captured downloads carry the browser's cookies, referrer and user agent so
  that downloads behind a login work.

### 7.4 yt-dlp, Deno, ffmpeg

- `yt-dlp` is asked first for any page address the owner wants video from
  (`--dump-single-json`). If it knows the site, its format list becomes the
  quality list.
- If it does not, the media address found by sniffing is used: a direct file
  goes to `aria2`; an HLS or DASH manifest goes to `yt-dlp`, which downloads
  the fragments and has `ffmpeg` merge them into MP4.
- Progress is read from `yt-dlp`'s output with a fixed progress template.
- Arguments are always passed as an argument array, never through a shell
  string.
- Deno sits next to `yt-dlp` for YouTube.
- Direct media files found by sniffing carry the cookies, referrer and user
  agent of the request that revealed them, like ordinary captured downloads.
- By default `yt-dlp` runs without the owner's browser login. (Call.) The
  extension popup has a per-site switch, "Use my login on this site". When
  it is on, the extension exports that site's cookies to a temporary cookie
  file for that one job, and the app deletes the file when the job ends. On
  YouTube the switch carries a warning: automated downloads with a logged-in
  account can get the account flagged.
- Settings has "Update video engine", which runs `yt-dlp`'s self-update. The
  app also checks once a week. (Call.)
- Known limit: the speed limit is given to a `yt-dlp` job when it starts and
  cannot be changed while it runs; it is per job, not shared with `aria2`.

### 7.5 Queue

The app owns the queue for both engines. Settings holds "downloads at the
same time" (default 3). A job is handed to its engine only when it is its
turn. Order is the order added; rows can be moved up and down. (Call.)

### 7.6 Store

SQLite in the app's data folder. One table for downloads (address, file
name, folder, category, size, status, engine, engine job id, added and
finished times, error text, the request headers needed to resume) and one
for settings. The list in the window is read from here, so it is complete
after a restart.

### 7.7 Browser extension

One extension for all three browsers. Manifest V3. A fixed `key` in the
manifest pins the extension ID, because the native messaging host only
accepts named extension IDs and an unpacked extension's ID otherwise depends
on its folder path.

Capturing ordinary downloads:

1. The service worker hears about a new download from the downloads API.
2. It decides whether to capture: app reachable, address is `http`, `https`
   or `ftp`, type not on the blocked list, size not under the minimum (if
   set), `Alt` not held.
3. To capture, it sends the app the address, final address after redirects,
   suggested file name, MIME type, size, referrer, cookies for that address
   and the user agent.
4. The browser's copy keeps downloading while the app tries. The app makes
   its own first request for the file. Only when the server has answered
   that request successfully does the app reply "accepted", and only then
   does the extension cancel and erase the browser's copy.
5. If the app's request fails (an expired or single-use link, a download
   that needs a form POST) or no answer comes within a few seconds, the
   browser's download carries on and the app drops its job. This ordering is
   what prevents a lost download.

When the limit on simultaneous downloads is already reached, the app still
makes that first request, to confirm the address works and to learn the size
and whether ranges are supported, and then puts the job in the queue. If the
address has expired by the time its turn comes, the row says "Link expired"
and offers "Open source page". A new capture of the same file from that page
continues the existing row instead of creating a second one. (Call.)

Finding video:

- The service worker watches response headers (observing only, which
  Manifest V3 allows) and notes, per tab, responses that look like media: a
  video or audio content type, an HLS or DASH manifest type, or a matching
  file ending. Very small responses are ignored so fragments and adverts do
  not flood the list.
- A content script puts the button over `<video>` elements and asks the
  service worker for the tab's media list.
- The content script notices when a page uses encrypted media and switches
  the button to the "protected" message.

The extension's popup shows the tab's media list, whether the app is
connected, and a switch to turn capture off for the current site. (Call:
the per-site switch.) The extension also adds "Download later" to the
right-click menu on links (section 7.9).

### 7.8 Native messaging host

A small relay the browser starts. It passes messages between the extension
and the running app over a local pipe, and reports "app not running" when
there is no app. It is registered for the current user under the registry
keys for Chrome, Edge and Brave. The app writes these keys on first run and
offers "Repair browser link" in Settings.

### 7.9 Scheduler and shut-down

- Schedule: chosen weekdays, a start time and a stop time. Decided: a
  download the owner clicks in the browser or adds by hand always starts
  right away, whether or not the schedule is on. The schedule controls only
  downloads marked "Download later". At the start time those start; at the
  stop time any of them still running pause until the next start time.
  Downloads started by hand are not paused by the stop time.
- A download is marked "Download later" from its row menu in the app, from
  a tick box in the Add URL dialog, or by right-clicking a link in the
  browser and choosing "Download later". (Call: these three ways.) With the
  schedule off, "Download later" items wait until the owner resumes them.
  An item whose address has expired by its start time shows "Link expired"
  as in section 7.7.
- The app must be running for the schedule to act. Settings has "Start with
  Windows", which starts it in the tray. (Call.)
- Shut down when done: when nothing is running and nothing is waiting, a
  60-second countdown with a Cancel button, then Windows shuts down. The option switches itself off
  after it fires. (Call.)
- Details of the above (calls):
  - Resuming a "Download later" item by hand starts it now and takes the
    mark off. Retrying a failed one does the same. Pausing one by hand
    makes it wait for the next start time.
  - Switching the schedule off pauses nothing that is running.
  - A stop time earlier than the start time means the window runs past
    midnight and belongs to the day it starts on.
  - For shut-down, "waiting" includes "Download later" items while the
    schedule is on. The countdown starts only after work has finished while
    the option was on, never when it is switched on with nothing to do.
    Cancel stops the countdown and leaves the option on. New work arriving
    during the countdown also stops it. An address handed over from outside
    the window stops it as soon as it arrives, before the server has been
    asked about the file.

### 7.10 Folders by type

Each category has a list of file endings and a folder. Defaults sit under
the Windows Downloads folder: `Video`, `Music`, `Documents`, `Programs`,
`Archives`, `Torrents`, and `Other` for the rest. The owner can change the
endings and the folders. A file name that already exists gets a number
added, never overwritten. (Call.)

### 7.11 Settings screen

Same card style as the main window. Groups:

- Downloads: connections per download, downloads at the same time, base
  folder, and "When a download starts" (show window, minimized, minimize to
  system tray).
- Speed limit: on/off and the limit.
- Schedule: on/off, weekdays, start and stop time, shut down when done,
  start with Windows.
- Capture: on/off, blocked file types (the owner's file type filter),
  minimum size to capture (off by default), sites where capture is off.
- Folders by type: endings and folder per category.
- Video: preferred quality, "Update video engine".
- Browser link: connection status per browser, "Repair browser link".
- Updates: the installed version, what the last check found, "Update
  automatically" (on by default), "Check now", and "Restart and update"
  when an update is ready.

A group appears in Settings when the part it controls exists. Capture
(other than the blocked file types), Video and Browser link arrive with the
extension and the video work. The blocked file types list is there from the
start, with a line saying that browser capture uses it. (Call.)

Values are checked in the main process before they are saved: connections 1
to 16, downloads at the same time 1 to 10, speed limit a whole number of
KB/s, times as HH:MM, folders as full paths, file endings as letters and
digits, and no ending in two categories. A refused value shows its reason
next to the field. (Call.)

### 7.12 App updates

Decided: the app updates itself from the releases of its GitHub repository,
which is public (decided).

- The standard Electron updater (`electron-updater`) reads the newest
  release, downloads the installer, checks it against the checksum
  published with the release, and installs it.
- With "Update automatically" on: the app checks shortly after it starts
  and every six hours, downloads a new version in the background, and
  installs it when the app quits. It never restarts by itself, so running
  downloads are not interrupted. The header shows "update ready", and
  Settings offers "Restart and update". (Call.)
- With it off: nothing is downloaded or installed without a click. "Check
  now" says whether a newer version exists and offers "Download". (Call.)
- Restarting to update pauses running downloads; they continue after the
  restart, like after any restart.
- An update that is ready is not installed on the quit that follows "Shut
  down when done": its installer would be replacing the app's files while
  Windows closes the session. It is installed the next time the app quits.
  (Call.)
- A copy of the app that was not installed (a development run) has no
  updates, and Settings says so.
- The installer is not code-signed. The updater therefore trusts the
  release's checksum, which means it trusts whoever can publish releases in
  the repository. Keep that account secure.
- Version 0.1.0 has no updater. The first version with one is installed by
  hand.

## 8. Safety

- `aria2`'s RPC listens on `127.0.0.1` only and needs the per-start secret.
- The native messaging host accepts only the pinned extension ID.
- File names come from servers and pages and are not trusted: path
  separators and reserved Windows names are stripped, and the final path
  must stay inside the chosen folder.
- Only `http`, `https`, `ftp` and `magnet` addresses are accepted.
- Cookies passed from the browser are used for that one download and stored
  only as long as needed to resume it. A site's full cookie set is exported
  only for sites where the owner switched on "Use my login on this site",
  and that file is deleted when the job ends.
- The owner is responsible for having the right to download what they
  download. The app does not attempt to defeat DRM.

## 9. When things go wrong

- A download fails: the row shows "Failed" with the reason in plain words
  and a Retry action. Network errors retry automatically a few times first.
- The server does not support ranges: the file downloads on one connection
  and the row says resume is not available.
- The file changed on the server between sessions: the download restarts
  from zero and the row says so.
- `aria2` or `yt-dlp` crashes: the app restarts the engine and resumes its
  jobs. A banner appears only if restarting fails.
- `yt-dlp` cannot handle a site: the row suggests "Update video engine".
- Disk full: running jobs pause and the app says which drive.

## 10. Testing

- Unit tests for the queue, the scheduler's time logic, category matching,
  the capture decision and file name cleaning.
- Integration tests against a local test server that supports ranges, for
  segmented download, pause, resume after restart and the changed-file case.
- The extension is checked by hand against a short list on each of the
  three browsers: plain link, redirect, login-protected file, blocked type,
  `Alt` bypass, app closed, direct video, HLS video, protected video.
- Video capture has no fixed site list (decided: the owner named "not
  specific sites"). It counts as working when it passes on one example of
  each kind (call): YouTube through `yt-dlp`; a page with a plain MP4 file;
  a page with an HLS stream; a page with a DASH stream; a login-protected
  video with "Use my login on this site" switched on; and a DRM-protected
  page, which must show the protected message. The builder picks the pages.

## 11. Suggested order of work

Each step ends with something usable.

1. App shell, `aria2`, main window with the list, Add URL, pause and resume.
2. Extension and native messaging host: capturing ordinary downloads.
3. Video: sniffing, the button, `yt-dlp`, `ffmpeg`.
4. Settings: folders by type, file type filter, speed limit, schedule,
   shut down when done.
5. Torrents.
6. Tray, start with Windows, error handling polish.

Order as built: step 4 came second, straight after step 1, together with
the tray, "Start with Windows" and app updates (7.12), because the schedule
and the "when a download starts" choice need the tray. Steps 2, 3 and 5
follow; what is left of step 6 is error handling polish.

## 12. Left to the builder

- Project layout, state management and component breakdown.
- How the native messaging host is packaged (a small script run by the
  bundled runtime, or a tiny separate executable).
- The local pipe protocol between host and app.
- Exact thresholds for ignoring small media responses.
- Which downloads API event to capture on, as long as the "accepted before
  cancel" ordering in 7.7 holds.
- Exact colours and spacing, sampled from the reference screenshot.
- Confirming against current documentation: the `aria2` version to bundle
  and its connection cap, and the registry key Brave reads for native
  messaging hosts.
