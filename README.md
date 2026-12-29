# Otter Download Manager

A personal download manager for Windows, called Download Manager up to version 0.8.0. It splits each download into several connections to
make it faster, keeps a queue, resumes after a pause or a restart, and sorts finished files into
folders by type. A file is kept in an `Unfinished` folder while it loads, and moves to its place
when it is whole.

It has a list with pause, resume and delete, a Settings screen, a speed limit, a schedule for
downloads marked "Download later", a tray icon, and it updates itself from this repository's
releases. With its extension loaded in Chrome, Edge or Brave it takes over the downloads you
start there (see [Browser capture](#browser-capture)), and puts a **Download video** button over
the video players in web pages (see [Video in the browser](#video-in-the-browser)). You can also
paste the address of a page with a video into the app. Either way you choose a quality, and the
video arrives as one MP4 file (see [Video](#video)). A plain video or sound file can be taken just
as it is. The app downloads torrents too, from a magnet link or a `.torrent` file, and you choose
which of the files you want (see [Torrents](#torrents)). The design is in
[download-manager-design.md](download-manager-design.md).

The page to download it from, with the set-up in pictures, is
<https://abhijithkm.space/otter-download-manager/> (see [Website](#website)).

## Why an otter?

A great many programs are simply called "download manager", and at first so was this one. It needed a
name of its own that people can remember, search for and tell apart. The two words stayed in it,
because they say what the app does. The otter is there because it does the same job in the water: it
dives, picks up what it came for, and brings it back up. The one in the icon carries the download
arrow on its chest.

## Install

Download `otter-download-manager-<version>-setup.exe` from the
[latest release](https://github.com/abhijithkm/otter-download-manager/releases/latest) and run it.
It installs for the current user and needs nothing else on the computer. Browser capture and video
need 0.3.0 or newer, the button over a video player 0.4.0 or newer, and torrents 0.5.0 or newer.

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

- aria2, which downloads ordinary files and torrents (`aria2c.exe`)
- yt-dlp, which finds the video on a page and downloads it (`yt-dlp.exe`)
- FFmpeg, which joins a video's picture and sound into one MP4 file (`ffmpeg.exe` and
  `ffprobe.exe`)
- Deno, which runs the scripts some sites, YouTube among them, need before yt-dlp can read
  their video (`deno.exe`)

It checks every download against the SHA-256 in `scripts/tools.lock.json` before it unpacks or
copies anything, and puts the programs and their licence texts in `resources/bin`. A program
that is already there in its version is skipped; `pwsh scripts/fetch-tools.ps1 -Force` fetches
everything again. The app opens without the programs, and its window says what is missing: without
aria2 "Download engine could not start", and no file and no torrent can be downloaded; without
yt-dlp "Video engine could not start", and a page address is refused with the same words.

## Run

```powershell
npm run dev
```

Click **Add URL**, paste an address that starts with `http`, `https` or `ftp`, or a magnet link,
and press Enter. The address of a page with a video offers a list of qualities first (see
[Video](#video)), and a torrent the list of its files (see [Torrents](#torrents)). Under
**Save to** you can choose a folder for this download alone (see
[A folder for one download](#a-folder-for-one-download)).

- Select rows with a click, Ctrl+click or Shift+click, then use **Resume**, **Pause** or
  **Delete**. The arrow keys, Delete and Ctrl+A work too.
- Every row has a box at its left. Tick it to select that row and keep the others; Shift+click on a
  box selects a range. **Select all**, above the list, ticks every row the list shows, and clears
  the selection when all are ticked. Beside it the list says how many are selected.
- Double-click a finished row to open the file. For a torrent of several files it opens the folder.
- The **...** button on a row, or a right-click, gives Details, Show in folder, Copy address (for a
  torrent, a magnet link), Restart, and Retry on a failed row.
- **Details** opens a panel under the list (see [Details of a download](#details-of-a-download)).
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
  about the page. The app takes a magnet link and the full path of a `.torrent` file in the same
  way. For those the window always comes forward, with the torrent's files to choose from. Put a
  magnet link in quotes: PowerShell does not take the `&` in it otherwise.

### Details of a download

**Details** in a row's menu opens a panel under the list. While it is open, it shows the row you
choose, the one clicked last when you choose several. The cross or Escape closes it. What it shows
is asked for once a second, and only while the panel is open and the window is on the screen.

- **Overview**: how much is there, the speed and the time left, when it was added and finished, the
  folder with **Open folder**, and **Copy address** or **Copy magnet link**. Beside it stands a map
  of the pieces of the download: a full square is there, a pale one partly, an empty one is missing.
  With many pieces one square stands for several. The map needs the size of the file and shows from
  the moment the download runs. After a crash the app looks through what is there of a torrent
  first: the panel says so, and the map comes after that.
- **Files**, for a torrent: each chosen file with how much of it is there, and its size.
- **Peers**, for a torrent that is not done: the others the app is connected to, with their address,
  the program they use, how much of the torrent they have, and the speed from and to each of them.
- **Connections**, for a file that is not done: the servers it comes from, the number of connections
  to each, and their speed.

A video has the overview only, without a map: yt-dlp tells no more than the row shows.

### A folder for one download

**Save to** in the Add dialog is for the download you are adding, and changes nothing in Settings.
Type a folder or pick one with **Browse**. A folder that is not there yet is made. While you leave the
field empty, or as the dialog filled it in, the download goes to the folder for its type.

The line under the field says how much is free on that drive. When the size is known and it is more
than that, the line says so: "This needs 60.0 GB, and only 45.2 GB is free on this drive." You can
still go on, for example when you are about to make room.

Nothing is added while the field holds a folder the app cannot use. It then says "Enter a full folder
path, for example C:\Downloads", "This drive cannot be reached" or "There is a file with this name".
A full stop or a space at the end of a folder's name is left out, as Windows does it.

## Settings

The **Settings** button is in the header. While Settings is open, the button is called **Downloads**
and leads back to your downloads. The list on the left has nine sections, in the order of a
download, and one section is open at a time: Browser after a start of the app, later the one you had
open last. With each name the list says how that section is set now, for example "3 at once, no
limit" for Speed.

Switches save at once. What you type is saved when you leave the field or press Enter. A value the
app cannot use is refused with the reason at the field. If you have gone to another section by then,
the section with the field opens again.

| Section       | What it sets                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Browser       | **Capture downloads from the browser**, the file endings the browser keeps, a smallest size, and the sites where capture is off. Also whether Chrome, Edge and Brave are connected, the extension folder, **Repair browser link** and **Show extension folder**. See [Browser capture](#browser-capture).                                                                                                                           |
| Video         | **Preferred quality**, the quality chosen first when a video offers several (1080p unless you change it), the video engine's version and the day it was last checked, and **Update video engine**. See [Video](#video).                                                                                                                                                                                                             |
| Torrents      | **Open magnet links and .torrent files with this app**, on unless you switch it off, and whether another program opens them on this PC. See [Torrents](#torrents).                                                                                                                                                                                                                                                                  |
| Schedule      | **Use the schedule**, the days and hours in which downloads marked "Download later" run, and a drawing of the week.                                                                                                                                                                                                                                                                                                                 |
| Speed         | Downloads at the same time (1 to 10), connections per download (1 to 16), and **Limit download speed**: a limit in KB/s for all file and torrent downloads together. Each video gets the whole limit to itself, from its start; see [Video](#video).                                                                                                                                                                                |
| Folders       | The download folder, and **Keep unfinished downloads in their own folder** with the **Unfinished folder** to use. Below them, under **Folders by type**, which file endings count as Video, Music and so on, and a folder of its own for each kind.                                                                                                                                                                                 |
| Shut down     | **Shut down Windows when downloads are done**.                                                                                                                                                                                                                                                                                                                                                                                      |
| Notifications | **Show notifications**, and which of them: a download finishes, a download fails, a download starts from the browser, a link or torrent could not be added, a new version is ready. Also **Play a sound**, **Show a test** and **Windows settings**. See [Notifications](#notifications).                                                                                                                                           |
| App           | **Theme**: System, Light or Dark. System is the default and follows Windows, also when Windows changes while the app runs. **When a download starts** is what the window does when one starts from outside it: show, minimize, or stay in the system tray. A torrent from outside always brings it forward. Also **Start with Windows**, the installed version, **Check now**, **Restart and update** and **Update automatically**. |

Good to know:

- **Blocked file types** and **Sites where capture is off** hold a tag for each ending or site. The
  cross on a tag takes it away, and a field adds more. A list with commas, typed or pasted there,
  becomes several tags.
- The number of downloads at the same time and the number of connections have minus and plus beside
  them. You can still type them.
- The fields for the speed limit and for the size of small files show only while their switch is
  on. For the limit there are four ready values too: 512 KB/s, 1, 2 and 5 MB/s.
- Only downloads marked "Download later" follow the schedule. Every other download starts right
  away. The schedule works while the app is running, so leave it in the tray.
- A stop time earlier than the start time means the hours run past midnight.
- **Shut down Windows when downloads are done** counts down 60 seconds with a Cancel button, then
  shuts the PC down and switches itself off, so it never fires twice.
- **Start with Windows** starts the app in the tray at sign-in. It works in the installed app.
- **Keep unfinished downloads in their own folder** is on unless you switch it off. A download is
  then written in a folder of its own inside the **Unfinished folder**, which is the folder
  `Unfinished` in the download folder unless you pick another one with **Browse**, and it moves to
  its place when it is whole. On the same drive as the download folder that move is at once; on
  another drive the file is copied first. A download that has begun carries on where it began.
  The row stays at 100 % and says where the file goes until it is there; only then is it done. If
  the file cannot be moved (the disk is full, the folder or its drive is not there), the row fails
  with the reason and the file waits in its folder: **Retry** moves it again and does not download
  it again, and so does **Remove** with the files kept, which leaves the row in the list if the move
  fails once more. A file never goes over one that is there: it takes the next free name, such as
  `a (1).zip`. A download that stood in a folder on a drive that is not there yet is not forgotten:
  its row fails with the reason, and **Retry** carries on once the drive is back. Torrents seed from their own files, and a video has a hidden folder of its own while
  it is made, so neither is moved. With the switch off the folder field is locked and keeps what it
  had.

### Notifications

The app tells you what happens while you are not looking at it, in Windows notifications.
**Settings** > **Notifications** switches them all off, or one kind at a time:

- **A download finishes.** The notification names the file and its size. A click on it shows the
  file in its folder. (A click on a notification for several downloads opens the app.)
- **A download fails.** It says why. A click opens the app.
- **A download starts from the browser** while the window stays in the background. This is what
  **When a download starts** in App decides. A link sent with "Download later" is told here too.
- **A link or torrent could not be added.**
- **A new version is ready.** It says whether the update installs when you quit.

Downloads that end within two seconds of each other share one notification, such as "4 downloads
finished", so a queue of small files does not cover the screen. A queue that keeps ending is told at
the latest ten seconds after its first. While the app's window is in front,
a finished or failed download is not told, because the list shows it. A download that you paused or
removed is never told. All kinds are on until you switch them off.

**Play a sound** switches off the sound that Windows plays with a notification. **Show a test**
shows one at once, also when all five kinds are switched off. With **Show notifications** off, the
choices below it wait, dimmed, and keep what you had chosen. If you see none, **Windows settings** opens Windows'
own notification settings: Windows can block notifications for the app, or hold them back while
Focus or Do not disturb is on, and the app cannot tell.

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

A `.torrent` file goes another way. The app reads it, comes forward with the list of the torrent's
files (see [Torrents](#torrents)), and the browser drops its copy of the `.torrent` file. This is
the one exception to "never none": if the app ends before you have chosen, nobody has the
`.torrent` file any more, and you click its link again.

### Load the extension

Install the app and start it once. Then, in each browser you use:

1. In the app, open **Settings**, choose **Browser** and click **Show extension folder**.
   The folder is `%APPDATA%\otter-download-manager\extension`, or
   `%APPDATA%\download-manager\extension` on a PC that had the app before version 0.10.0.
2. In the browser, open the Extensions page: `chrome://extensions`, `edge://extensions` or
   `brave://extensions`.
3. Switch on **Developer mode**.
4. Click **Load unpacked** and pick that folder. Windows hides the folder `AppData` it is in, so
   copy the address from the window that step 1 opened and paste it into the box **Folder**.
5. Back in the app, the section **Browser** says **Connected** for that browser. If it says
   **Not connected**, restart the browser. If it says **Not linked**, click
   **Repair browser link**.
6. Reload the pages that were already open. The **Download video** button comes only to pages
   loaded after the extension.

The extension's button in the browser's toolbar opens a small window, the popup. It says whether
the app is connected, has a switch that turns capture off for the site you are on, and finds the
video on the page (see [Video in the browser](#video-in-the-browser)). A right-click on a link
offers **Download later**, which puts the link in the app for the schedule. It does not ask about
video: for a page with one it saves the page itself.

After an update of the app the browser goes on with the old extension until it is loaded again.
The popup then says "The extension was updated. Reload it to use the new version." Click
**Reload the extension** there, and then reload the pages that were open. Restarting the browser
does the same. Until then what is new is missing, although the popup says the app is connected:
after the update to 0.4.0 there is no **Download video** button and no **Find video on this
page**.

Good to know:

- Switch off the extensions of other download managers, such as IDM or FDM. Two of them taking
  the same download get in each other's way.
- The browser warns about extensions loaded in developer mode. That is expected: the extension is
  not in a store.
- Since 0.4.0 the extension has three more permissions: to see the answers web pages get, to hear
  when a tab opens another page, and to keep notes. What it does with them is under
  [Safety](#safety).
- The extension does not run in private windows and cannot be switched on for them.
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
- downloads in a private window: the extension does not run in private windows at all
- web pages, as with "Save page as"
- files the browser flags as dangerous
- downloads another extension starts
- a download that is not new, such as one the browser picks up again after its own restart

This holds for a `.torrent` file too. Such a file is small, so it stays with the browser as a rule
while **Leave small files to the browser** is on.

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

### Video in the browser

Move the pointer onto a video in a page. A **Download video** button appears in the top right
corner of its player. If that corner is out of sight, has a link or a button of the page, or has
the pointer in it already, the button takes the top left corner or a place at one side instead.
Click it: a list opens, and after some seconds of "Looking for video…" it has its rows. Click a
row, and the download starts in the app.

The list can hold these rows. The highlighted one is what the app would choose.

- The qualities of the video, highest first, such as `1080p · MP4 · 58 MB`. Each arrives as one
  MP4 file in the Video folder. They come from yt-dlp, the program behind [Video](#video).
- **This player's file**: what the player you clicked plays, when that is one plain file. It
  arrives as it is. It is the first row, except on a site yt-dlp knows by name, such as YouTube:
  there the qualities come first.
- Other video and sound files the page has loaded, with their names, the largest first. They
  arrive as they are too. Files smaller than 100 KB are left out, and the list never has more than
  four files.

**Find video on this page** in the extension's popup makes such a list for the whole tab. Use it
where there is no button:

- in full screen, where the player covers the button: leave full screen first
- while capture is off, in Settings or with the popup's switch for the site. That switch is also
  the way to be rid of the button on a site where it is in the way.
- over a video smaller than 200 by 120 pixels, or one the page keeps invisible
- over a player with links or buttons of the page at each of the four places the button can take
- over a player in a dialog window of the page or inside a web component, and on a page that has
  rewritten itself completely

The picture of your camera, or of a call, has no button either: there is nothing to download.
While the app is not running, neither the button nor **Find video on this page** is there.

When there is nothing to pick, the list says why:

- "No video found on this page". Reload the page and try again: after a reload of the extension,
  or after going back to a page, the extension does not know what the page has loaded.
- "This video needs a login". The list says where to switch your login on; the next part has the
  rest.
- "This page has several videos. Open the one you want on its own page and press the button
  there." The app cannot tell which of them you clicked, and offers none instead of a wrong one.
  **Find video on this page** still offers the first one it finds.
- "Protected video, can't download". The video is encrypted (DRM). Often the button itself reads
  these words and does nothing, and the popup says the same.
- "Live streams are not supported"
- "Otter Download Manager is not running": the app was closed meanwhile.
- "Otter Download Manager did not answer". For a list that comes after a minute and a half, for a row
  you clicked after 20 seconds. The download may have started all the same: look in the app before
  you click again.
- one of the other reasons under [Video](#video)

Good to know:

- You can pick from a list for 10 minutes, and one row of it. After that it says "That list is out
  of date. Press the button again."
- A file goes to the folder for its type, and [Link expired](#link-expired) holds for it, as for
  any download from the browser.
- A file that a page's own script loads piece by piece is not listed. The qualities are the way to
  such a video.
- When the video you clicked is live, protected or needs a login, the list says so and leaves out
  the other files of the page. For a live video, and for one that needs a login, **Find video on
  this page** can still list those.
- On a page that plays an advert first, the qualities can be the advert's. On one that goes on to
  the next video without loading a new page, they can now and then be the video's before. Reload
  the page with the video itself and look again.
- When a list has only `Original · MP4`, the page may have hidden the video's other qualities, and
  the file can be without sound. It can help to reload the page before you press the button.
- A site can turn yt-dlp away when it is asked too often, for example with "The site is limiting
  requests. Try again later." That is the site's answer and not a fault of the app.
- A page can tell that the button is there and that it was pressed. It cannot read the list, and
  it cannot press the button itself. It can make the button invisible and leave it under your
  pointer, though, so that a click of yours meets it. That makes a list; a download still takes a
  click on a row.

### Use my login on this site

yt-dlp looks at a page without any login of yours. For a video that only signed-in people can
watch, open the popup on that site, tick **Use my login on this site**, and look for the video
again. From then on yt-dlp gets the cookies your browser would send to that site, each time you
look for a video there, and downloads the quality you pick with them.

YouTube can flag an account that is used for downloads like this. Leave the box empty there unless
you accept that. A tick on YouTube also counts for YouTube players inside other sites' pages.

To switch the login off, open the popup on the site again and take the tick away. A list that is
already open keeps the login for up to 10 minutes, and a video that has begun keeps it until it is
done or the app is closed.

Good to know:

- The tick counts for one site, the one the popup names. `example.com` and `www.example.com` are
  two sites.
- A ticked site gets its login wherever its player stands, also inside a page of another site. The
  box looks empty there, because it speaks of the outer site. To set or take away the tick for
  such a player, open the player's own site in a tab. When a login is missing, the list of the
  button names that site. The list in the popup does not: it speaks of the outer site, whose login
  is no help here.
- Each browser profile has its own ticks. No list shows which sites are ticked.
- An unfinished video loses the login when the app is closed. If it cannot go on without, it
  fails, as a rule with "This video needs a login". Start it again from its page: that makes a new
  row, and you can delete the failed one.
- The app keeps the login in memory. It never writes it to its list of downloads, and never shows
  it. yt-dlp reads it from a file in `%APPDATA%\otter-download-manager\video-engine\cookies`, which is
  deleted when that run of yt-dlp ends. If the app crashes in between, the file goes when the app
  starts again.
- Some cookies are for one address only, `example.com` but not `media.example.com`. yt-dlp does
  not get such a cookie for a page or a stream on the second one. One limit remains: when the site
  itself leads yt-dlp on from the first to the second, yt-dlp sends the cookie there too, which a
  browser would not.
- For a few rare kinds of stream yt-dlp hands the download to FFmpeg. The login then stands in
  FFmpeg's command line while the download runs, where other programs of the same Windows user can
  read it.
- "This site cannot be used with a login." means that the address is not a normal site name, for
  example a bare IPv6 address.

### Safety

- A file the app downloads is not checked by the browser's own download protection (Safe
  Browsing in Chrome and Brave, SmartScreen in Edge). Your antivirus still sees it like any
  other file. A file the browser has already flagged stays with the browser.
- A file the app took from a browser carries the same "downloaded from the internet" mark the
  browser would have given it. Windows asks before it runs such a program, and Office opens such
  a document protected. **Unblock** in the file's Properties takes the mark off. A drive that
  cannot hold the mark, such as most memory sticks, gets none, as with a browser. A file or a video
  you add in the app yourself carries no mark.
- The files of a torrent carry the mark whichever way the torrent came. The ones you did not choose
  carry it too while they are there.
- No name out of a torrent is used as a path. The app makes names of its own from them, and every
  file of a torrent lands in the folder for torrents.
- A torrent file that is not written as it should be is refused. aria2 gets only torrent files that
  the app wrote itself, from what it read and checked.
- The app reads no `.torrent` file at a `\\server\share` path that is handed to it from outside the
  window. Windows would sign in to that computer with your name to fetch it.
- On Windows 10 a torrent that is named like a device, such as `nul`, keeps nothing to carry on
  from. The app checks what is on the disk instead.
- For each download it offers to the app, also one the app then leaves to the browser, and for
  **Download later**, the extension tells the app the address of the file, the page it came from,
  the cookies the browser has for that address, and the name and version your browser gives to
  every site. For a download it also tells the file's name, kind and size.
  The popup's switch for capture tells it the name of the site.
- The app keeps these cookies encrypted while the download is unfinished, drops them when it is
  done, and never shows them in its window. Their encrypted text can stay in a file beside the
  list of downloads until you quit the app; only your Windows user can decrypt it.
- The app's own requests send the cookies to the site they were given for and to no other, and
  before every later start it checks that the address still leads to that site and nowhere else.
  One limit remains: the engine that does the downloading passes its headers on when a server
  redirects it. If a site begins to redirect a download to another site after the app has checked,
  or while that download is running, the other site gets the cookies too.
- To know which video a tab plays, the extension looks at the headers of the answers that web
  pages, players and page scripts get: the kind of file and its size. It never reads what is in
  those answers. In the page itself it looks at the video players, and at what lies over them, so
  that its button keeps off the page's own. For each tab it notes the streams, the media files
  and the frames with a player, in the browser's memory. These notes go when the tab opens
  another page or is closed, and with the browser.
- About the video in a tab the app is told nothing until you click **Download video** or **Find
  video on this page**. That click sends the app the address and title of the tab, the address of
  the frame the player is in, the address the player you clicked plays, the noted streams and
  files (address, kind, size and the page that asked for them), whether the page has several
  players that cannot be told apart, and the name and version your browser gives to every site. The site's cookies go along only while **Use my
  login on this site** is on for it. Picking a file sends the cookies for that file's address, as
  for any download from the browser.

### Remove it

Before you uninstall the app, switch off **Open magnet links and .torrent files with this app** in
**Settings** > **Torrents**. That takes the app's entries for them out of the registry. The
uninstaller does not. If the app is gone already, see
[Remove the entries for torrents by hand](#remove-the-entries-for-torrents-by-hand).

Remove the extension on each browser's Extensions page, then uninstall the app. The browsers may stay
open. Up to version 0.10.0 the uninstaller left `download-manager.exe` and `app.asar` behind while a
browser with the extension was open, 240 MB in `%LOCALAPPDATA%\Programs`, in the folder
`otter-download-manager` or `download-manager`. Remove the extension, and delete that folder, unless
you have installed the app again and it is in there.

Uninstalling the app leaves its folder
`%APPDATA%\otter-download-manager` behind, with your settings, the list of downloads, the torrent
files of the torrents in the list and the extension; delete that folder if you do not want to keep
them. On a PC that had the app before version 0.10.0 it is `%APPDATA%\download-manager`. The files
you downloaded are not in it. The uninstaller also leaves three small registry entries, one per
browser. Each only names a file in the folder `browser-link` in there, and none does anything once
the app is gone. These commands remove them:

```powershell
reg delete "HKCU\Software\Google\Chrome\NativeMessagingHosts\com.abhijithkm.download_manager" /f
```

```powershell
reg delete "HKCU\Software\Microsoft\Edge\NativeMessagingHosts\com.abhijithkm.download_manager" /f
```

```powershell
reg delete "HKCU\Software\BraveSoftware\Brave-Browser\NativeMessagingHosts\com.abhijithkm.download_manager" /f
```

#### Remove the entries for torrents by hand

Only for an app that was uninstalled with the switch still on. Windows then goes on looking for it
when you click a magnet link or open a `.torrent` file. **Never delete
`HKCU\Software\DownloadManager`, without `Abhijithkm` in it: that key belongs to another program.**
An error that a key or value cannot be found means that there is nothing to remove.

1. See who has magnet links:

   ```powershell
   reg query "HKCU\Software\Classes\magnet" /s
   ```

   Only when the answer shows a command that ends in `download-manager.exe" -- "%1"`, remove the
   entry. Another maker's program can have the same file name; its command ends otherwise.

   ```powershell
   reg delete "HKCU\Software\Classes\magnet" /f
   ```

2. See who has `.torrent` files:

   ```powershell
   reg query "HKCU\Software\Classes\.torrent" /ve
   ```

   Only when the answer shows `Abhijithkm.DownloadManager.torrent`, remove that value:

   ```powershell
   reg delete "HKCU\Software\Classes\.torrent" /ve /f
   ```

3. Remove what is the app's alone:

   ```powershell
   reg delete "HKCU\Software\Classes\Abhijithkm.DownloadManager.magnet" /f
   reg delete "HKCU\Software\Classes\Abhijithkm.DownloadManager.torrent" /f
   reg delete "HKCU\Software\Abhijithkm\DownloadManager" /f
   reg delete "HKCU\Software\RegisteredApplications" /v Abhijithkm.DownloadManager /f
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
10. In the app, **Settings** > **Browser** says **Connected** for this browser.
11. Right-click a zip file or a program the app took from the browser and open **Properties**.
    The General tab says the file came from another computer, and offers **Unblock**.

Once, in any one browser: leave the browser open while the app installs an update (**Restart and
update**). The update goes through, and the extension's button says it is connected again within
a minute of the app coming back. The popup then asks for a reload of the extension; after
**Reload the extension** it no longer does. No check here has installed a real update, so this one
counts.

The video button has a list of its own, also once in each browser:

1. A YouTube video page: the button shows over the player, its list has qualities, and the 1080p
   row gives an MP4 in the Video folder.
2. `https://www.w3schools.com/html/html5_video.asp`: the first row is `This player's file`, and it
   arrives as `mov_bbb.mp4`.
3. `https://hlsjs.video-dev.org/demo/`: rows with heights, and one MP4 file.
4. `https://reference.dashif.org/dash.js/latest/samples/dash-if-reference-player/index.html`,
   after its Load button: rows with heights, and one MP4 file.
5. A video only signed-in people can watch, on a site you have an account on, YouTube left out:
   with the switch on, the video downloads. Without it, the list says `This video needs a login`
   and names the switch, or offers only what the player itself loaded.
6. `https://reference.dashif.org/dash.js/latest/samples/drm/widevine.html`: the button reads
   `Protected video, can't download` and does nothing, and the popup says the same.
7. The popup's `Find video on this page` on page 3 gives the same list.
8. A page of another site with a YouTube video inside it: the button shows over that player, and
   the list is that video's.
9. `https://test-videos.co.uk/vids/bigbuckbunny/mp4/h264/1080/Big_Buck_Bunny_1080_10s_5MB.mp4`
   opened by itself in a tab: the button shows, and the file downloads.
10. With capture switched off for the site in the popup, page 2 shows no button, and
    `Find video on this page` still lists the file. With the app closed, no page shows the button.
11. A page that shows your camera has no button over that picture.
12. Leave page 3 playing for five minutes without touching the browser, then press the button: the
    list still comes.
13. Open the popup and let its tab go to another site while it is open. The popup stays open and
    then speaks of the new site.
14. Put a player in full screen: the button does not show over it. After leaving full screen it
    does.
15. On a computer with a touch screen, tap a player, and once more if no button shows. The button
    shows and goes again about a second after the finger lifts. Tap it in that time: the list
    opens and stays. (Nobody has tried this yet.)
16. A page with a film behind its header and a link at the film's top right corner: the link can be
    clicked, and the button stands somewhere else.

These pages answered on 2026-12-23. When one no longer does, use another public page of the same
kind. The checks of video added by its address are in [Check video by hand](#check-video-by-hand).

## Video

This part is about video added in the app by its address. How the video arrives, and what can go
wrong with it, holds for the browser's button too (see
[Video in the browser](#video-in-the-browser)).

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
files ending in `mp4` under **Settings** > **Folders**). Picture and sound that the site sends apart
are joined into that file. A title is cut to 120 characters, and a title with nothing usable in it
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
- a video that needs a login: "This video needs a login". For an address added in the app yt-dlp
  runs without any login of yours. Start such a video from its page in the browser instead, with
  [Use my login on this site](#use-my-login-on-this-site).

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

The app runs its own copy of yt-dlp, `%APPDATA%\otter-download-manager\video-engine\yt-dlp.exe`. The
copy inside the installed app is the spare: it is put there when there is no copy, when an app
update brings a newer version, and when the copy does not run. FFmpeg and Deno are always the
ones inside the app; a yt-dlp, FFmpeg, Deno or Node that is installed on the PC is never used,
and neither are your own yt-dlp settings and plugins.

When the video engine cannot start, the window says "Video engine could not start". Page
addresses are refused with the same words, and the list in the browser has files only, or these
words when there are none. Videos wait in the queue, and other files download as usual. While a
video waits, **Shut down Windows when downloads are done** waits too. The app tries to start the
engine again by itself: when you add the address of a page or look for video in the browser, 60
seconds after the app's start, and every 6 hours. If the words stay, quit the app from the tray
icon and start it again, and look whether your antivirus has taken `yt-dlp.exe` away.

Sites change often, and yt-dlp changes with them. **Update video engine** in Settings > Video
replaces only that copy, with the newest yt-dlp from yt-dlp's own releases. The app, FFmpeg and
Deno stay as they are.

- It says "Video engine is up to date." or "Video engine updated to <version>.", and the line
  beside the button shows the version and the day of the last check.
- While a video downloads or waits to be started again, or the app looks for video at an address or
  for the browser, it says "Pause the video downloads first". Paused videos do not count.
- While the update runs, videos wait, and a page address is answered with "The video engine is
  being updated. Try again in a moment." The list in the browser says the same when the page has
  no files to offer.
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
2. Delete the file `%APPDATA%\otter-download-manager\video-engine\yt-dlp.exe`. On a PC that had the
   app before version 0.10.0 it is `%APPDATA%\download-manager\video-engine\yt-dlp.exe`. Leave the
   other files in that folder.
3. Start the app. It puts the shipped copy in place, and **Settings** > **Video** shows its
   version.

This lasts for a week: then the weekly update fetches the newest yt-dlp again, as **Update video
engine** does at once. If the newest one still does not work, do the same again.

### Check video by hand

The tests use media they make on this computer and never reach a video site. Go through this list
once with an installed app, version 0.3.0 or newer, and again after a change to the video engine:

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
   the new version, and the line beside it shows today's date.
9. Paste the page of a film on Prime Video. The dialog says "Protected video, can't download", and
   nothing is added. (Another service may give "No video found on this page" or "This video needs
   a login"; what counts is that nothing is added.)

Both stream addresses answered on 2026-12-23. When one no longer does, use another public test
stream of the same kind.

## Torrents

A torrent comes from the PCs of other people who have it and, when it names some, from web servers.
While you download it, parts of it are sent to others from your PC. Read
[What others see](#what-others-see) before the first one.

There are four ways to give the app a torrent:

- Click **Add URL**, paste a magnet link or the web address of a `.torrent` file, and press Enter.
- Click **Add URL**, then **Open a .torrent file**, and pick a file on this PC.
- Click a magnet link or a `.torrent` file on a web page. For the file the browser needs the
  extension (see [Browser capture](#browser-capture)).
- Open a `.torrent` file in Explorer.

A magnet link only names a torrent. The app first has to find somebody who has it, and says
"Looking for the torrent…" meanwhile. **Cancel** or Escape stops the search. After two minutes
without success it ends with "Nobody who has this torrent could be found. Try again later."

Then the dialog shows the torrent's name and its files in their folders, all ticked. Take the tick
off the files you do not want. The box of a folder ticks or unticks all that is in it, and **All
files** does so for the whole torrent. A click on a folder's name opens or shuts it; with more than
100 files they are shut at first. **Find a file** leaves the files with that text in their path, and
the box at the top then ticks or unticks only those. A line under the list counts the ticked files,
such as `3 of 4 files · 58 MB`. Click **Download**. The files of a torrent are never downloaded before
that, whichever way the torrent came. **Download later** and **Back** work as for any download. A
list can be chosen from for 30 minutes; after that the dialog says "That list is out of date. Add
the torrent again."

A torrent from outside the window always brings the window forward, whatever **When a download
starts** in Settings says. While another dialog is open in the window, it waits until that one is
closed.

In the list:

- One torrent is one row. It says how much is there, the speed, the time left, and with how many
  others the app is connected: `12 MB of 58 MB · 6.4 MB/s · 8 s left · 14 peers`. While there is
  nobody, it says `looking for peers`. **Details** in the row's menu shows who they are and how far
  each file is (see [Details of a download](#details-of-a-download)).
- A torrent goes to the folder `Torrents` in your `Downloads` folder, unless Settings says
  otherwise or you choose another folder as you add it. A torrent of one file arrives as that file, one of several files as a folder with its
  name.
- The queue, pause, resume, **Restart**, **Download later** and the schedule work as for a file,
  and an unfinished torrent carries on after a restart of the app. The speed limit holds for all
  file and torrent downloads together.
- When half an hour passes without a byte while the PC is awake, the row fails with "Nobody is
  sharing this torrent right now. Try again later." **Retry** carries on with what is there. While
  other downloads use up the speed limit, that time does not count.
- With a speed limit of about 50 KB/s or less, a torrent beside another download can get nothing
  until that one is done: the first one takes the whole limit. Beside several downloads this
  happens at 100 KB/s too. The torrent waits and does not fail. A magnet link finds no files then
  either: pause the other downloads while you add it.
- **Delete** leaves the files on the disk unless you tick **Also delete the files from disk**. With
  the tick the torrent's own files go, and its folders when they are empty. A file of yours in such
  a folder stays, and the folder with it. Without the tick, what an unfinished torrent leaves can
  have holes in it, and the app cannot carry on with it any more.

### Magnet links and .torrent files in Windows

**Open magnet links and .torrent files with this app**, in **Settings** > **Torrents**, is on
unless you switch it off. The installed app then opens them where no other program does. Where one
does, it keeps them, and Settings says so: "Another program opens magnet links on this PC." or
"Another program opens .torrent files on this PC." To give them to the app, choose Otter
Download Manager for them in Windows, under Settings > Apps > Default apps.

With the switch off, the app takes its entries out of the registry again. A `.torrent` file that
you click in a browser with the extension still opens in the app.

### What others see

Others get two things from you: parts of the torrent, until the download is done, and your PC's
internet address, until you quit the app and for a while after.

Parts of the torrent:

- While a torrent downloads, the parts that are already on your PC are sent to others who want
  them. There is no limit on how much is sent; the speed limit in Settings does not hold for it.
- Sending stops when the download is done. It stops too when you pause or delete the torrent or quit
  the app.

Your PC's internet address is seen by these, the first three in this order:

- **While the app looks for a magnet link's torrent**, before you have chosen anything: the trackers
  the link names, and PCs that have the torrent. A tracker is a server that knows who shares a
  torrent. The app connects to those PCs to get the list of files.
- **From the start of a torrent until it is done**: the trackers and web servers it names, and
  everybody the app exchanges parts with.
- **From the first torrent or magnet link until you quit the app**, also when no torrent is running:
  `router.bittorrent.com`, the way into the DHT, and PCs in the DHT. The DHT is a directory which
  the PCs that share torrents keep together. The app asks those PCs and answers them. To end that,
  click **Quit** in the menu of the tray icon; closing the window is not enough.
- **Everybody who asks for the same torrent**: the trackers and the DHT pass your address on, also
  while the app only looks for a magnet link's torrent. They can keep it for a while after you have
  stopped.

Also good to know:

- Addresses of this PC and of your home network that a torrent names are left out. The app judges
  an address as it is written. It does not notice a public name that leads into your home network,
  or a public server that sends the app on to a device there.
- Windows may ask about `aria2c.exe` the first time. Torrents work with either answer.

### Good to know about torrents

- The files are chosen once. To get another file of a torrent, delete the row and add the torrent
  again.
- A magnet link can fail although others have the torrent. aria2 fetches at most 8 MB of details for
  a link, and a torrent of thousands of files can have more. The search then ends with the same
  words as for a torrent nobody has. Use the `.torrent` file of such a torrent.
- A torrent is sent in pieces, and a piece can run over the end of a file. So a file you did not
  choose can lie in the folder while the torrent downloads. It goes when the torrent is done.
- When the app cannot read a `.torrent` file you click in a browser, or does not get it within 3
  seconds, the file is a download like any other and lands in the folder `Torrents`. A right-click
  on its link and **Download later** saves the `.torrent` file itself too. Open it from there.
- Up to 20 torrents from outside can wait for the window. When one is dropped, because more came or
  because its list is 30 minutes old, a notification says "That list is out of date. Add the torrent
  again."
- For a torrent of several files with a very long name aria2 cannot note how far it is. When such a
  torrent carries on, what is on the disk is checked first. So it is when one of the chosen files
  has gone since the pause: the check finds what is missing, and it is downloaded again.

What is refused, and the words for it:

- a file that is no torrent, or is not written as it should be: "This is not a torrent file" or
  "This torrent file is damaged"
- a torrent that is too much for the app: "This torrent file is too big for this app (16 MB at
  most)" or "This torrent has too many files for this app (5000 at most)"
- a torrent of the newer format (version 2) alone: "This torrent is in a newer format this app
  cannot use". One that has both formats works.
- names the app cannot make a file of: "This torrent has file names this app cannot use", or "The
  path of the folder is too long for this torrent". For the second one, choose a folder with a
  shorter path under **Save to**, or under **Settings** > **Folders** for all torrents.
- a magnet link without a torrent in it, or with one of the newer format alone: "This magnet link
  cannot be used"
- a torrent that is in the list and not done: "This torrent is already in the list"
- a `.torrent` file on another computer (`\\server\share`), opened from outside the window: "This
  torrent file is not on a drive of this PC". **Open a .torrent file** in the Add dialog takes it.

When Windows hands the app a magnet link or a `.torrent` file that it refuses, a notification says
"Download not added", with these words. Other reasons are "Could not read the torrent file", "Could
not save the torrent file" and "This torrent cannot be downloaded".

When a row says "This torrent's file is missing. Add the torrent again, then retry this download.",
open the torrent again until the dialog shows its files. That puts the file back. Close the dialog
with Escape, and choose **Retry** on the row.

What the app does not do:

- send a torrent to others after it is done, or limit what is sent
- change the choice of files after the start, or fetch one file before the others
- show the trackers of a torrent
- look for others in your home network, or over IPv6 in the DHT
- open a port in your router

### Check torrents by hand

No test asks a real tracker, writes the registry or opens the installed app. Go through this list
once with an installed app, version 0.5.0 or newer, and again after a change to torrents. Use
torrents that may be passed on freely, such as the image of Ubuntu or Debian, or a public-domain
item of the Internet Archive.

1. Paste a magnet link into **Add URL**. The dialog says `Looking for the torrent…` and then shows
   the files. After **Download** the row shows peers and reaches `Done`, and the file is in the
   folder `Torrents`. Note what Windows asks about `aria2c.exe`: it may ask once. Torrents work with
   both answers.
2. Click a link to a `.torrent` file in a browser with the extension. The app shows the files, and
   the browser keeps no copy of the `.torrent` file. Look whether the window comes to the front or
   only its button in the taskbar flashes.
3. Open a `.torrent` file in Explorer, on a PC where no other program has them. The app comes
   forward with the files. It does so as soon as the installed app has been started once, without
   signing out of Windows. On a PC where another program has them, Settings says
   `Another program opens .torrent files on this PC.` and that program opens it. Choose Otter
   Download Manager for `.torrent` under Settings > Apps > Default apps: now the app opens it, and
   Settings no longer says so.
4. Click a magnet link on a web page. The browser asks whether to open a program, and the app comes
   forward, looking for the torrent. Where other programs can open magnet links too, Windows may
   first ask which one. Do this once with the app running and once after **Quit**.
5. Click **Add URL** and **Open a .torrent file**. Windows shows its window for picking a file, with
   `.torrent` files only. Pick one: the app shows its files.
6. Untick some files of a torrent of several files. Only the ticked ones arrive.
7. While a torrent runs, choose **Details** in its menu. **Peers** lists the others with their
   programs and speeds, **Files** how far each file is, and the map in **Overview** fills up. Click
   another row: the panel shows that one.
8. Add a torrent with another folder under **Save to**, on another drive if there is one. The line
   under the field names the free space Windows shows for that drive, and the files arrive there.
9. Pause a torrent, quit the app from the tray, start it again and resume the torrent. It carries
   on.
10. Put a file of your own into the folder of a torrent, then delete the torrent with its files. The
    torrent's files are gone, and yours is still there.
11. On a PC where no other program has magnet links: switch off **Open magnet links and .torrent
    files with this app**. `reg query "HKCU\Software\Classes\magnet"` finds nothing, and Otter
    Download Manager is no choice under Default apps any more. Switch it on again: both are back. What
    `reg query "HKCU\Software\DownloadManager"` says is the same throughout: that key is another
    program's.
12. On a PC where another torrent program has magnet links, Settings says so, and that program still
    opens them.
13. Switch the speed limit on. The torrent keeps to it.
14. Tick **Download later** on the list of files. The torrent waits for the schedule.
15. Paste a magnet link that names no tracker. Its torrent is found within two minutes. One that
    nobody has ends with `Nobody who has this torrent could be found. Try again later.`
16. Start a program out of a torrent from Explorer. Windows asks first.
17. Remove the app after Windows has asked about `aria2c.exe`. Look whether a firewall entry for
    `aria2c.exe` stays: Windows Security > Firewall & network protection > Allow an app through
    firewall.

## Updates

The installed app updates itself from this repository's releases.

- With **Update automatically** on (the default), it looks 10 seconds after it starts and every
  6 hours after that. A newer version is downloaded in the background and installed when you
  quit the app. The app never restarts by itself. **Restart and update** in Settings installs it
  right away; running downloads pause and continue after the restart.
- With it off, the app does not look by itself. **Check now** in Settings says whether a newer
  version exists. Nothing is downloaded or installed until you click **Download** and then
  **Restart and update**.
- An update that is ready is not installed on the quit that follows **Shut down Windows when
  downloads are done**. It is installed the next time you quit the app.
- While an update is being installed, the browsers cannot reach the app: each open browser runs
  a small helper from the app's own files, and the app holds those helpers back until it has
  started again. The extension finds the app again within a minute after that, or with the next
  download.
- The browsers may stay open for all of this, also when you run an installer yourself (the Setup
  file from the releases page, to reinstall or to go back a version). An installer up to 0.10.1 may
  then say that the app is running, although only those helpers do: click **OK**.
- If an update stops with "Failed to uninstall old application files. Please try running the
  installer again.: 2", the installed version is still whole: the installer puts back what it has
  moved. Click **OK**, start the app from the Start menu, and update to version 0.10.2 or later.
  Installers up to 0.10.1 stopped so when exactly one browser with the extension was open, because
  they overlooked its helper.

The installer is not signed. An update is accepted only when its SHA-512 matches the one in the
release's `latest.yml`, so the safety of an update rests on who can publish releases in this
repository. Updates do not work when the app is run from source with `npm run dev`.

## Test

```powershell
npm test
```

Some tests start the real `aria2c.exe` against a server on this computer. They are skipped when
`resources/bin/aria2c.exe` is missing, so run `fetch-tools.ps1` first to run all of them.

The tests of torrents make their own torrents. A small tracker and a second `aria2c.exe` that shares
them run on `127.0.0.1`, and no test asks a tracker or a PC anywhere else. To try the app with
torrents in the same way, set `DM_TORRENTS_THIS_PC_ONLY` to `1` before you start it. Of a torrent it
then keeps only the addresses on this PC, the DHT is off, and `aria2c.exe` listens on `127.0.0.1`
alone:

```powershell
$env:DM_TORRENTS_THIS_PC_ONLY = '1'
npm run dev
```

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

- `otter-download-manager-<version>-setup.exe`, the installer. It installs the app for the current
  user with `aria2c.exe`, `yt-dlp.exe`, `ffmpeg.exe`, `ffprobe.exe` and `deno.exe` inside, so
  the computer it is installed on needs neither Node.js nor the set-up steps above. It is not
  signed, so Windows SmartScreen asks before running it.
- `otter-download-manager-<version>-setup.exe.blockmap`, which lets an update download only the parts
  that changed.
- `latest.yml`, which names the version and the SHA-512 of the installer. The app reads it to
  find out whether a newer version exists.

The video programs make the app much larger. Unpacked (`dist\win-unpacked`), the app folder is
about 709 MB, of which its tools folder `resources\bin` is about 335 MB. The installer of 0.13.0 is
228 MB, against 117 MB for 0.2.0, which came without yt-dlp, FFmpeg and Deno. These two are the
sizes Windows and the browsers show, where 1 MB is 1,048,576 bytes.

The packing step stops with "could not open file" when the path of the project folder is longer
than about 170 characters. Move the project to a shorter path, or map the folder above it to a
drive letter with `subst`, run `npm run build` in the real folder, then run
`npx electron-builder --win --publish never` from the mapped one.

The icon of the app, the installer, the tray, the notifications, the extension and the website is
drawn from one file, `build/icon.svg`. After changing it, run `npm run icon`. That writes
`build/icon.png`, `resources/icon.png` and three files in `website/assets`. They are kept in the
repository, so a build does not need this step.

People read the name Otter Download Manager. Windows and the browsers know the app by older names,
which must stay: the app id `com.abhijithkm.download-manager`, `download-manager.exe`, and what the
browser link and the magnet links are registered under. With another one an update would become a
second app beside the first.

The folders got the new name in version 0.10.0, on new PCs only. The installer puts an update into
the program folder the app is in already, and the app goes on using the data folder that has its
list (`src/main/data-folder.ts`). The repository was called `new-download-manager` until then.
GitHub leads the old address here, and apps up to version 0.9.0 find their updates that way. Never
make another repository of that name: it would end that.

The programs by others that the installer carries are listed in
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

### Try a built copy

`dist\win-unpacked` holds the app as the installer brings it. **On a PC with the installed app, do
not start it from there as it is.** When a copy sets up notifications, Electron writes that copy
into the shortcut **Otter Download Manager** in the Start menu, whatever data folder the copy has. From
then on the shortcut opens the copy and not the installed app.

Pack the copy under another name and with another app id, which leaves that shortcut alone, and give
it a data folder of its own:

```powershell
npm run build
npx electron-builder --win --dir --publish never "--config.productName=Otter Download Manager Rehearsal" "--config.appId=com.abhijithkm.download-manager.rehearsal"
.\dist\win-unpacked\download-manager.exe "--user-data-dir=$env:TEMP\download-manager-try"
```

Without `--user-data-dir` a copy counts as the installed app: it opens your real list, and takes the
browser link, the magnet links and the `.torrent` files for itself.

Afterwards delete the shortcut **Otter Download Manager Rehearsal** from the Start menu.

If the shortcut of the installed app does open a copy, put the one from the desktop in its place, in
`%APPDATA%\Microsoft\Windows\Start Menu\Programs`. The installed app probably does the same by
itself when it next sets up notifications; that was not tried. Running the installer over the
installed app does not help: it leaves a shortcut that is there as it is.

## Make a release

Installed apps update from the newest release of this repository, so a release is what ships a
new version.

1. Raise `version` in `package.json` (and the two matching lines at the top of
   `package-lock.json`), commit and push.
2. Build the installer as above. Do not start the app from `dist\win-unpacked` to try it: see
   [Try a built copy](#try-a-built-copy).
3. Make the release. The tag is the version with a `v` in front, and all three files go in:

   ```powershell
   gh release create v0.13.0 dist/otter-download-manager-0.13.0-setup.exe dist/otter-download-manager-0.13.0-setup.exe.blockmap dist/latest.yml --title "Otter Download Manager 0.13.0" --notes "What changed"
   ```

4. Look at the [website](#website) a few minutes later. It takes the new release by itself: the
   workflow Website runs when a release is published. The page then shows the new version, and
   its button gives the new installer. If it does not, start the workflow by hand:

   ```powershell
   gh workflow run website.yml --ref main
   ```

A release without `latest.yml` is invisible to installed apps. A draft or a pre-release is not
offered to them either, and the website's build refuses it. The repository has to be public: the
app reads the releases without signing in.

## Website

<https://abhijithkm.space/otter-download-manager/> is the page where people download the installer
and read how to set the app up. It is the GitHub Pages site of this repository.

Its files are in `website`: `index.html`, `styles.css`, `script.js` (the small demo of the video
button, and nothing else) and the pictures in `website/assets`. As it stands there, the page names
no version, and its download button leads to the
[latest release](https://github.com/abhijithkm/otter-download-manager/releases/latest).

The build, `scripts/build-website.mjs`, copies `website` to a folder of its own, asks GitHub for
the newest release, and fills in what the page shows of it: the installer's own address for the
download button, the file's name, the version, the size, the date, and the SHA-256 when the
release states one. When it cannot read the release, or cannot fill the page, it stops with the
reason, and nothing is published.

The workflow `.github/workflows/website.yml`, named Website, runs the build and publishes the
result. It runs on a push to `main` that changes `website`, the build script or the workflow
itself, when a release is published, and when it is started by hand. Only `main` may publish, and
the run of a release is on its tag, so that run only starts the workflow once more on `main`.

To look at the page on this computer, build it from the answer of GitHub that is kept for the
tests. That build asks GitHub nothing:

```powershell
node scripts/build-website.mjs --release tests/fixtures/latest-release.json
```

Then open `dist/website/index.html` in a browser. Without `--release` the build asks GitHub, and
`--out <folder>` names another folder. It empties that folder first, and refuses one that has
files it did not write itself, and `dist` with the installers.

The page loads nothing from other servers: no fonts, scripts, pictures or counters. Its links to
GitHub are links only. The tests in `tests/main/website-page.test.ts` hold it to that, and
`npm test` runs them.

## Where things live

On a PC that had the app before version 0.10.0, read `%APPDATA%\download-manager` for
`%APPDATA%\otter-download-manager`, here and everywhere above.

| What                                 | Where                                                                                                                                                                                                                                                                                                   |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Finished files                       | Your `Downloads` folder, in `Video`, `Music`, `Documents`, `Programs`, `Archives`, `Torrents` or `Other`, unless Settings says otherwise. A torrent of several files has a folder of its own in `Torrents`                                                                                              |
| A download in progress               | The same folder, with an `.aria2` file beside it until it is done. For a torrent of several files the `.aria2` file is in the torrent's own folder                                                                                                                                                      |
| A video in progress                  | Its parts in a folder of its own inside `.video-parts` in the same folder, until it is done                                                                                                                                                                                                             |
| The video engine                     | `%APPDATA%\otter-download-manager\video-engine`: the copy of `yt-dlp.exe` that runs, `yt-dlp.previous.exe` after an update, yt-dlp's cache and temporary files, the engine's notes on its programs and its checks, and `cookies`, which holds a site's login only while a program of the engine uses it |
| The list of downloads, settings      | `%APPDATA%\otter-download-manager\downloads.db` (SQLite)                                                                                                                                                                                                                                                |
| What the app keeps of torrents       | `%APPDATA%\otter-download-manager\torrents`: the torrent file of each torrent in the list, and of each you only looked at, until the first start when no row needs it; what a search for a magnet link has found so far, in `incoming`; and `dht.dat`, aria2's list of other PCs to ask                 |
| A downloaded update, until installed | `%LOCALAPPDATA%\otter-download-manager-updater`                                                                                                                                                                                                                                                         |
| The browser extension                | `%APPDATA%\otter-download-manager\extension`, copied there from the app each time it starts                                                                                                                                                                                                             |
| The browser link                     | `%APPDATA%\otter-download-manager\browser-link`: the launcher the browsers start, its manifest, `link.json` while the app runs, and a file named `updating` while an update is installed and after the app is uninstalled                                                                               |

A PC that had the app before version 0.10.0 keeps the old folder in `%APPDATA%`, also when the app is
uninstalled and installed again. To give it the new name, choose **Quit** in the tray, close the
browsers, which use the folder too, rename it to `otter-download-manager` and start the app: the list
and the settings are there as before. Then [load the extension](#load-the-extension) again in each
browser, from the new folder.

Nothing is overwritten: a second file with the same name is saved as `name (1).ext`. The folder of
a torrent gets its number at the very end, as in `Ubuntu 24.04 (1)`.

## How it is built

- `src/main` is the Electron main process. It owns the database (`store`), the queue
  (`downloads/manager.ts`), which gives each download to its engine, and the two engines:
  `engine/aria2` starts `aria2c.exe` and talks to it on `127.0.0.1` with a secret made new at
  each start, and `engine/ytdlp` runs one `yt-dlp.exe` per video, reads its progress line by
  line and writes a site's login into a file for it (`cookies.ts`). `video` asks yt-dlp what an
  address offers and turns the answer into the quality list (`choices.ts`, `service.ts`), makes
  the list for a browser's tab (`tab.ts`), and keeps the engine's copy of yt-dlp in place and up
  to date (`tool.ts`). Settings are checked there (`settings`), and so are the schedule and the
  shut-down countdown (`schedule`), the updater (`updates`, on top of `electron-updater`) and the
  tray, notifications and command line (`index.ts`, `shell`).
- `src/main/torrent` is what the app itself knows of torrents. It reads torrent files and magnet
  links and writes the torrent file aria2 gets (`meta.ts`), decides which addresses a torrent may
  name (`addresses.ts`) and where each file goes (`layout.ts`), and searches, keeps and offers
  torrents (`service.ts`). `waiting.ts` holds the torrents from outside until the window has shown
  them, and `links.ts` makes the app the program for magnet links and `.torrent` files, through
  `shell/reg.ts`. What is special about a torrent's row is in `downloads/torrent-rows.ts`, and
  `files/prune.ts` clears away empty folders.
- `src/preload` gives the window a small, typed set of calls. The window has no access to Node.
- `src/renderer` is the window, written in React. All colours and sizes are in
  `src/renderer/src/theme.css`, each colour as a token with a light and a dark value; a test
  finds a colour that has only one. It also checks the contrast of the pairs it lists: add yours
  there. The main process tells Electron the theme chosen in Settings, and the page only asks
  `prefers-color-scheme`. The window has no Windows title bar: a strip at the top of the page drags
  it, and Windows draws its three buttons over that strip. The main process holds the strip's
  height, and its colours for both themes, in `src/main/shell/chrome.ts`, and a test keeps the two
  files in step.
- `src/shared` holds the types both sides use. `src/shared/capture.ts` is what the app and the
  extension share: the extension's fixed ID, the messages between them and the capture rules.
- `src/extension` is the browser extension (Manifest V3): the decision whether to offer a
  download (`decide.ts`), the offer itself (`capture.ts`), the link to the app (`link.ts`), which
  answers of a tab are video (`media.ts`), what each tab has shown (`tab-media.ts`), the
  questions about a tab's video (`video.ts`), the popup, and `wire.ts`, which joins them to the
  browser. A small script runs in each page: it notices a click with `Alt` held and draws the
  button over the player (`page/`). `npm run build:extension` builds it all into
  `out/extension`; `npm run dev` and `npm run build` do that too.
- `src/main/capture` is the app's side of it. The browser starts a small relay
  (`src/main/native-host.ts`, `relay.ts`) through a launcher the app writes and registers
  (`register.ts`). The relay passes messages over a pipe on this computer (`link.ts`), every
  message is checked (`messages.ts`), and `service.ts` answers the offers and the questions about
  a tab's video. A finished file from a browser, and each file of a torrent, gets its "downloaded
  from the internet" mark in `src/main/files/internet-mark.ts`.
