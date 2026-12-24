# Download manager: design

Date: 2026-12-22
Status: approved by the owner on 2026-12-22. Changed the same day at the
owner's request: the app updates itself from its GitHub releases (section
7.12), and the repository is public. Brought up to date on 2026-12-23 with
browser capture as it was built: sections 5.1, 7.7, 7.8, 7.11, 8, 10 and 12.
Brought up to date again on 2026-12-23, and on 2026-12-24 after the final
review, with the app's half of video, a video downloaded from an address
pasted into Add URL: sections 2, 5.2, 5.3, 7.2, 7.4, 7.6, 7.7, 7.9, 7.11, 8,
9, 10, 11 and 12. Brought up to date on 2026-12-24 with the browser's half
of video, the button over the player and the login switch: sections 5.2,
7.4, 7.7, 8, 9, 10, 11 and 12.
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
  when it recognises such a video (section 5.3) and does nothing else.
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

As built (calls):

- The button shows while the pointer is over a `<video>` that has loaded, is
  at least 200 by 120 on the screen, is not kept invisible by the page and
  does not show a camera or a call. It goes 800 ms after the pointer has
  left. It shows only while the app runs and has video, and while capture is
  on, in Settings and for the site: the popup's switch is also the way to be
  rid of the button on a site where it is in the way.
- The button never lies over a control of the page. It takes the first free
  one of four places: 8 px inside the player's top right corner, the top
  left corner, the right edge at a third of the player's height, the left
  edge at a third. A place is free when all of it is in the window and no
  link, button, field or small frame of the page is there. A click sheet
  does not count: what holds the player, lies over more than half of it, or
  is a link or button that takes the clicks at three or more of nine points
  spread over it. A frame is a sheet only when it lies over more than half.
  When no place is free there is no button. While its list is open the
  button stays where it is.
- The button never comes up under the pointer or within 8 px of it, because
  the click on its way there is for something else. Such a place counts as
  taken until the button stands there.
- The worker is told of a player also when the page keeps it invisible, so
  that the popup's search knows its frame.
- A click opens the list under the button, with "Looking for video…" until
  the app has answered. It has up to three kinds of row: the qualities, as
  in section 5.3; "This player's file", when the clicked player plays one
  plain file; and at most four files in all that the tab has loaded, by
  name, the largest first. The player's own file is the first row and the
  one chosen first, unless `yt-dlp` knows the page's site by name: then the
  qualities come first, and the chosen one follows "Preferred quality".
- A click on a row starts the download. The list says "Starting…", then
  "Download started", and closes after 1.5 seconds; a refusal stays, with
  its reason. A list can be picked from for 10 minutes, and gives one
  download.
- The popup has a button "Find video on this page". It makes the same list
  for the whole tab, without "This player's file", and works with capture
  off too. It covers what the button cannot: a player in full screen, in a
  `<dialog>` the page opened as modal, in a page's own shadow root, on a
  page that has rewritten its document, a small player, one with controls of
  the page at all four places, and a video the page keeps invisible.
- When there is nothing to pick, the list says why: "No video found on this
  page", "Protected video, can't download", "Live streams are not
  supported", "This video needs a login", "This page has several videos.
  Open the one you want on its own page and press the button there.", or
  another reason of section 9. When the app goes away meanwhile it says
  "Download Manager is not running", and without an answer for 90 seconds,
  or 20 after a pick, "Download Manager did not answer". A pick without an
  answer may still have started its download.
- Three of the reasons come with a hint. After "No video found on this
  page" the button's list adds "Reload the page and try again.": after a
  reload of the extension, or after going back to a page, the worker has no
  notes about it. After the words of the several videos it adds
  `"Find video on this page" in the extension's popup lists what it finds here.`
  After "This video needs a login" the hint names the switch, unless it is
  on for that site already:
  `Switch on "Use my login on this site" in the extension's popup and try again.`,
  or for a player of another site inside the page
  `Open <site> in a tab, switch on "Use my login on this site" in the extension's popup there, and try again.`
- The popup has the switch "Use my login on this site" (section 7.4). On
  YouTube a line under it warns that YouTube can flag an account that is
  used for downloads like this.
- A download from the list is announced like any other from outside the
  window (section 5.1).

### 5.3 Adding by hand

"Add URL" in the header takes a web address, a magnet link or a `.torrent`
file. Pasting a page address from a video site offers the quality list.

As built (calls):

- What counts as a page. The app makes its own first request for an
  `http` or `https` address, as for any download. `yt-dlp` is asked about
  the address only when the first answer counts as a page or a stream: its
  type says a web page (`text/html`,
  `application/xhtml+xml`) or a list of streams (an HLS or a DASH type), or
  the address asked, or the address the answer finally came from, ends in
  `.m3u8` or `.mpd`. An address the server keeps back (a status below 500
  other than success, for example 403 for a program that is not a browser)
  is asked about too, because `yt-dlp` may get through where a plain request
  does not. When it offers no video there, the add fails with `yt-dlp`'s
  reason if that is a definite one (a protected video, a live stream, a
  video that needs a login), and with the server's answer, such as "Server
  answered 403", otherwise. Every other answer is a plain file for `aria2`,
  as before.
- While the app asks, the dialog says "Checking the address…". A page with
  a video turns the dialog to its second step, under the same heading: the
  video's title, a group of radio buttons named "Quality" with one row per
  quality (for example `1080p60 · MP4 · 58 MB`, or `· about 5.0 MB` for the
  site's estimate), the "Download later" tick box as before, and the
  buttons "Back" and "Download" (the strong one). The row chosen first, which
  holds the keyboard, follows "Preferred quality" (section 7.11). "Back"
  returns to the address. While an address is checked or a quality is added,
  "Add", "Back" and "Download" look switched off and do nothing, but stay
  where the keyboard can reach them, so the focus stays in the dialog and
  Escape closes it. After a refusal the focus goes to the address field, or
  at the second step to the chosen quality.
- A page without video is not added: the dialog says "No video found on
  this page". (Before, the page itself would have been saved as an `.html`
  file.) A protected video, a live stream and a video that needs a login
  are refused with their reasons (section 9), also when the server had kept
  the app's own request back, and add nothing either. A video counts as
  protected when `yt-dlp` says so. A protected service it does not know,
  such as Netflix, gives "No video found on this page" or the server's
  answer.
- An offer is kept in the main process for 30 minutes, the newest 20, and
  the same address asked again within 5 minutes gets the offer it got, with
  the row chosen first worked out anew from "Preferred quality" as it is
  then. The window sends back only the offer's number and the chosen
  quality, never a file name or an address. A choice from an offer that is
  gone is answered with "That list is out of date. Add the address again."
- A web address given to the exe (section 5.1) that turns out to be a page
  with a video is added in the quality chosen first, without asking.
- The video engine comes up beside the rest of the app and needs a few
  seconds. A question about an address that arrives before that waits until
  that start has ended; the wait has no limit of its own. When the engine is
  down then, the question starts it again first (section 7.4). Only when it
  stays down is the address answered with "Video engine could not start" and
  not added.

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

What it gained with the `yt-dlp` engine (calls):

- A job carries `videoFormat`, the chosen quality in the video engine's own
  words (for example `137+140`, picture and sound), and `null` for a plain
  file.
- `hasLeftovers(file)` says whether an unfinished job for a file left
  something on disk to carry on from, and `discard(file)` removes it, never
  the file itself: for `aria2` its control file, for a video its work
  folder (section 7.4). The download manager asks the row's engine where it
  used to look for `aria2`'s control file itself: whether to carry on,
  restarting, removing a row, and whether a file name is taken.
- The "done" event may carry the finished file's size, when it is not what
  was counted on the way: for a video, its size on disk.
