# Download manager

A personal download manager for Windows. It splits each download into several connections to
make it faster, keeps a queue, resumes after a pause or a restart, and sorts finished files into
folders by type.

It has a list with pause, resume and delete, a Settings screen, a speed limit, a schedule for
downloads marked "Download later", a tray icon, and it updates itself from this repository's
releases. With its extension loaded in Chrome, Edge or Brave it takes over the downloads you
start there (see [Browser capture](#browser-capture)). Paste the address of a page with a video
into it and it downloads the video as one MP4 file, in a quality you choose (see [Video](#video)).
The button over a video player in the browser, and torrents, come in later plans. The design is
in [download-manager-design.md](download-manager-design.md).

## Install

Download `download-manager-<version>-setup.exe` from the
[latest release](https://github.com/abhijithkm/new-download-manager/releases/latest) and run it.
It installs for the current user and needs nothing else on the computer. Browser capture and video
need a version newer than 0.2.0.

The installer is not signed, so Windows SmartScreen asks before running it: choose **More info**,
then **Run anyway**. Each release lists the SHA-256 of its installer, to compare with the file
you downloaded.

Version 0.1.0 cannot update itself. Install 0.2.0 or newer over it once by hand; your list of
downloads is kept. From then on the app updates itself (see [Updates](#updates)).

The next three sections start the app from its source. What **Run** says about using it, and the
sections from [Settings](#settings) to [Updates](#updates), hold for the installed app too.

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

The second command downloads four programs, about 190 MB in all:

- aria2, which downloads ordinary files (`aria2c.exe`)
- yt-dlp, which finds the video on a page and downloads it (`yt-dlp.exe`)
- FFmpeg, which joins a video's picture and sound into one MP4 file (`ffmpeg.exe` and
  `ffprobe.exe`)
- Deno, which runs the scripts some sites, YouTube among them, need before yt-dlp can read
  their video (`deno.exe`)

It checks every download against the SHA-256 in `scripts/tools.lock.json` before it unpacks or
copies anything, and puts the programs and their licence texts in `resources/bin`. A program
that is already there in its version is skipped; `pwsh scripts/fetch-tools.ps1 -Force` fetches
everything again. The app opens without the programs, and its window says what is missing: without
aria2 "Download engine could not start", and no file can be downloaded; without yt-dlp "Video
engine could not start", and a page address is refused with the same words.

## Run

```powershell
npm run dev
```

Click **Add URL**, paste an address that starts with `http`, `https` or `ftp`, and press Enter.
The address of a page with a video offers a list of qualities first (see [Video](#video)).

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
  download is added to it. The address of a page with a video is added without asking, in the
  quality that **Preferred quality** in Settings chooses first. When such an address starts the
  app, it takes a few seconds longer: the app waits until its video engine is up before it asks
  about the page.

## Settings

The **Settings** button is in the header. A change is saved when you leave the field or press
Enter; tick boxes save at once. A value the app cannot use is refused with the reason under the
field.

| Group           | What it sets                                                                                                                                                                                                            |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Downloads       | Connections per download (1 to 16), downloads at the same time (1 to 10), the download folder, and what the window does when a download starts from outside it: show, minimize, or stay in the system tray.             |
| Speed limit     | A limit in KB/s for all file downloads together. Each video gets the whole limit to itself, from its start; see [Video](#video).                                                                                        |
| Schedule        | The days and hours in which downloads marked "Download later" run, shut down Windows when downloads are done, and start with Windows.                                                                                   |
| Capture         | Browser capture on or off, the file endings the browser keeps, a smallest size, and the sites where capture is off. See [Browser capture](#browser-capture).                                                            |
| Browser link    | Whether Chrome, Edge and Brave are connected, **Repair browser link** and **Show extension folder**.                                                                                                                    |
| Video           | **Preferred quality**, the quality chosen first when a video offers several (1080p unless you change it), the video engine's version and the day it was last checked, and **Update video engine**. See [Video](#video). |
| Folders by type | Which file endings count as Video, Music and so on, and a folder of its own for each kind.                                                                                                                              |
| Updates         | The installed version, **Check now**, and **Update automatically**.                                                                                                                                                     |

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
**Download later**, which puts the link in the app for the schedule. It does not ask about video:
add the address of a page with a video in the app instead (see [Video](#video)).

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

The design's list also names three video checks in the browser: a direct video, an HLS stream and
a protected video. They wait for the button over the video player, which comes with the next
plan. The checks of video added by its address are in [Check video by hand](#check-video-by-hand).

## Video

Click **Add URL**, paste the address of a page that plays a video, and press Enter. While the app
asks, the dialog says "Checking the address…"; that can take some seconds, and a few more when the
app has only just started. **Cancel** or Escape closes the dialog but does not call the question
back: a plain file is still added when the server's answer comes.

When the page has a video, the dialog shows its title and a list of qualities: one line per
picture height, highest first, at most eight, such as `1080p60 · MP4 · 58 MB`. A size is shown
only where the site states it, with "about" when it is the site's estimate; a stream's size is
not known before it is downloaded. A video whose height is not known offers one line,
**Original**. The line chosen first follows **Preferred quality** in Settings: that quality, else
the next lower one, else the lowest. Choose a line and click **Download**. **Back** returns to
the address, and **Download later** works as for any download. A list can be chosen from for 30
minutes; after that the dialog says "That list is out of date. Add the address again."

The video arrives as one MP4 file, named after its title, in the Video folder (the folder for
files ending in `mp4` under **Folders by type**). Picture and sound that the site sends apart are
joined into that file. A title is cut to 120 characters, and a title with nothing usable in it
gives `video.mp4`. In the list a video is a download like any other: the queue, pause, resume,
**Restart**, **Delete** and the schedule work as for a file.

Which addresses are asked about: the app asks the server for the address first, as for any
download. When the answer is a web page, or a list of streams (HLS or DASH, or an address that
ends in `.m3u8` or `.mpd`), yt-dlp is asked what it offers. Any other file downloads as before.
An address whose server keeps the app's request back, for example with status 403, is asked about
too, because yt-dlp may get through where a plain request does not.

What is refused, and the words for it. Nothing is added then:

- a page without a video: "No video found on this page". (Before, the page itself would have been
  saved as an `.html` file.)
- a protected video, which is encrypted (DRM): "Protected video, can't download". The app does
  not try to get round the protection. It can say this only where yt-dlp knows of the protection,
  as for Prime Video. The page of a service yt-dlp does not know, such as Netflix, gives "No
  video found on this page" or the like.
- a live stream: "Live streams are not supported"
- a video that needs a login: "This video needs a login". yt-dlp runs without any login of yours;
  "Use my login on this site" comes with the next plan.

When the server kept the app's own request back and yt-dlp offers no video either, the dialog
shows the server's answer, such as "Server answered 403". A protected video, a live stream and a
video that needs a login are named in the words above in that case too.

Other reasons, in the dialog or later on the row: "Video not found", "This video is not
available", "This video is not available in your country", "The site refused the download", "The
site is limiting requests. Try again later.", "The site has a problem. Try again later.", "Could
not reach the site", "The site took too long to answer" (after 60 seconds), "Could not turn the
video into an MP4 file", "The disk is full", "The site's video could not be read. Try "Update
video engine" in Settings.", "That quality is no longer offered. Remove the download and add it
again.", and "Video download failed" when yt-dlp leaves neither a file nor a reason, or when the
finished file cannot be moved into place. On a failed row **Retry** tries again and carries on
with the parts it has.

Good to know:

- A playlist gives its first video only.
- A video is made in a folder of its own inside `.video-parts`, in the folder it will go to, and
  moved out under its name when it is finished, so no half file ever stands under the final name.
  Pause ends the video's program; resume starts it again, and it carries on with the parts it has.
  The progress of a stream then starts low again and catches up quickly, because the pieces on
  the disk are joined anew.
- The folder with the parts goes when the video is done, restarted or removed. Removing an
  unfinished video always removes its parts; the file of a finished one goes only when you choose
  to delete files.
- If another file has the video's name by the time it is finished, the row fails with "Another
  file has this name now. Move it away, then choose Retry." Neither file is touched. There are two
  ways out: move that file away and choose **Retry**, which finishes the video from what is there;
  or choose **Restart**, which downloads the video again from zero under a free name, for example
  `name (1).mp4`. **Restart** and **Delete** of an unfinished video leave the other file alone.
- A stream of which a piece cannot be fetched fails, and is never shown as finished. **Retry**
  carries on.
- The pieces of a stream are kept until it is finished, so it needs about twice its size on the
  disk while it downloads, and a third copy for a moment at the end.
- The speed limit holds for a video from its start, and each video gets the whole limit to
  itself: it is not shared with the other downloads. While a limit is on, a stream's pieces are
  fetched one at a time, because yt-dlp counts the limit for each piece; from a slow server a
  stream may then stay below the limit. A limit changed while a video runs reaches it after you
  pause and resume it.
- **Connections per download** is how many pieces of a stream are fetched at once while no speed
  limit is on. A video that is one plain file comes over one connection.
- When a video's program ends without saying why, the app starts it again after two seconds, up
  to three times. After that the row fails with "Video engine stopped unexpectedly".
- **Quit** ends the programs of the videos that run and keeps their parts. The next time the app
  starts, those videos carry on by themselves. One marked "Download later" waits for the
  schedule's hours if the app starts outside them.
- If the app is ended from outside while a video downloads, yt-dlp runs on. The next time the app
  starts it ends those programs before the video carries on.

### The video engine

The app runs its own copy of yt-dlp, `%APPDATA%\download-manager\video-engine\yt-dlp.exe`. The
copy inside the installed app is the spare: it is put there when there is no copy, when an app
update brings a newer version, and when the copy does not run. FFmpeg and Deno are always the
ones inside the app; a yt-dlp, FFmpeg, Deno or Node that is installed on the PC is never used,
and neither are your own yt-dlp settings and plugins.

When the video engine cannot start, the window says "Video engine could not start". Page
addresses are refused with the same words, videos wait in the queue, and other files download as
usual. While a video waits, **Shut down Windows when downloads are done** waits too. The app
tries to start the engine again by itself: when you add the address of a page, 60 seconds after
the app's start, and every 6 hours. If the words stay, quit the app from the tray icon and start
it again, and look whether your antivirus has taken `yt-dlp.exe` away.

Sites change often, and yt-dlp changes with them. **Update video engine** in Settings > Video
replaces only that copy, with the newest yt-dlp from yt-dlp's own releases. The app, FFmpeg and
Deno stay as they are.

- It says "Video engine is up to date." or "Video engine updated to <version>.", and the line
  above the button shows the version and the day of the last check.
- While a video downloads or waits to be started again, or an address is being checked, it says
  "Pause the video downloads first". Paused videos do not count.
- While the update runs, videos wait, and a page address is answered with "The video engine is
  being updated. Try again in a moment."
- The copy it replaces is kept beside it as `yt-dlp.previous.exe`, and is put back when the new
  one does not run.
- When it fails, it says "Could not update the video engine:" and why: "the update server did not
  answer", "the update did not finish", "the new version does not run", "the current copy could
  not be kept" (the copy could not be saved beside itself, and nothing was changed), or yt-dlp's
  own reason, such as "Could not reach the site".

Once a week the app does the same update by itself, when no video downloads: it looks 60 seconds
after it starts and every 6 hours after that, and updates when the last check is 7 days old.
When yt-dlp's update ran and failed, it waits a day. The copy put in place at the app's first
start, or because an app update brought a newer one, counts as a check, so the next one comes a
week later. The weekly update cannot be switched off. Of a new copy the app itself checks only
that it runs.

If videos stop working after such an update, and **Update video engine** brings nothing newer, go
back to the yt-dlp that came with the app:

1. Right-click the tray icon and choose **Quit**. Closing the window is not enough.
2. Delete the file `%APPDATA%\download-manager\video-engine\yt-dlp.exe`. Leave the other files in
   that folder.
3. Start the app. It puts the shipped copy in place, and **Settings** > **Video** shows its
   version.

This lasts for a week: then the weekly update fetches the newest yt-dlp again, as **Update video
engine** does at once. If the newest one still does not work, do the same again.

The button over a video player in the browser, the list of the page's videos in the extension's
popup and "Use my login on this site" come with the next plan,
[the video button](docs/superpowers/plans/2026-12-23-video-button.md). Until then a video is
added by its address. **Download later** on a link in the browser does not ask about video: for a
page with one it saves the page itself.

### Check video by hand

The tests use media they make on this computer and never reach a video site. Go through this list
once with an installed app newer than 0.2.0 (see [Build the installer](#build-the-installer)), and
again after a change to the video engine:

1. With **Preferred quality** at 1080p, paste the address of a YouTube video page. The list shows
   its qualities, with 1080p chosen first. Download it in 1080p: one MP4 file with picture and
   sound, which plays.
2. Do the same with the highest quality the list offers.
3. Paste the stream `https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8`. Download a quality: one
   MP4 file that plays.
4. Paste the stream `https://dash.akamaized.net/akamai/bbb_30fps/bbb_30fps.mpd`. The same.
5. Pause a video in the middle and resume it. It carries on and finishes, the file plays, and
   no `.video-parts` folder is left in the Video folder. The progress of a stream starts low again
   after the resume; that is no fault.
6. With the schedule off, tick **Download later** on the quality list. The row waits until you
   resume it.
7. Switch the speed limit on and add one of the two streams above. Its speed stays near the
   limit, or below it when the server is slow.
8. Click **Update video engine** with no video running. It says the engine is up to date or names
   the new version, and the line above shows today's date.
9. Paste the page of a film on Prime Video. The dialog says "Protected video, can't download", and
   nothing is added. (Another service may give "No video found on this page" or "This video needs
   a login"; what counts is that nothing is added.)

Both stream addresses answered on 2026-12-23. When one no longer does, use another public test
stream of the same kind.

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

The tests of the video engine against the real yt-dlp, FFmpeg and Deno make their own short
videos with `ffmpeg.exe` in a temporary folder and serve them from this computer; they open no
internet address. They are skipped unless `resources/bin` holds `yt-dlp.exe`, `ffmpeg.exe`,
`ffprobe.exe` and `deno.exe`, so `npm test` passes without the programs too. With them it takes
one and a half to two minutes instead of about 46 seconds, because every start of `yt-dlp.exe`
costs about 3 seconds. No test runs yt-dlp's own update.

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
  user with `aria2c.exe`, `yt-dlp.exe`, `ffmpeg.exe`, `ffprobe.exe` and `deno.exe` inside, so
  the computer it is installed on needs neither Node.js nor the set-up steps above. It is not
  signed, so Windows SmartScreen asks before running it.
- `download-manager-<version>-setup.exe.blockmap`, which lets an update download only the parts
  that changed.
- `latest.yml`, which names the version and the SHA-512 of the installer. The app reads it to
  find out whether a newer version exists.

The video programs make the app much larger. Unpacked (`dist\win-unpacked`), the app folder is
about 708 MB, of which its tools folder `resources\bin` is about 335 MB. The installer of the
next release is larger than 0.2.0's by the three new programs: yt-dlp, FFmpeg and Deno.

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

| What                                 | Where                                                                                                                                                                                                           |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Finished files                       | Your `Downloads` folder, in `Video`, `Music`, `Documents`, `Programs`, `Archives` or `Other`, unless Settings says otherwise                                                                                    |
| A download in progress               | The same folder, with an `.aria2` file beside it until it is done                                                                                                                                               |
| A video in progress                  | Its parts in a folder of its own inside `.video-parts` in the same folder, until it is done                                                                                                                     |
| The video engine                     | `%APPDATA%\download-manager\video-engine`: the copy of `yt-dlp.exe` that runs, `yt-dlp.previous.exe` after an update, yt-dlp's cache and temporary files, and the engine's notes on its programs and its checks |
| The list of downloads, settings      | `%APPDATA%\download-manager\downloads.db` (SQLite)                                                                                                                                                              |
| A downloaded update, until installed | `%LOCALAPPDATA%\download-manager-updater`                                                                                                                                                                       |
| The browser extension                | `%APPDATA%\download-manager\extension`, copied there from the app each time it starts                                                                                                                           |
| The browser link                     | `%APPDATA%\download-manager\browser-link`: the launcher the browsers start, its manifest, `link.json` while the app runs, and a file named `updating` while an update is installed                              |

Nothing is overwritten: a second file with the same name is saved as `name (1).ext`.

## How it is built

- `src/main` is the Electron main process. It owns the database (`store`), the queue
  (`downloads/manager.ts`), which gives each download to its engine, and the two engines:
  `engine/aria2` starts `aria2c.exe` and talks to it on `127.0.0.1` with a secret made new at
  each start, and `engine/ytdlp` runs one `yt-dlp.exe` per video and reads its progress line by
  line. `video` asks yt-dlp what an address offers and turns the answer into the quality list
  (`choices.ts`, `service.ts`), and keeps the engine's copy of yt-dlp in place and up to date
  (`tool.ts`). Settings are checked there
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
