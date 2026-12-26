# The landing page: design note

24 December 2026

## Why the page exists

The app was built for one person. Now it is to be shared, so that others can download the
installer and use it. A release page on GitHub is written for developers: it lists three files and
explains none of them. The landing page is one page where a person gets the installer and learns
to set the app up, the browser connection included.

Its address is <https://abhijithkm.space/new-download-manager/>. It is the GitHub Pages site of
this repository, served from the folder `/new-download-manager/`, so every link to one of the
page's own files is relative.

## Who reads it

People who got the link from the owner. They sit at a Windows PC, or see the page first on a
phone. Most are not developers and do not know the app, and many are not native English speakers.
They ask four things:

- What is it?
- Can I trust it?
- How do I install it?
- How do I get the video button into my browser?

The page has one job: the installer gets downloaded and the app gets set up.

## The outline

The owner approved this outline. The sections, their order and the headline are fixed. How each
section is drawn was left open.

```
[icon] Download Manager                          GitHub
Faster downloads for Windows. Video too.
[ Download for Windows ]   version · size · Windows 10/11
[ real screenshot of the app ]
What it does: faster downloads, video from web pages,
  browser capture, speed limit and schedule, folders by type
Install in 3 steps, with the Windows warning explained
Connect Chrome, Edge or Brave, with pictures
Questions · licences of the included programs
```

When the app learned torrents, "What it does" got one more entry, Torrents, after the video from
web pages. It says in words what others get, and that they can see the reader's internet address.
Its picture is the app's own Add dialog at its step with the files: a made-up torrent of
somebody's own field recordings, six files with their sizes, four of them ticked. It is cut to the
dialog, as the other pictures are cut to what is spoken of, and there is one cut for all screens:
a narrower one would lose the sizes or the buttons, and on a phone the names of the files can
still be read.

## The promises

- No tracking: no counters and no analytics.
- Nothing is loaded from another server. Fonts, scripts, styles and pictures all come from the
  page's own folder, and the fonts are the ones on the reader's device. A link to GitHub is a
  link, not a load.
- The owner's email address is not shown, and no person is named.
- The page says "Free for personal use". The project has no licence file, so the page does not
  call it open source. The code is public, and the page links to it.
- The page is open about five things a reader could otherwise meet as a surprise:
  - The installer is not signed, so Windows shows "Windows protected your PC". The page says why
    and what to choose, and how to compare the SHA-256 of the downloaded file.
  - The extension is in no store. It is loaded by hand, with the browser's developer mode on.
  - The app updates itself unless **Update automatically** is switched off in Settings.
  - Parts of a torrent are sent to others while it downloads, and they can see the reader's
    internet address. Sending stops when the download is done. Being seen does not: `aria2` stays
    in the torrents' network until the app quits. So the page says only of the sending that it
    stops.
  - With the first torrent, Windows may ask whether `aria2c.exe` may use the network. The page
    says what that program is, and that torrents work with either answer.
- The download button always gives the newest release.
- The page uses the app's own colours, pale blue and white, and is light only.
- The page claims nothing the README does not say. It promises no site by name, compares the app
  with no other product, and does not call it the fastest, or safe.
- All of the page can be read, and the download works, without JavaScript. A script may only add.
- The page works from 360 to 1920 pixels wide, respects reduced motion, keeps keyboard focus
  visible, and weighs less than 1.5 MB with its pictures.

## Three designs

Three designs were made from the same outline, the same facts and the same rules, each around one
idea.

1. **The bar of eight parts.** The page shows what the app does to a file: a download drawn as a
   bar of eight parts, one for each connection the app opens at first.
2. **The video button to try.** The page carries a small demo of the **Download video** button,
   which the reader can use before installing anything.
3. **The quick-start guide.** The page reads like a printed quick-start guide, with numbered
   figures. It puts the two set-ups, the installer and the extension, in front.

The owner looked at a draft of each and chose the second. It shows in a few seconds what sets this
app apart from the browser's own downloads: the button on the video, the list of qualities, and
the download in the app's list. The demo is drawn in the page itself and says that nothing is
downloaded. Without JavaScript it is a still picture of the open list.

The finished page was then read through four lenses:

- a newcomer, who does not know the app and reads the page for the first time: is it clear what
  this is and what to do next?
- facts: does every sentence hold against the README, and is anything claimed that is not there?
- accessibility: contrast, headings, alt texts, keyboard, small screens, reduced motion, the page
  without JavaScript.
- safety: does anything on the page mislead, ask for more trust than the app has earned, show
  something private, or load from elsewhere?

## How the release facts get in

The page in its source form, `website/index.html`, is right as it stands. Its button links to
`https://github.com/abhijithkm/new-download-manager/releases/latest`, and it shows no version,
size, date or checksum. Nobody types those in by hand.

The places are marked in the page:

- every download link carries `data-release="installer"`;
- the version, the size, the date, the SHA-256 and the file's name each have an empty, hidden
  element: `data-release="version"`, `"size"`, `"date"`, `"sha256"` and `"file"`;
- text that only makes sense with these filled in sits in an element with `data-release-shown`,
  hidden too.

The build, `scripts/build-website.mjs`, asks GitHub for the newest release. It takes the one file
named `download-manager-<version>-setup.exe`, gives every download link that file's own address,
writes the facts into the marked places and unhides them. The size is in the unit Windows and the
browsers show, so 239,504,804 bytes read `228 MB`. A release without a SHA-256 leaves the
checksum's places hidden.

The build stops, and publishes nothing, when something is not as expected: a draft or a
pre-release, no installer or two, an address that is not under this repository's releases, a
page without the download link, or a marker it does not know. A page that cannot be filled must
not go out by accident.

The workflow Website (`.github/workflows/website.yml`) runs the build and publishes the result to
GitHub Pages: on a push to `main` that changes the page, the build script or the workflow, when a
release is published, and when it is started by hand. GitHub lets only `main` publish the page, and
the run of a release is on its tag, so that run does one thing: it starts the workflow once more on
`main`. So a new release reaches the page without anybody editing it.

## What is left out

- No listing in a browser store. The extension stays loaded by hand.
- No signing of the installer. The Windows warning stays, and the page explains it.
- No other systems. The app is for Windows 10 and 11, and the page says so where a phone reader
  sees it at once.
- No analytics, so nobody will know how often the page is read.