- The download manager holds one engine per kind and gives each row to its
  own. Each engine has its own status and its own listener: a queued row
  starts only while its own engine is ready, and is passed over otherwise
  while the rows behind it still start. One engine going down or restarting
  touches only its own rows. An event reaches only rows of the engine it
  came from, so the two engines may use the same job ids. The speed limit
  goes to both engines.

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
- Direct media files found by sniffing carry the cookies the browser has for
  their address, the page as referrer and the browser's user agent, like
  ordinary captured downloads (below).
- By default `yt-dlp` runs without the owner's browser login. (Call.) The
  extension popup has a per-site switch, "Use my login on this site". When
  it is on, the extension sends that site's cookies with every question
  about a tab, and the app gives them to `yt-dlp` in a temporary cookie file
  (below). On YouTube the switch carries a warning: automated downloads with
  a logged-in account can get the account flagged.
- Settings has "Update video engine", which runs `yt-dlp`'s self-update. The
  app also checks once a week. (Call.)
- Known limit: the speed limit is given to a `yt-dlp` job when it starts and
  cannot be changed while it runs; it is per job, not shared with `aria2`.
  While it is on, a stream is fetched one piece at a time (below), so over
  one connection, and from a slow server it may stay below the limit.

As built for a question from a browser's tab (calls):

- Who is asked: the page, and for a player inside a frame the frame's
  address before it, and two streams of the tab, all at once. The clicked
  player's own stream comes first, then those of its frame, then the
  others; in each group those seen after the latest change of the address
  (section 7.7) come first, and then the order in which they were first
  seen counts. When the engine is not up yet, or is down, the app waits for
  its start before the first question of a list.
- Whose answer counts. One video from a site `yt-dlp` knows by name gives
  the qualities; else the clicked player's own stream; else the first that
  has video, in the order above and not by speed. When the clicked player's
  own stream is live, protected or needs a login, only such a site's answer
  still counts: any other belongs to another video.
- Parts of a stream. A player loads the main list of an HLS stream and the
  own list of each quality it plays, and the worker sees them all. An own
  list tells no height, and not that its sound is elsewhere. So a stream
  whose list stands in the answer to another stream is a part of that one,
  and that one's answer is taken in its place; addresses are compared
  without what follows `?` and `#`. When the qualities would come from a
  stream that tells no height and names no other list, and the other of the
  two does not name it, the app asks about all the other noted streams at
  once and takes the first that does. When none does, its one row stands,
  as `Original`, perhaps without sound. In DASH nothing names a part, so
  this is for HLS only.
- What the button leaves out, because it can be another video than the one
  that was clicked: the first video of a known site's list that does not
  hold exactly one, and, when the clicked player and another one in its
  document are both fed by a script, every stream and every answer that is
  not from a known site. The other player counts only when it is at least
  half as large on the screen: a small one beside a film is a preview or an
  advert. When nothing else is left, the list says why the page itself gave
  nothing, or else that the page has several videos. The popup is asked for
  no certain player and still takes the first.
- The same question asked again while its answer is being looked for starts
  nothing new: both get the one answer. At most eight programs run for
  these questions, whoever asks; the others wait their turn.
- A stream the browser saw is asked about, and downloaded, with the
  browser's `User-Agent` and the origin of the page that asked for it as
  `Referer`. Only the origin: `yt-dlp` sends these headers with every
  request of a run, also to other sites, and a page's address can hold a
  secret. A page is asked about without either, because `yt-dlp` knows best
  what a site expects.
- A file of the list is not a video download but a captured one (section
  7.7): `aria2` fetches it, with the cookies for its address, which are read
  when its row is picked, the page as `Referer` (only its origin to another
  site) and the browser's `User-Agent`.
- The login. The app holds a site's cookies in memory, by row, and never in
  the store. Each program of the engine that needs them gets them in a file
  of its own, `cookies\<32 hex digits>.txt` in the engine's folder, in the
  form `yt-dlp` reads. The file is there for as long as that program runs
  and is deleted when it ends. A program whose login cannot be written is
  not started. The engine also deletes what it finds in that folder at its
  start and whenever none of its programs runs, and once more five minutes
  after a start that found such a file: a `yt-dlp` left by a crash may write
  its file back when it ends.
- A cookie that belongs to one host only is left out when the program is
  started for an address on a subdomain of that host, because `yt-dlp`,
  unlike a browser, sends it there too. When no cookie is left there is no
  file. Known limit: a redirect, or an address inside the page, that leads
  `yt-dlp` to a subdomain by itself takes such a cookie there.
- A list keeps its login for as long as it can be picked from, 10 minutes,
  also when the switch is turned off meanwhile; a download keeps it until it
  is done or removed.
- Each program works out its arguments anew at its start, so a restart gets
  a file of its own and a resume the speed limit that holds then. The path
  in `--cookies=` is written so that a `$` or a `%` in it stands for itself,
  as for the work folder.
- An unfinished video loses its login when the app is closed. It carries on
  without it, and a site that needs the login refuses it, as a rule with
  "This video needs a login". It is started again from its page.
- Known limit: a stream `yt-dlp` cannot load itself, such as one with
  SAMPLE-AES, goes to FFmpeg, and the login's cookies for that stream then
  stand on FFmpeg's command line, where other programs of the same Windows
  user can read them. No argument of `yt-dlp` stops that.

