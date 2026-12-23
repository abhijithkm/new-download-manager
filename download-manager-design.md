# Download manager: design

Date: 2026-12-22
Status: approved by the owner on 2026-12-22. Changed the same day at the
owner's request: the app updates itself from its GitHub releases (section
7.12), and the repository is public. Brought up to date on 2026-12-23 with
browser capture as it was built: sections 5.1, 7.7, 7.8, 7.11, 8, 10 and 12.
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

Exceptions. In each of them the browser handles the download as if the app
did not exist:

- The file's type is on the blocked list (for example PDF).
- The owner holds `Alt` while clicking: the browser handles that one
  download. (Call.) The click counts for a download that follows within five
  seconds.
- The app is not running: the browser downloads normally. Nothing is lost.
  (Call. The alternative, starting the app automatically, is left out to
  keep behaviour predictable.)
- The address is not `http` or `https`: `blob:` and `data:` addresses, which
  a page makes up itself, and `ftp`. (Call: `ftp` stays with the browser.)
- Capture is switched off in Settings, the site is on the list of sites
  where capture is off, or the file is smaller than the smallest size set. A
  file whose size the browser does not know is captured.
- The download is in a private window, was started by another extension, is
  flagged by the browser as dangerous, or is a web page, as with "Save page
  as". (Calls.)
- The download is not new: the browser started it more than 30 seconds
  before it asks the extension about it, as it can for a download it picks
  up again. (Call.)
- The server does not give the app the same file the browser is getting, or
  does not answer in time (section 7.7).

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
capture is never silent. A link sent with "Download later" says "Saved for
later" instead. A link the app cannot take says "Download not added" with
the reason, in every mode. (Calls.)

The quiet modes never touch a window that is already on screen. "Minimized"
only makes sure there is a taskbar button; "minimize to system tray" leaves
the window wherever it is. (Call.)

A web address given to the app's exe on the command line is added as a
download and counts as started from outside the window, like a download the
browser hands over. (Call.)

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
finished times, error text, the request headers needed to resume, and for a
download from a browser: that it is one, the page it came from and the type
of the server's first answer) and one for settings. The list in the window
is read from here, so it is complete after a restart. A database written by
an older version is brought up to date when it is opened: what is missing is
added, and a download in it that has a source page is one from a browser.

### 7.7 Browser extension

One extension for all three browsers. Manifest V3. A fixed `key` in the
manifest pins the extension ID, because the native messaging host only
accepts named extension IDs and an unpacked extension's ID otherwise depends
on its folder path.

Capturing ordinary downloads:

1. The service worker hears about a new download when the browser asks its
   extensions for a file name (`downloads.onDeterminingFilename`). By then
   the browser knows the final address after redirects, the MIME type and
   usually the size, and it holds the download's name back until the
   extension answers.
2. It decides whether to offer the download to the app. The browser keeps
   it when the app is not reachable; when the download is not new (not in
   progress, or started more than 30 seconds ago), is in a private window,
   was started by another extension, is flagged as dangerous or is a web
   page; when `Alt` was held in a click during the last five seconds; and
   when one of the app's rules says so: capture off, an address that is not
   `http` or `https`, a type on the blocked list, a size under the minimum
   (if set), a site where capture is off. The site is that of the page the
   download came from, or the file's own when the browser names no page.
   The app sends its rules to the extension whenever they change, and asks
   them again itself before it takes a download.
3. To offer it, it sends the app the address, the final address after
   redirects, the suggested file name, MIME type, size, referrer, the
   cookies for the final address and the user agent.
4. The browser's copy keeps downloading while the app tries. The app makes
   its own first request for the file, with those cookies, the referrer and
   the user agent. Only when the server has answered that request with the
   file, and the download has started or waits its turn in the queue, does
   the app reply "accepted", and only then does the extension cancel and
   erase the browser's copy. An answer is not the file when its
   size is another than the browser was told, or when it is a page of text
   where the browser was told another type: a server answers "sign in" and
   "link expired" with status 200 too.