As built for a pasted address (the app's half of the video step). Calls:

- The program is the single file `yt-dlp.exe`, the only Windows form of
  `yt-dlp` that updates itself. It unpacks itself into a temporary folder
  at every start and leaves that folder behind when it is ended by force,
  so every program the engine starts gets `TEMP` and `TMP` set to a
  `temp` folder of the engine's own, and the engine removes the `_MEI…`
  folders there whenever none of its programs runs.
- The working copy and the spare. The `yt-dlp.exe` that runs is a copy in
  the folder `video-engine` of the app's data folder, so it can update
  itself without an update of the app. The one inside the app is the spare:
  it is copied in place when there is no copy, when an app update brings a
  newer one, and when the copy gives no version. The app notes the spare's
  size and time in `bundled.json`, so it looks at versions only when the
  spare has changed. When the engine is down after that, the app puts the
  spare in place once more and tries again.
- Starting. The first start runs beside the rest: the window does not wait
  for it, video rows wait in the queue until the engine is ready, and
  questions wait for its end. An engine that is still down is started again
  in the same way, with the spare put in place when the copy does not run:
  when a page address or a browser's tab is asked about, 60 seconds after
  the app's start, and every 6 hours.
- The tools are named by path at every question and every job, both inside
  the app: `--no-js-runtimes --js-runtimes deno:<path>` and
  `--ffmpeg-location <folder>`. `ffmpeg.exe` and `ffprobe.exe` both ship. A
  Deno, Node, FFmpeg or `yt-dlp` that happens to be on the PC is never
  used. Every question, every job and the self-update run with
  `--ignore-config` and `--no-plugin-dirs`, so the owner's own `yt-dlp`
  settings and plugins play no part. A look at the version has
  `--ignore-config` only: it loads no plugin (measured). For a pasted
  address no run has cookies or a browser login.
- Every program is started with its arguments as an array, never through a
  shell. The address is always the last argument, after `--`, and a value
  that could begin with `-` is passed as `--name=value`.
- Asking: `--dump-single-json`, at most 60 seconds and 50 MB of answer,
  `--socket-timeout 20`, and `--no-playlist --playlist-items 1`, so a
  playlist stands for its first video. An answer that is not one JSON value
  is not an answer. A question counts as work of the engine, like a job.
- A job: the chosen format, `--merge-output-format mp4 --remux-video mp4`
  (always one MP4; a stream that MP4 cannot hold fails with a plain reason),
  `--concurrent-fragments` from "Connections per download" (1 to 16), or 1
  while a speed limit is on, because `--limit-rate` counts for each piece
  and not for the program, `--match-filters !is_live`, `--limit-rate` when a
  limit is on, and a fixed progress template that prints one line of known
  shape at most every 0.5 seconds. Picture and sound are counted as two
  parts and added up. A live stream is known by the line "does not pass
  filter"; `yt-dlp` then ends with code 0 and no file.
- The work folder. A video is made entirely in
  `<download folder>\.video-parts\<12 hex digits>` (from the SHA-1 of the
  file's name in small letters), never beside the final name, so no half
  file ever stands under it. It goes when the download is done, restarted
  or removed. The engine deletes only the files directly inside a job's own
  work folder, then that folder and `.video-parts` when they are empty; it
  never walks into a folder inside it.
- The finished file. `yt-dlp` never gets the row's name: it reads `~`,
  `$NAME` and `${NAME}` in a file name as parts of a path, so a title that
  holds them would send the file elsewhere. It works under a neutral name,
  the 12 digits of the work folder with `.mp4`, and the engine itself then
  moves that one file out under the row's name. The path of the work folder
  is written for `yt-dlp` so that a `$` or a `%` in it stands for itself. No
  path is taken from what `yt-dlp` prints, because a page can put lines of
  its own there.
- Moving it out. Before every try the engine looks whether the row's name
  is free. If another file has it, the row fails (section 9) and neither
  file is touched; a name that cannot be looked at counts as taken. When
  Windows refuses the move because another program has the file open, as a
  virus scanner may, the engine tries five more times, 200 ms apart, and
  then the row fails. Removing the row or quitting in the middle of this
  waits for it and puts the file back into the work folder. When the app
  ends before the move, the file is there too, and the next start of the
  video finishes from there. Known limits: a file that takes the name in
  the instant between the look and the move is replaced; and a file that
  cannot be put back, which is tried once, stays under the row's name, so
  the next start says that another file has it.
- Streams that come in pieces. With `--abort-on-unavailable-fragments` a
  stream of which a piece cannot be fetched fails; without it `yt-dlp`
  leaves the piece out and calls the file finished. With `--keep-fragments`
  the fetched pieces stay until the video is finished. `yt-dlp` joins them
  in a `.part` file as they come, and counts the joined ones in a `.ytdl`
  note beside it. Before a run that carries on (a start on what is there, a
  resume, a restart after a crash) the engine deletes every `.part` file
  that has a note or pieces beside it, and then the notes; `yt-dlp` joins
  the pieces on disk anew and fetches the missing ones. Two things would go
  wrong otherwise. A program that is ended can leave a note that is ahead
  of the file, and pieces would be missing from the video. Ended just before
  it names the joined file, it leaves the whole file without a note, and
  every piece would be joined to it a second time. The `.part` of a video
  that is one plain file has neither note nor pieces: it stays, and the
  download carries on where it was. If the joined file cannot be deleted,
  nothing is started and the row fails. The price is about twice the
  stream's size on disk while it downloads, a third copy for a moment at the
  end, and a progress that starts low again when a stream carries on and
  then catches up quickly. `--fixup force` sees to it that a stream that was
  carried on becomes a real MP4 too.
- A video that is one file of another kind, WebM for one. `yt-dlp` fetches
  it whole and then makes the MP4 straight under the MP4's last name, and a
  later run takes a file that stands there for finished. It removes the
  original only when the MP4 is whole. So, before a run that carries on, the
  engine also deletes an MP4 that stands beside its original, and it is made
  again; at worst that repeats a step that was done. The MP4 of a pair of
  picture and sound is made under another name first, so one that stands
  beside those two parts is whole and stays. When the video's address ends
  in capitals, `.MOV` for one, `yt-dlp` leaves that ending in the MP4's name
  (`<12 digits>.MOV.mp4`), so for a video that is one file the engine takes
  that name too, before such a run and at the end, and the row fails when
  more than one file could be the video.
- Pause ends the job's program and everything it started
  (`taskkill /t /f`). A video that is just being moved out at that moment is
  finished, and its row ends as done. Resume starts the program again, and
  `yt-dlp` carries on with what is in the work folder; so does a start after
  the app was closed. A resume is a start like any other and gets the speed
  limit that holds at that moment, and with it the number of pieces at once;
  the restarts after a crash (section 9) keep the arguments the job had. So
  a new speed limit reaches a video that is already running only after pause
  and resume, where `aria2` applies it to every download at once.
- Quitting stops the video engine beside `aria2`, and the app waits for
  both: every program of the video engine is ended, the work folders stay,
  and the videos that ran carry on by themselves at the next start, except a
  "Download later" one outside the schedule's hours, which waits. From the
  quit on, the app puts no copy of `yt-dlp` in place and starts no program
  of the engine, also when the engine was still starting.
- Programs left running. When the app is ended from outside while a video
  downloads, `yt-dlp` runs on. The engine notes the process number of every
  job's program in `jobs.json` in its folder, and at its next start ends
  those that are still a `yt-dlp.exe`, before any video carries on. A quit
  before that is done leaves the note for the start after. Windows' own
  `taskkill` and `tasklist` are run by their full path in the system folder,
  for 5 seconds at most. Known limits: if Windows has given such a number to
  a `yt-dlp.exe` the owner started themselves, that one is ended; and a
  program that could not be ended in time at a quit is no longer in the
  note, so the next start does not end it.
- The weekly check is the self-update: `yt-dlp` cannot only look whether a
  newer version exists. 60 seconds after the app starts and every 6 hours
  the app looks whether a check is due (the last finished one 7 days old,
  and the last try 24 hours old), and if so, and no video work runs, it
  runs the same self-update as "Update video engine". The copy put in place
  because there was none, or because the spare was newer, counts as a check,
  so the next one is due 7 days after it. The copy put in place because the
  engine was down does not: the check stays due by the old date. The times
  are noted in `update-check.json`. There is no switch for the weekly check.
- The app itself checks of a new copy only that it gives a version. Known
  limit: a new `yt-dlp` that runs but no longer fits the app is not noticed.
  The owner's way back is to delete the working copy while the app is not
  running (the README says how); the next weekly check, 7 days later,
  replaces it again.
- The update (the button and the weekly check alike) runs only while the
  engine is ready and idle. It saves the working copy beside itself as
  `yt-dlp.previous.exe`, holds the engine, runs `--update` (at most 180
  seconds), asks the new copy for its version, puts the previous copy back
  when the new one does not run, and only then lets the engine go. While it
  is held the engine starts no job, no resume and no restart: a start or a
  resume in those seconds is refused with "Video engine is not ready" and
  the row goes back to the queue, a paused video stays paused, and a
  question is answered with "The video engine is being updated. Try again
  in a moment." How it fails is in section 9.
- What the engine may delete, and nothing else: the files directly inside
  a job's own work folder, then that folder and `.video-parts`; the
  `_MEI…` folders in its own `temp` folder; its own notes.

The arguments were first checked against `yt-dlp`'s own README. That a live
stream is known by the line "does not pass filter" only the real program
showed, while the engine was built. The test against the real programs and
the rehearsal (section 10) forced no further change. The final review, which
ran the bundled program again, and the work on what it found forced these:
the neutral name and the move by the engine, a folder's `$` and `%` taken as
they are, the failure at a piece that cannot be fetched, the pieces kept
until the end and joined anew by every run that carries on, an MP4 beside
its original made anew, `--fixup force`, one piece at a time while a speed
limit is on, and `--no-plugin-dirs`.

### 7.5 Queue

The app owns the queue for both engines. Settings holds "downloads at the
same time" (default 3). A job is handed to its engine only when it is its
turn. Order is the order added; rows can be moved up and down. (Call.)

### 7.6 Store

SQLite in the app's data folder. One table for downloads (address, file
name, folder, category, size, status, engine, engine job id, added and
finished times, error text, the request headers needed to resume, and for a
download from a browser: that it is one, the page it came from and the type
of the server's first answer; for a video: the quality it was asked for, in
the video engine's own words, in the column `video_format`) and one for
settings. The list in the window is read from here, so it is complete after
a restart. A database written by an older version is brought up to date when
it is opened: what is missing is added, and a download in it that has a
source page is one from a browser. A row from before `video_format` (the
database's version 4) reads as a plain file. A video row has the engine
`ytdlp`; the work folder its engine keeps is not in the store, because it
follows from the file's name (section 7.4).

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
  Manifest V3 allows) and notes, per tab, responses that look like media.
- A content script puts the button over `<video>` elements and asks the
  service worker for a list when it is clicked.
- The content script notices when a page uses encrypted media and switches
  the button to the "protected" message.

As built (calls):

- The event is `webRequest.onResponseStarted`, with the headers. It also
  fires for answers from the browser's disk cache, which
  `onHeadersReceived` is not promised to do. The worker listens to pages,
  frames, objects, what a player loads, what a page's scripts fetch and
  "other" requests, and only to answers with status 200 or 206.
- A stream is an answer with an HLS or DASH type, or whose address ends in
  `.m3u8` or `.mpd` and is not a web page.
- A file is an answer to the browser's own player, or a page or frame that
  is itself a video or sound file. A media file is known by who asked for
  it, not by its ending: the pieces a page's script fetches for a stream
  have media types and endings too, and none of them is a whole file. The
  pieces a player loads itself (`video/mp2t`, `video/iso.segment`, or an
  address ending in `.ts`, `.m4s`, `.m4f`, `.cmfv`, `.cmfa` or `.cmft`) are
  left out whatever their size.
- The threshold: a file known to be smaller than 102400 bytes (100 KB) is
  left out, as page sounds and tiny loops are. A file of unknown size is
  kept. The file the clicked player plays is offered whatever its size.
- A tab remembers at most 8 streams, 12 files (the newest stay) and 10
  frames with a player, in the browser's session storage. So the notes
  outlive the worker being put to sleep and are gone when the browser
  closes. A page load empties them, and so does a change of the address to
  another site or path without a load. A change of only the part after `?`
  or `#` keeps them, because many sites tidy their address right after
  loading.
- Such a change can still mean another video. It counts as one when the
  part after `?` changes, or when the new part after `#` begins with `/` or
  `!`, as a page made by a script names what it shows. Each stream carries
  the number of the change it was last seen after, and the highest number
  is asked about first. When there are 8 streams, a new one takes the place
  of the oldest from before the last change; the first of each number,
  which can be a main list, goes only when nothing else from before is
  left. When all 8 are from after the last change, the new one is not
  noted.
- Known limits: on a page that plays an advert first, the qualities can be
  the advert's; on one that goes on to the next video at the same path,
  they can be the earlier video's when no new stream was noted; and a main
  list that is not among the notes cannot be found, so that one quality is
  offered as `Original` (section 7.4).
- The question to the app holds the tab's address and title, one or two
  pages to ask about, at most 20 noted media with the page that asked for
  each, which of them the clicked player plays, a file or a stream, whether
  its document holds another player fed by a script that is at least half
  as large, the user agent, and with the login switch on at most 300
  cookies in at most 600000 bytes.
  None of this goes to the app before the owner has clicked. What the app
  hears without it: a captured download and "Download later" name the page
  they came from, and the popup's capture switch names the site.
- The answer holds the rows as text and which one is chosen first, or a
  reason. The app keeps what the rows stand for: a pick sends back only the
  number of the list, the number of the row and, for a file, its cookies.
  The app remembers a list for 10 minutes, 10 for each browser.
- There is no new version of the message protocol. The app says in its
  rules message that it has video, and the extension shows the button and
  the popup's video part only then. An older app is never asked.
- The page and the button. The button is drawn in a closed shadow root and
  acts only on clicks the owner made. The page can hide it, can tell that
  it is there and that it was pressed, and can measure it; it can neither
  read the list nor press the button. Known limit: a page can make the
  button invisible and leave it under the pointer, so that the owner's own
  click presses it. That makes a list; a download takes a second click, on
  a row. The script in the page sends the worker no address but the one its
  player plays, and that becomes a row, or a stream the app asks about.
- Protected video. The popup says "Protected video, can't download" when
  any frame of the tab has a protected player. The mark goes again when no
  protected player is left in the frame.
- Permissions: `webRequest`, `webNavigation` and `storage` join the four
  the extension had.
- Private windows: the manifest says `"incognito": "not_allowed"`, so the
  extension cannot be switched on there at all. The browser's response
  events carry no mark for a private window, and its cookies would be read
  from the wrong store. Downloads there stayed with the browser before too;
  "Download later" is no longer on the link menu there.
- The login switch and its list of sites live in the extension, because a
  login belongs to one browser profile. A site is one exact host name. The
  list is closed to scripts in pages where the browser allows that.
- A site on that list gets its login wherever its player stands, also in a
  frame of another site's page, and only that site gets it. The switch in
  the popup speaks of the tab's own site. So for a player in another site's
  page it looks off, and is set in a tab of the player's own site.

The extension's popup shows whether the app is connected, a switch to turn
capture off for the current site (call: the per-site switch), "Find video
on this page" and "Use my login on this site". After an update of the app
it says "The extension was updated. Reload it to use the new version.",
with a button "Reload the extension", until the browser has loaded the
version the popup belongs to. The extension also adds "Download later" to
the right-click menu on links (section 7.9); the entry can be chosen only
while the app is connected. (Call: there is no "Download later" in the
browser's video list.)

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
  60-second countdown with a Cancel button, then Windows shuts down. The
  option switches itself off after it fires. (Call.)
- Details of the above (calls):
  - Resuming a "Download later" item by hand starts it now and takes the
    mark off. Retrying a failed one does the same. Pausing one by hand
    makes it wait for the next start time.
  - Switching the schedule off pauses nothing that is running.
  - A stop time earlier than the start time means the window runs past
    midnight and belongs to the day it starts on.
  - For shut-down, "waiting" includes "Download later" items while the
    schedule is on, and a video that waits for a video engine that is down:
    the PC then stays on. The countdown starts only after work has finished
    while the option was on, never when it is switched on with nothing to
    do. Cancel stops the countdown and leaves the option on. New work
    arriving during the countdown also stops it. An address handed over from
    outside the window stops it as soon as it arrives, before the server has
    been asked about the file.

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
- Video: preferred quality, "Update video engine". As built: a list box
  "Preferred quality" with Best available, 2160p (4K), 1440p, 1080p (the
  default), 720p, 480p and 360p, and the hint "Chosen first when a video
  offers several qualities. If a video has no such quality, the next lower
  one is chosen." It decides only which row of a video's list is chosen
  first: the highest one not above it, else the lowest. Under it a status
  line, once the main process has said how the engine stands: "Video
  engine version 2026.12.12. Last checked on 20 December 2026." (the date
  in English, in the PC's local time, left out when there has been no check),
  "Updating the video engine…" while it updates, or "Video engine could not
  start." when it is down. In the first seconds after the app's start, until
  the engine's first start has ended, there is no line and the button is
  off. Then a plain button "Update video engine", off unless the engine is
  ready. After a click a second line says "Video engine is up to date." or
  "Video engine updated to <version>.", or the reason it could not, for
  example "Pause the video downloads first". The group asks for the status
  when the screen opens and listens while it is open, as "Browser link"
  does.
- Browser link: for each of Chrome, Edge and Brave one of "Connected", "Not
  connected" (linked, but the browser is closed or has no extension loaded)
  and "Not linked" (the registry value is missing or names another copy);
  the extension folder; and two buttons, "Repair browser link" and "Show
  extension folder".
- Updates: the installed version, what the last check found, "Update
  automatically" (on by default), "Check now", and "Restart and update"
  when an update is ready.

A group appears in Settings when the part it controls exists. Capture and
Browser link arrived with the extension; Video arrived with the app's half
of the video work, and sits between Browser link and Folders by type on the
screen. (Call.)

Values are checked in the main process before they are saved: connections 1
to 16, downloads at the same time 1 to 10, speed limit a whole number of
KB/s, times as HH:MM, folders as full paths, file endings as letters and
digits, no ending in two categories, the smallest size to capture a whole
number of KB from 1 to 1000000, sites as plain names such as
`example.com`, without `http://` or a path, and the preferred quality one
of its list ("Choose a quality from the list"). A refused value shows its
reason next to the field. (Call.)

In every dialog the Tab key stays inside the dialog, and a group of radio
buttons, such as the quality list, counts as one stop. Escape closes the
open dialog, and Tab comes back into it, also when the focus has gone to the
page behind. With two dialogs open only the one opened last answers. (Call.)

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
  and an offer that fails is declined. A question about a tab's video is
  checked in the same way, down to each noted file and each cookie, with a
  largest length for every text and list; one that fails is answered with
  "The browser sent something this app cannot use". The app takes a pick
  only by the number of a list it gave that same browser.
- File names come from servers and pages and are not trusted: path
  separators and reserved Windows names are stripped, and the final path
  must stay inside the chosen folder. A video's title is made into a file
  name the same way, and that name is never handed to `yt-dlp`. Nor is a
  path taken from what `yt-dlp` prints: the engine knows the one file it
  moves (section 7.4).
- Only `http`, `https`, `ftp` and `magnet` addresses are accepted, and from
  the browser only `http` and `https`.
- Cookies passed from the browser are used for that one download. They go
  only to the site the browser gave them for: a request of the app's own
  that a redirect takes to another site carries none, and `aria2` is handed
  only the address the cookies belong to. Before every later start the app
  asks that address again, and does not start `aria2` when a redirect leads
  to another site or through one (section 7.7). They are stored sealed with
  Windows data protection, and only until the download is done; the sealed
  text can stay in the database's journal until the app quits. They are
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
- A site's full cookie set leaves the browser only for sites where the
  owner switched on "Use my login on this site". The app holds it in memory
  and never in the store, a log, a notification or the window. It is on
  disk only in the file a running program of the video engine reads
  (section 7.4), and on a command line only in the rare case named there. An
  error text of `yt-dlp` that holds a part of it is not shown: the row says
  "Video download failed" instead. The file names the site and path of each
  cookie, and `yt-dlp` sends it only there and, unlike a browser, to
  subdomains of a cookie's one host; section 7.4 says what is done about
  that and what is left.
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
  jobs. A banner appears only if restarting fails: "Download engine could
  not start" or "Video engine could not start", one for each engine.
- `yt-dlp` cannot handle a site: the row suggests "Update video engine".
- Disk full: the row fails, a file with "Disk full" and a video with "The
  disk is full", and "Retry" carries on. (Meant at first, and not built: the
  running jobs pause and the app says which drive.)

As built for video (calls):

- `yt-dlp` has no engine process of its own to restart: each job is its own
  program. A job's program that ends without an `ERROR:` line and without
  being asked to (ended from outside, a crash) is started again after 2000
  ms, up to 3 times per job, each time with the speed limit of that moment
  and a login file of its own (section 7.4); then the row fails with "Video
  engine stopped unexpectedly". A job that waits out those 2000 ms counts as
  busy.
- A program that ends with an `ERROR:` line fails the row with a plain
  reason; the last `ERROR:` line decides, but one that only says that a
  piece was not found does not hide an earlier one. An address in the line
  plays no part, because it may hold any word. The reasons are "Protected
  video, can't download", "No video found on this page", "That quality is no
  longer offered. Remove the download and add it again.", "This video is not
  available in your country", "This video needs a login" (also 401), "Live
  streams are not supported", "Video not found" (404 and 410), "The site
  refused the download" (403), "The site is limiting requests. Try again
  later." (429), "The site has a problem. Try again later." (500 to 599),
  "This video is not available", "Could not reach the site" (also a
  connection that is refused, reset or dropped, and a missing piece without
  another reason), "The disk is full", "Video tools are missing", "Could not
  turn the video into an MP4 file" and "The site's video could not be read.
  Try "Update video engine" in Settings."; anything else is the line itself,
  cut to 200 characters. The work folder is kept, so "Retry" carries on.
- A stream of which a piece cannot be fetched fails in the same way and is
  never shown as finished; "Retry" fetches the missing pieces.
- Another file stands under the row's name when the video is finished: the
  row fails with "Another file has this name now. Move it away, then choose
  Retry." Neither file is touched. Once that file is moved away, "Retry"
  finishes from what is in the work folder. "Restart" is the second way out:
  it leaves that file alone and downloads the video again from zero under a
  free name, for example `name (1).mp4`. Removing with files leaves such a
  file alone too: an unfinished video has no file of its own under its name.
  Known limit: if the app is ended from outside in the moment after a
  finished video was moved into place, the row counts as unfinished at the
  next start, and "Restart" or removing it leaves that file on the disk.
- Code 0 and no file: "Live streams are not supported" when `yt-dlp` said
  the filter left the video out, else "Video download failed". The latter is
  also the reason when the finished file cannot be moved out, and when what
  an earlier run joined, or may have left half made, cannot be deleted
  (section 7.4). The work folder is kept then too.
- A question that takes longer than 60 seconds: "The site took too long to
  answer". An answer that cannot be read: "The site's answer could not be
  read".
- The video engine does not start (its copy gives no version): the spare is
  put in place once more and tried again. If it is still down, the main
  window shows the banner "Video engine could not start", Settings says
  "Video engine could not start.", a page address is refused with "Video
  engine could not start", and video rows wait in the queue; "Shut down when
  done" waits with them (section 7.9). Plain downloads go on. The app starts
  the engine again by itself when a page address or a browser's tab is asked
  about, 60 seconds after the app's start and every 6 hours; when that
  succeeds the banner goes and the waiting rows start. While the engine is
  still starting for the first time there is no banner.
- A failed update. It is refused with "Pause the video downloads first"
  while a video runs or waits to be started again, or an address or a
  browser's tab is being asked about, and with "Video engine could not
  start" while the engine is down. Otherwise a failure is said as "Could not
  update the video engine: <reason>". The reason is one of these:
  - "the current copy could not be kept": the working copy could not be
    saved as `yt-dlp.previous.exe`. Nothing is changed, and the engine goes
    on with the copy it has.
  - "the update server did not answer": 180 seconds passed.
  - `yt-dlp`'s own reason, in the plain words above.
  - "the update did not finish": it failed without a reason.
  - "the new version does not run": the previous copy is put back.

  When the self-update itself ran and failed, that is noted in
  `update-check.json`, and the weekly check then waits 24 hours before it
  tries again. A finished one notes the day shown in Settings.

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
  A second list there is for the button over the player (below).
- Video capture has no fixed site list (decided: the owner named "not
  specific sites"). It counts as working when it passes on one example of
  each kind (call): YouTube through `yt-dlp`; a page with a plain MP4 file;
  a page with an HLS stream; a page with a DASH stream; a login-protected
  video with "Use my login on this site" switched on; and a DRM-protected
  page, which must show the protected message. The builder picks the pages.

What covers the app's half of video, as built:

- Unit tests, with stand-ins for the programs and real temporary folders:
  reading `yt-dlp`'s progress lines, errors and version; the quality list
  from `yt-dlp`'s answer; the exact arguments; the video engine's jobs
  (progress, the finished file, the work folder, pause, resume, cancel, the
  three restarts, programs left running, the `_MEI…` folders); questions,
  the working copy and the self-update, including an update that fails or
  whose new copy does not run; a question that waits while the engine
  starts, and an engine that is down and is started again; offers and adding
  a video, also when the server refused the first request; the manager with
  two engines; the Add dialog's quality step, and where the keyboard is
  while it checks and after a refusal; the banners; Settings > Video. No
  test runs the real self-update.
- A test against the real programs, skipped unless the four programs are in
  `resources\bin`. The bundled `ffmpeg.exe` makes its media from its own
  test picture and tone: HLS streams at two sizes with a list naming both,
  a live stream, a DASH stream, a short MP4 file, two short WebM files, a
  short `.MOV` file, pages with a `<video>` element and a page without one,
  served from `127.0.0.1`; it opens no internet address. Its cases: the HLS
  list offers its two sizes, the larger first; the larger one, fetched over
  several connections, becomes one MP4 and its work folder goes; picture
  and sound of the DASH stream are one choice and are joined into one MP4; pause ends
  the program and what it started and keeps the work folder, and resume
  finishes the file;
  cancel and discard leave nothing; a file name in Cyrillic and Japanese is
  kept exactly; the page's video is found and becomes an MP4; "No video
  found on this page" and "Video not found"; a live stream is refused and
  leaves no file; a second engine ends the program a first one left
  running; no `_MEI…` folder is left; and `yt-dlp --verbose` names Deno as
  its JS runtime, so the bundled Deno is found by its path. Every case
  passed with `yt-dlp` 2026.12.12, FFmpeg 9.1 and Deno 2.9.10; none was
  skipped and none needed a ruling.
- What the final review of 2026-12-24 changed in the engine has its cases in
  both. Against the real programs: a page whose address puts a line naming
  another file into the program's output moves nothing; a stream whose
  server refuses pieces fails, and a retry brings the whole video; no piece
  is lost when the program was ended with its note ahead of the file, and
  none is joined twice when it was ended just before it named the joined
  file (the finished video's pictures are counted); a stream whose program
  was ended before the last step still becomes an MP4; a WebM file that MP4
  cannot hold fails each time and is kept, and one whose program was ended
  with an MP4 beside it, half made or whole, becomes a whole MP4; a video
  whose address ends in `.MOV` becomes an MP4, also after a half-made one,
  and one in `.WEBM` that MP4 cannot hold fails each time too; a title and
  a folder that look like variables, with `$`, `%` and `'` in them, are
  kept exactly; and a stream of eight pieces stays near a speed limit. With
  stand-ins: a file that has the video's name, also one that takes it
  between two tries, is left alone; the five more tries; a pause, a removal
  and a quit while the file is moved out; what is deleted before a run that
  carries on; which files are taken for the finished video, never a part of
  a pair and none where two could be meant; nothing started after a quit;
  `taskkill` and `tasklist` from the system folder; the reasons for network
  trouble, and which reason counts after a refused first request.
- A rehearsal on the unpacked build on 2026-12-24, by a script kept outside
  the repository, with data and download folders of its own and media on
  `127.0.0.1`. In the full run every check passed. It showed:
  - The engine is ready at a first start, a later start and a cold start with
    an address, and the window never says "could not start". With no
    `yt-dlp.exe` at all it does; once the file is back, the next address
    works without a restart.
  - A stream offers its qualities, the preferred one chosen first, and
    arrives as an MP4 in the Video folder. So does the `IMG_1.MOV` of a page.
    A page without video makes no row; a plain file still goes to `aria2`.
  - After a pause, a quit or a failure, no piece that is whole on disk is
    asked for again. A stream refused half-way fails with "The site refused
    the download", leaves no file, and is whole after Retry.
  - With a limit of 300 KB/s a video came at 284 KB/s.
  - A file of the user's that has taken the name keeps its bytes.
  - A quit ends the app and its `yt-dlp.exe`, with a video running and while
    the engine still starts. The working copy keeps its bytes, and the next
    start is ready.
  - The first look of the weekly check starts no update when none is due.
  - In the Add dialog the keyboard stays inside while it checks, and goes to
    the address or the chosen quality after a refusal.

  It did not touch a real site, the real self-update, the installer or the
  shut-down countdown.

- Not covered by any test: a download folder so deep that the whole path is
  longer than Windows allows; a later `yt-dlp` that renames a field of the
  progress line, which might go unnoticed; and a real virus scanner that has
  the finished file open, because the tests make up what Windows answers
  then. (Known limits.)
- Measured with the pinned `yt-dlp` 2026.12.12 against a server on
  `127.0.0.1`: the formats of an HLS list naming several sizes come without
  codec fields, and are offered by their height; a page with a plain
  `<video>` element gives one choice, "Original"; a bare HLS media list has
  one format, with no height, so the app offers one quality, "Original"; a
  list without its end mark is live to `yt-dlp`, and a job on it ends with
  code 0, no file and "does not pass filter", which the app says as "Live
  streams are not supported"; a question that fails prints `null`, with the
  `ERROR:` line on the error output and exit code 1, and a 404 becomes
  "Video not found"; after a short HLS download `yt-dlp` leaves the work
  folder behind, and the engine removes it; with a limit of 500 KB/s a
  stream ran at about nine times that with eight pieces at once, and at the
  limit with one.
- The test servers keep away from the ports that `fetch` refuses, because
  Windows sometimes hands one out.
- Waiting for the owner, by hand (the README has the list): a YouTube page
  in 1080p and in the highest quality offered; a public HLS and a public
  DASH test stream; pause and resume in the middle; "Download later" with
  the schedule off; the speed limit on; "Update video engine"; and a film's
  page on a service that `yt-dlp` knows to be protected (Prime Video), which
  must say "Protected video, can't download". Of the examples above, the
  page with a plain MP4 file is covered by the test against the real
  programs, and so are an HLS and a DASH stream given by their own address,
  not through a page; YouTube and the protected page wait for the owner's
  check.

What covers the browser's half of video, as built:

- Unit tests, without a browser: which answers are streams and files, and
  what a tab remembers; the worker's questions, picks, cookies and login
  list, with every message put through the app's own check; the button and
  its list in a page made by jsdom; the popup; the app's answers, the order
  of the rows and of the reasons; the cookie file and its life, the
  arguments with a login, and error texts that hold one. Against the real
  `yt-dlp`: a login reaches the server, an ordinary page with one `<video>`
  counts as a page of no known site, and the main list of a stream is found
  from the own list of one quality.
- Tests that join both halves, without a browser: what the extension's
  worker sends for a click goes through the app's own check into the app's
  own search.
- The script in the page was also tried in a hidden Electron window with
  pages from `127.0.0.1`: strict content rules of a page, real clicks and
  keys, frames, a video marked as encrypted, the four places of the button
  with links, buttons and frames of the page in them, click sheets, a
  control that comes up under the pointer, and videos the page keeps
  invisible.
- A rehearsal on the unpacked build on 2026-12-24, by a script kept outside
  the repository, with a data and a download folder of its own and media on
  `127.0.0.1`. It ran twice, with every check passed both times. A plain
  script plays the first browser; for a second one the extension's real
  worker runs, with a stand-in for the browser around it. Sites with a
  subdomain have made-up names, which the script's own server answers. It
  showed:
  - The list, a pick of a file and a pick of a quality, from the button and
    from the popup; the file arrives byte for byte, with its mark of a file
    from the internet; an old list is refused; no button with capture off,
    and the popup's button works all the same.
  - Two presses at once cost the server the requests of one. Of two streams
    the one the clicked player plays is listed, and its pieces alone are
    downloaded. With several players fed by a script the list says so, and
    no stream is asked for. After two changes of the address the main list
    is found behind the lists of two qualities, and the file has a picture
    and a sound.
  - Which cookies, `Referer` and `User-Agent` reach the server; a cookie of
    another site reaches nobody, and one of a single host does not reach
    its subdomain, neither with the question nor with the download. A
    player of another site gets none of the page's cookies, and the hint
    after "This video needs a login" names its site.
  - A video that needs a login fails without the switch and comes with it.
    The login is in files only while programs run, and nowhere in the data
    folder after the last download and after a quit. The sealed cookies of
    a finished file can still stand in the database's journal while the app
    runs; after a quit they are gone.
  - A quit while a list is made and a video with a login runs leaves no
    program and no login file. At the next start that video fails with
    "This video needs a login".
- Not covered by a test or the rehearsal: a real browser (its response and
  navigation events, its cookies, how it draws the button and the popup,
  private windows, full screen, a touch screen), real sites, real protected
  video, and a stream that goes to FFmpeg with a login.
- Waiting for the owner, by hand, once in each browser (the README has the
  list with what to expect; the pages answered on 2026-12-23): a YouTube
  page; `https://www.w3schools.com/html/html5_video.asp` for a plain MP4
  file; `https://hlsjs.video-dev.org/demo/` for HLS;
  `https://reference.dashif.org/dash.js/latest/samples/dash-if-reference-player/index.html`
  for DASH; a video behind a login, YouTube left out;
  `https://reference.dashif.org/dash.js/latest/samples/drm/widevine.html`
  for a protected one; the popup's button; a YouTube video inside a page of
  another site; an MP4 file opened by itself in a tab; capture off for the
  site, and the app closed; a camera picture; a page left alone for five
  minutes; the popup while its tab moves on; full screen; a touch screen;
  and a film behind a page's header, whose link must stay free.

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
and the "when a download starts" choice need the tray. Step 2 came third, and
step 3 fourth and fifth (below). Step 5 follows; what is left of step 6 is
error handling polish.

Step 3 was built as two plans, and both are built. The first is the app's
half: `yt-dlp`, Deno and FFmpeg, the quality list for a pasted address, the
video engine behind the engine interface, and Settings > Video. It touched
no extension code (`docs/superpowers/plans/2026-12-23-video-engine.md`). The
second is the browser's half: finding video on a page, the button over the
player, the list in the popup and "Use my login on this site"
(`docs/superpowers/plans/2026-12-23-video-button.md`).

## 12. Left to the builder

- Project layout, state management and component breakdown.
- Exact thresholds for ignoring small media responses. (Settled: 100 KB,
  below.)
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

Settled while building the app's half of video (sections 5.3, 7.4, 9):

- Which `yt-dlp`: the single file `yt-dlp.exe`, the only Windows form that
  updates itself; its makers mark the zipped form "no auto-update". Cost:
  it unpacks itself into a temporary folder at every start (about 3
  seconds, measured) and leaves that folder behind when it is ended by
  force, so the engine gives it a temporary folder of the app's own and
  empties it.
- Where it runs from: a copy at `<app data>\video-engine\yt-dlp.exe`. The
  one inside the installed app is the spare: it is copied when there is no
  copy, when an app update brings a newer one, and when the copy does not
  run. An engine that is down is started again while the app runs (section
  9).
- Deno and FFmpeg: named to `yt-dlp` by full path at every question and
  every job. A Deno, Node or FFmpeg that happens to be on the PC is never
  used. `ffmpeg.exe` and `ffprobe.exe` both ship.
- Which versions: `yt-dlp` 2026.12.12, Deno 2.9.10 and FFmpeg 9.1, pinned
  with their SHA-256 in `scripts/tools.lock.json`, fetched with their
  licence texts by `scripts/fetch-tools.ps1` and listed in
  `THIRD-PARTY-NOTICES.md`.
- Which FFmpeg: the "essentials" build 9.1 from gyan.dev, taken from its
  GitHub releases: one file per version at a fixed address, with its
  licence and build notes inside. `yt-dlp`'s own FFmpeg builds are rolling
  daily builds of FFmpeg's development branch; a build with a version number
  pins better.
- Size: the unpacked app folder is about 708 MB, of which its tools folder
  is about 335 MB (measured). The installer of 0.3.0, the first with the
  three new programs, is 239 MB, against 123 MB for 0.2.0.
- One MP4, always: `--merge-output-format mp4 --remux-video mp4`. A rare
  stream whose sound or picture MP4 cannot hold fails with a plain reason
  rather than landing as another kind of file.
- The quality list: one row per picture height, highest first, at most 8.
  Within a height: H.264 first, then the higher frame rate, then the higher
  bitrate. A picture-only format is paired with the best sound-only format
  (the original language first, then AAC, then the higher bitrate). A
  format marked as protected is left out. A page with sound only counts as
  having no video. A label is the height, with the frame rate added from
  50 on (`1080p60`), or "Original" when the height is not known.
- Size in the list: shown only where the site states it; "about" when it
  is the site's estimate. Sizes of streams are not guessed: `yt-dlp` itself
  stopped estimating them because they were far off.
- Preferred quality (Settings > Video): Best available, 2160p, 1440p,
  1080p (the default), 720p, 480p, 360p. It only decides which row of the
  list is chosen first: the highest one not above it, else the lowest.
- What counts as a page: the server's first answer is a web page or a list
  of streams, by its type or by the ending `.m3u8` or `.mpd` of the address
  asked or of the one the answer came from. Only then is `yt-dlp` asked; a
  plain file goes to `aria2` as before. An address the server keeps back is
  asked about too; a protected video, a live stream and a login are then
  named, and otherwise the server's answer is shown (section 5.3).
- A page without video is not added. The dialog says "No video found on
  this page".
- Playlists: the first video only. Live streams: refused with "Live
  streams are not supported".
- Pause and resume: pause ends the job's program and everything it
  started; resume starts it again and `yt-dlp` carries on with its partial
  files. They live in a work folder
  `<download folder>\.video-parts\<12 hex digits>\`, so no half file ever
  stands under the final name. The work folder goes when the download is
  done, restarted or removed.
- A stream of which a piece cannot be fetched fails and is never shown as
  finished. The fetched pieces are kept until the video is done, and joined
  anew by every run that carries on, at the price of about twice its size on
  disk (section 7.4).
- A file that already has the video's name when the video is finished is
  never touched: the row fails and says so. "Retry" finishes the video once
  that file is moved away; "Restart" downloads it again under a free name
  (section 9).
- Removing an unfinished download always clears what its engine keeps for
  carrying on: for a video its parts, for a plain file `aria2`'s small
  control file. The file itself goes only with "delete files", as before;
  an unfinished video has none, so a file of its name stays.
- Speed limit: given to a video job when its program starts (section 7.4).
  Each video job gets the whole limit, not a share of it.
- Connections: "Connections per download" is the number of stream pieces
  fetched at once (`--concurrent-fragments`). While a speed limit is on it
  is one piece at a time, because `yt-dlp` counts the limit for each piece.
  A video that is one plain file comes over one connection.
- Programs left running: the engine notes each job's process number in a
  file and, at its next start, ends those that are still a `yt-dlp.exe`.
- A job that ends without an error message is started again, up to 3
  times, 2000 ms apart (section 9), then fails with "Video engine stopped
  unexpectedly".
- The weekly check is the self-update. `yt-dlp` cannot only look. Once a
  week, when no video work runs, the app runs the same self-update the
  button runs. A copy put in place because there was none, or because the
  spare was newer, counts as checked. There is no extra switch: the Video
  group holds the two things this document puts in it.
- Update only while idle: refused with "Pause the video downloads first"
  while a video job runs or waits to be started again, or an address is
  being asked about. While the update runs, video rows wait.
- A video file's name: from its title. Every `/` and `\` becomes `-`, white
  space becomes one space, then the name is cleaned like any other and cut
  to 120 characters; a title with nothing usable in it gives `video.mp4`.
  `yt-dlp` works under a neutral name, and the app gives the finished file
  the row's (section 7.4).
- Login: for a pasted address `yt-dlp` runs without any browser login
  (section 7.4's default). A video that needs one fails with "This video
  needs a login". The per-site login switch is in the extension (below).
- An address given to the exe that turns out to be a video page is added
  in the quality chosen first, without asking; while the video engine is
  still starting, the question waits for it (section 5.3).
- Offers are remembered in the main process for 30 minutes (the newest
  20). The window sends back the offer's number and the chosen format only,
  never a file name or an address. The row chosen first follows "Preferred
  quality" as it is when the address is asked about, also for a remembered
  offer.

Settled while building the video button (sections 5.2, 7.4, 7.7 and 8):

- No new version of the message protocol: the app says that it has video,
  and an older app is never asked.
- Private windows: the extension cannot be switched on for them.
- How the worker watches: `webRequest.onResponseStarted`, observing only.
  The browser's documentation was read for this on 2026-12-23; the hand list
  is what confirms it.
- What is a stream and what is a file: section 7.7. A type with a control
  character or of more than 200 characters counts as no type.
- The threshold: a file known to be under 102400 bytes is left out; one of
  unknown size is kept.
- What a tab remembers: 8 streams, 12 files and 10 frames with a player,
  when it forgets them, and which change of the address each stream was
  last seen after (section 7.7).
- Who is asked: the page, a player's frame before it, and two streams, the
  clicked player's own first, all at once; section 7.4 says whose answer
  counts. Noted files are rows of their own, at most four.
- The other noted streams are asked about only when all there is is a list
  that may be one quality of another stream. A download without sound is a
  fault nobody sees coming, so that is worth some seconds on such pages;
  ordinary pages cost nothing more.
- A wrong video is worse than one more click. The button takes nothing from
  a known site's list that does not hold exactly one video, and no stream
  and no general answer when several players of a page are fed by scripts;
  it says "This page has several videos. Open the one you want on its own
  page and press the button there." A player of less than half the size of
  the clicked one does not count, so that a film beside a small preview is
  offered; known limit: the preview's stream can then be taken for the
  film's. The popup still takes the first.
- The same question asked again while it runs is answered once, and at most
  eight programs run for these questions.
- "This player's file" comes first and is chosen first, unless `yt-dlp`
  knows the site by name. An answer made by `yt-dlp`'s general page reader
  or by its reader for a plain `<video>` element does not count as knowing
  the site.
- Headers: a stream is asked about with the browser's `User-Agent` and the
  asking page's origin as `Referer`; a page with neither.
- Cookies for a file are read when its row is picked, for that address
  only, and are kept like a captured download's.
- A file row is a captured download, with "Link expired" and the mark of a
  file from the internet; a quality row is a video download with the tab's
  page as its source page.
- The login: kept in memory only, written to a file for each program, and
  lost when the app closes (section 7.4). Its switch and list of sites are
  in the extension. A site whose address is no ordinary site name is
  refused with "This site cannot be used with a login." An underscore is
  allowed in a site's name and in a cookie's domain, because such hosts
  exist.
- A site with the login on gets it wherever its player stands, also inside
  another site's page, and only that site gets it. The hint after "This
  video needs a login" names the player's site when it is not the tab's.
- A cookie for one host only is left out when `yt-dlp` starts at a
  subdomain of that host. A redirect inside `yt-dlp` is a known limit
  (section 7.4).
- The list of sites with the login on is closed to scripts in pages. A
  browser too old to do that is no worse off than without it.
- The engine is brought up before the first question of a list, and is not
  started when nothing is asked.
- Each program of the engine works out its arguments at its own start, the
  login's file among them, and the path of that file is written so that a
  `$` or a `%` in it stands for itself.
- `yt-dlp` hands a rare kind of stream to FFmpeg with the login on the
  command line. That is accepted: it concerns only sites the owner switched
  on, and only the cookies for that stream's own address.
- An error text that holds a login becomes "Video download failed". It is
  decoded before it is looked at, however it was encoded, and a plus sign
  counts as a space. A short or ordinary value, such as a word of up to 19
  small letters, counts only together with its cookie's name, so that a
  plain reason is not hidden for nothing.
- Where the button shows: section 5.2. It follows the capture switch, which
  is also the way to be rid of it.
- The button has four places and shows at none when all are taken: a click
  meant for the page must not meet it. That is also why it never comes up
  under the pointer, nor when it moves to another place or player. A small
  frame counts as a control, since a sign-in box is often one. A sheet that
  takes the clicks for much of the player does not: many players have one,
  and would have no button.
- Known limits of the places: a part of the page that only a script makes
  clickable cannot be told from the rest. A title bar along the whole edge
  that is deeper than a sixth of the player counts as a sheet, so on a low
  player the button can lie over the title's end; the same goes for a
  player of which only a strip is in the window. Chromium 116 to 120 may
  show the button over a video the page has made transparent.
- The page cannot use the button (section 7.7). The extension's own popup is
  known by its address, also when it is opened in a tab, and is never taken
  for a page.
- Protected video: nothing of a tab is offered when the first page asked
  about says that its video is protected. When only a stream is protected
  and there are no qualities, the reasons below decide. A frame's mark as
  protected goes when no protected player is left in it.
- The order of the reasons, when there are no qualities: the first page is
  protected; the clicked player's own stream is protected, live or needs a
  login; when something was left out because it can be another video, the
  first page's own reason, or else that the page has several videos;
  anything else is protected; the first page's own reason; a live stream;
  the first other reason; "No video found on this page". So a page that
  plays a live stream says why, and not that it has no video, and nobody is
  sent to a video's own page who is there already.
- A certain reason goes before stray files. Protected, live and a login are
  certain. When the button asks for a player that names no address of its
  own, such a reason is said although the tab has loaded files, and so is
  any reason when something was left out: those files are other clips and
  sounds of the page. When the player plays a stream, this holds only for
  what that stream itself came to. A player that plays a file keeps its
  list, and the popup lists the files.
- Known limit: pieces of a stream that the player loads itself can stand in
  the list as files, behind the qualities, when neither type nor ending
  tells what they are. To hide them could hide a real file from the popup.
- Names in the list and titles lose control characters and invisible ones,
  because some of them turn a name around. The two joiners stay: some
  scripts and emoji need them. The tab's title is cleaned once, so the
  file's name gets it cleaned too.
- Two questions under one number both get the newer list. An add that ends
  without an answer ends its list, because a second pick could start the
  download twice. One row of a list is added at a time.
- Making a list does not stop a shut-down countdown; picking a row does.
- Left out: "Download later" in the browser's video list. The capture rules
  about blocked types and small files do not apply to a video the owner
  asked for.
- "Reload the page and try again." after "No video found on this page" is
  for the button only: whoever pressed it sees a player.
- Three new permissions: `webRequest`, `webNavigation` and `storage`. A
  browser takes up the changed extension when it starts again, with "Reload
  the extension" in the popup, or with the reload button on its Extensions
  page. The popup's line about it came with this version, because the old
  extension goes on without a word otherwise.