5. If the app's request fails (an expired or single-use link, a download
   that needs a form POST), is not answered within 6 seconds or brings
   something else than the file, or if the download cannot be started
   although its turn has come (its folder cannot be made, the engine
   refuses it), the app replies "declined", the browser's
   download carries on and the app keeps no job. If no reply reaches the
   extension within 8 seconds, or the browser cannot cancel its copy any
   more, the extension tells the app that the browser keeps the download,
   and the app drops the job it started, with its partial file. The app
   takes that word for a minute after "accepted". When the app goes away in
   the middle, the browser keeps its copy. When the browser goes away
   before it has heard "accepted", the app drops its job; after "accepted"
   the app keeps the download, because the browser may already have let go
   of its copy. This ordering is what prevents a lost download: two copies
   can happen, none cannot.

The two sides speak version 1 of a small message protocol, and each ignores
a message type it does not know, so an extension and an app of different
ages do not break each other. Everything the browser sends is checked in
the app's main process before it is used (section 8).

When the limit on simultaneous downloads is already reached, the app still
makes that first request, to confirm the address works and to learn the size
and whether ranges are supported, and then puts the job in the queue.

A download the app took from a browser is one certain file, whether or not
the browser named a page for it. The row keeps what tells that file from
another: that it came from a browser, its size, its validator (ETag, else
Last-Modified) and the type of the first answer. Before every start that
does not follow the first request at once (its turn in the queue, a resume,
the schedule's start, "Retry", the app started again) the app asks the
server again, with the row's cookies. The row says "Link expired", keeps the
part it has, and offers "Open source page" when it knows the page, when

- the server refuses the request (a status below 500 other than success, or
  redirects that lead nowhere),
- the size is another than the row knows,
- a part is on disk and the validator is another,
- the answer is a page of text where the first answer was not, which is
  what catches a "sign in" page when no size was ever known, or
- the row carries cookies and a redirect leads to another site, whether the
  file is there or the way comes back. The engine is not started then, so
  it cannot pass the cookies on.

The same goes for what the engine meets while it downloads: a refusal, or a
finished file of another size than the row knows. Nothing of that answer is
kept under the file's name; a part the row had before stays. A server that
cannot be reached, or that answers with a status from 500 on, is asked five
times, five seconds apart; then the row fails with that reason and "Retry"
asks again. (Calls: the five tries. With nothing on disk yet a changed
validator is taken over, because a validator only says whether a part can
be carried on with. A row without cookies may follow its address to another
site.) Known limit: a "Download later" capture whose first answer was itself
a page of text, with no size, cannot be told from a "sign in" page later.

A new capture of the same file from that page continues the existing row
instead of creating a second one. (Call.) "The same file" means: the same
source page, the same size, the same validator (ETag, else Last-Modified)
and the same file name, apart from capitals and the number a taken name is
given. A row whose size or validator is not known is never continued: the
new capture gets a row of its own. Neither is a row the browser named no
page for. A continued row takes the "Download later" mark of the new
capture. (Calls.)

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

The extension's popup shows whether the app is connected and a switch to
turn capture off for the current site. (Call: the per-site switch.) The
tab's media list joins it with the video work. The extension also adds
"Download later" to the right-click menu on links (section 7.9); the entry
can be chosen only while the app is connected.

### 7.8 Native messaging host

A small relay the browser starts. It passes messages between the extension
and the running app over a local pipe, and reports "app not running" when
there is no app.

- It is registered for the current user under three registry keys, one per
  browser:
  `HKCU\Software\Google\Chrome\NativeMessagingHosts\com.abhijithkm.download_manager`,
  `HKCU\Software\Microsoft\Edge\NativeMessagingHosts\com.abhijithkm.download_manager`
  and
  `HKCU\Software\BraveSoftware\Brave-Browser\NativeMessagingHosts\com.abhijithkm.download_manager`.
  Each names the host's manifest, which lets only the pinned extension ID
  in. The installed app writes the three values each time it starts, so an
  app that was moved or updated repairs its link by itself, and "Repair
  browser link" in Settings writes them again on request. A copy that is
  not the installed app with its usual profile (a development run, a copy
  under test) never writes them. Uninstalling the app leaves the three
  values behind; the README says how to remove them.
- The manifest and the launcher it points at are in the folder
  `browser-link` of the app's data folder. The launcher is a batch file
  that starts the app's own exe as plain Node on a relay script inside the
  app, so no second program is shipped. (Call.)
- The browser loads the extension from the folder `extension` of the app's
  data folder. The app copies the extension there from its own files each
  time it starts, because a browser cannot load it from inside the packed
  app, and leaves a file alone that is already the same. Settings has "Show
  extension folder". The browser takes up a changed extension the next time
  it starts. (Call.)
- Each open browser profile that has the extension starts one relay, and
  the relay stays for as long as the browser holds it. The app listens on a
  named pipe. The pipe's name and a token are made new at each start and
  written to `link.json` in the `browser-link` folder, where the relay
  reads them. The relay's first words to the app are that token and the
  extension's origin; whatever else opens the pipe is closed unheard. The
  file goes when the app quits.
- The relay tells the extension whether the app is running. While it is
  not, the relay looks for it every 2 seconds, so an app that is started
  after the browser, or started again, is found without anyone doing
  anything. When the relay itself goes away, the extension starts a new
  one, first after 5 seconds and then with longer waits, up to a minute.
- A relay is the app's own exe, and an installer ends every process of the
  app before it replaces the files. So that no browser brings a relay back
  in the middle of that, the app puts a file named `updating` into the
  `browser-link` folder before it hands over to an installer ("Restart and
  update", or a quit with an update that installs itself). While the file
  is there the launcher starts nothing, which the extension takes for "app
  not running". The app takes the file away when it starts. After "Restart
  and update" the file also goes by itself after a minute if the app still
  runs then: the installer did not start. (Calls: the file and the minute.
  Built from reading the installer's script and never tried against a real
  install. An installer the owner starts by hand gets no such hold; the
  README says to close the browsers first.)
- Messages are framed the way native messaging frames them, on the pipe
  too: a length, then JSON. One message is at most 1 MB.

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
- Capture: "Capture downloads from the browser" (on by default), "Blocked
  file types" (the owner's file type filter), "Leave small files to the
  browser" with "Smaller than (KB)" (off by default), and "Sites where
  capture is off".
- Folders by type: endings and folder per category.
- Video: preferred quality, "Update video engine".
- Browser link: for each of Chrome, Edge and Brave one of "Connected", "Not
  connected" (linked, but the browser is closed or has no extension loaded)
  and "Not linked" (the registry value is missing or names another copy);
  the extension folder; and two buttons, "Repair browser link" and "Show
  extension folder".
- Updates: the installed version, what the last check found, "Update
  automatically" (on by default), "Check now", and "Restart and update"
  when an update is ready.

A group appears in Settings when the part it controls exists. Capture and
Browser link arrived with the extension; Video arrives with the video work.
(Call.)

Values are checked in the main process before they are saved: connections 1
to 16, downloads at the same time 1 to 10, speed limit a whole number of
KB/s, times as HH:MM, folders as full paths, file endings as letters and
digits, no ending in two categories, the smallest size to capture a whole
number of KB from 1 to 1000000, and sites as plain names such as
`example.com`, without `http://` or a path. A refused value shows its
reason next to the field. (Call.)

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
- The native messaging host accepts only the pinned extension ID. The pipe
  between the relay and the app is on this machine only, and the app hears
  nothing from a process that does not open with the token of this start
  and the extension's origin (section 7.8).
- Everything the browser sends is untrusted and is checked in the app's
  main process: the shape and length of a message, addresses (`http` and
  `https` only), and the cookies and the user agent, which are refused when
  they hold a line break or another control character, since that would
  start a header of its own in a request. A message that fails is dropped,
  and an offer that fails is declined.
- File names come from servers and pages and are not trusted: path
  separators and reserved Windows names are stripped, and the final path
  must stay inside the chosen folder.
- Only `http`, `https`, `ftp` and `magnet` addresses are accepted, and from
  the browser only `http` and `https`.
- Cookies passed from the browser are used for that one download. They go
  only to the site the browser gave them for: a request of the app's own
  that a redirect takes to another site carries none, and `aria2` is handed
  only the address the cookies belong to. Before every later start the app
  asks that address again, and does not start `aria2` when a redirect leads
  to another site or through one (section 7.7). They are stored sealed with
  Windows data protection, and only until the download is done. They are
  never sent to the window and never logged. Known limit: `aria2` passes
  its headers on when it is redirected, so an address that begins to
  redirect to another site after the app has asked, or in the middle of a
  download, gets the cookies passed along.
- A file the app downloads is not checked by the browser's own download
  protection. (Known limit.) A download the browser has already flagged
  stays with the browser.
- A finished file that came from a browser gets the mark of a file from the
  internet, as the browser would have given it: the `Zone.Identifier`
  stream with zone 3, the page and the address, without a name and password
  in either. Windows then asks before it runs the file, and Office opens it
  protected. A drive that keeps no such streams gets none. A download added
  by hand in the app carries no mark. (Calls: zone 3 for every address,
  also one on the local network; no mark for downloads added by hand.)
- A site's full cookie set is exported only for sites where the owner
  switched on "Use my login on this site", and that file is deleted when
  the job ends.
- The owner is responsible for having the right to download what they
  download. The app does not attempt to defeat DRM.

## 9. When things go wrong

- A download fails: the row shows "Failed" with the reason in plain words
  and a Retry action. Network errors retry automatically a few times first.
- The server does not support ranges: the file downloads on one connection
  and the row says resume is not available.
- The file changed on the server between sessions: a download added by hand
  restarts from zero and the row says so. A download from a browser stops
  with "Link expired" and keeps its part (section 7.7).
- A download from a browser cannot be started although its turn has come
  (its folder cannot be made, the engine refuses it): the app declines it,
  keeps no row, and the browser carries on with its own copy.
- `aria2` or `yt-dlp` crashes: the app restarts the engine and resumes its
  jobs. A banner appears only if restarting fails.
- `yt-dlp` cannot handle a site: the row suggests "Update video engine".
- Disk full: running jobs pause and the app says which drive.

## 10. Testing

- Unit tests for the queue, the scheduler's time logic, category matching,
  the capture decision and file name cleaning.
- Integration tests against a local test server that supports ranges, for
  segmented download, pause, resume after restart and the changed-file case.
- Unit tests, without a browser and without the registry, for the
  extension's decision, its link to the app and its offers, for the relay,
  the pipe and the registration, and for the app's answers to offers. Two
  things are done for real in these tests: `cmd.exe` runs the launcher the
  browsers start, with a stand-in for the app's exe, and the mark of a file
  from the internet is written to a file and read back.
- No test and no rehearsal runs an installer. An update with a browser open
  is on the README's list of checks by hand.
- No test drives a real browser. The wiring was rehearsed on the built app
  with a script that is not in the repository and plays the browser's part:
  it starts the relay through the launcher, offers downloads from a local
  server, and checks the cookies, the same-file check, a download taken
  back, a changed rule, and the app going away and coming back.
- The extension is checked by hand against a short list on each of the
  three browsers: plain link; a link that redirects; a file behind a login;
  a blocked type; `Alt` held; the app closed; the popup's switch; "Download
  later" from the link's menu; "Save page as" stays in the browser;
  Settings shows "Connected". The README has the list with what to expect.
  Three more checks wait for the video step: direct video, HLS video,
  protected video.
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
and the "when a download starts" choice need the tray. Step 2 came third.
Steps 3 and 5 follow; what is left of step 6 is error handling polish.

## 12. Left to the builder

- Project layout, state management and component breakdown.
- Exact thresholds for ignoring small media responses.
- Exact colours and spacing, sampled from the reference screenshot.
- Confirming against current documentation: the `aria2` version to bundle
  and its connection cap.

Settled while building browser capture:

- How the native messaging host is packaged: a launcher batch file that
  starts the app's own exe as plain Node on a script inside the app
  (section 7.8).
- The local pipe protocol between host and app: a named pipe, a token made
  new at each start, and messages framed as in native messaging, at most
  1 MB each (section 7.8).
- Which downloads API event to capture on:
  `downloads.onDeterminingFilename`, with the "accepted before cancel"
  ordering of section 7.7.
- The registry key for Brave is the one named in section 7.8. That Brave
  reads it is confirmed by the hand list in section 10, not by a test; the
  app writes Chrome's and Edge's keys as well.
