# Video Button Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A "Download video" button over a page's player, and "Find video on this page" in the extension's popup, show the video's qualities and hand the chosen one to the app; "Use my login on this site" lets the video engine use the browser's login for a site.

**Architecture:** The extension's worker only watches: it notes, per tab, the media answers the browser gets (lists of stream pieces, and whole media files). A script in the page puts the button over `<video>` elements. A click sends the app the tab's address and the tab's notes; the app asks `yt-dlp` about the page and the noted streams at the same time, adds the noted files as rows, and sends back one list. The chosen row becomes a video download (`yt-dlp`) or a captured file (`aria2`). Everything a browser sends is checked in the app's main process before it is used.

**Tech Stack:** as plan 1, and the browser's `webRequest` (observing only), `webNavigation`, `storage` and `cookies` calls; Vitest with jsdom for the script in the page. No new packages and no new programs.

**Spec:** `download-manager-design.md` (sections 5.2, 7.4, 7.7, 8, 10, 12)

**This is plan 2 of 2 for the design's video step.** It is built after plan 1, `2026-12-23-video-engine.md`, and on what plan 1 produced. Read plan 1's decisions first, and the rulings its builder made: where a ruling changed one of plan 1's interfaces, this plan uses it as built and says so in its own ledger.

## Decisions the design left to the builder

Each is a call made in this plan. The last task writes them into the design.

- **No new protocol version.** The app's `state` message says whether the app has video (`video: true`). The extension shows the button and the popup's video part only then, so an older app is never asked and nobody waits for an answer that cannot come. An older extension ignores the new field and the new messages, as the design's protocol rule says.
- **Private windows:** the manifest gets `"incognito": "not_allowed"`: the extension cannot be switched on for private windows at all. The browser's response events carry no mark for a private window, and its cookies would be read from the wrong store. Downloads in a private window already stayed with the browser; what changes is that "Download later" is no longer on the link menu there.
- **How the worker watches:** `webRequest.onResponseStarted` with the response headers, observing only. It also fires for answers from the browser's disk cache, which `onHeadersReceived` is not promised to do. The browser's documentation was read for this on 2026-12-23; no test drives a real browser, so the hand list is what confirms it.
- **What is a stream:** an answer whose type is `application/vnd.apple.mpegurl`, `application/x-mpegurl`, `audio/mpegurl`, `audio/x-mpegurl` or `application/dash+xml`, or whose address ends in `.m3u8` or `.mpd` and is not a web page.
- **What is a file:** an answer to the browser's own player (request type `media`), or a page or frame that is itself a video or sound file. A media file is known by who asked for it, not by its ending: the pieces a page's script fetches for a stream have media types and media endings too, and none of them is a whole file. This is the design's "fragments do not flood the list".
- **The threshold the design left open:** a file whose size is known and under 102400 bytes (100 KB) is ignored: page sounds and tiny loops. A file of unknown size is kept. Pieces a player loads itself (`video/mp2t`, `video/iso.segment`, addresses ending in `.ts`, `.m4s`, `.m4f`, `.cmfv`, `.cmfa`, `.cmft`) are ignored whatever their size.
- **What a tab remembers:** at most 8 streams (the first ones seen stay: a stream's main list is asked for first) and 12 files (the newest stay), in the browser's session storage, so they outlive the worker being put to sleep and are gone when the browser closes. A page load empties them. So does a change of the tab's address to another site or another path without a load. A change of only the part after `?` or `#` keeps them: many sites tidy their address right after loading.
- **Who is asked:** `yt-dlp` about the page (and, for a player inside a frame, about the frame's address first) and about the first two streams of the tab, all at once, four programs at most. The first of them that has video, in that order and not by speed, gives the qualities. Noted files become rows of their own, at most four.
- **"This player's file":** when the player under the button plays a plain file, that file is the first row and the one chosen first, unless `yt-dlp` knows the page's site by name (its answer does not come from its general page reader). On a page with many clips this is what makes the button download the clip it sits on.
- **Streams the browser saw** are asked about and downloaded with the `Referer` and `User-Agent` the browser used. Pages are asked without either: `yt-dlp` knows better what a site expects.
- **Cookies for a file** are read when its row is picked, for that file's address only, and travel like a captured download's: sealed on the row until it is done.
- **A file row is a captured download:** one certain file, with the "Link expired" rules and the mark of a file from the internet. A quality row is a video download as in plan 1, with the tab's page as its source page.
- **"Use my login on this site":** the switch and its list of sites live in the extension, because a login belongs to one browser profile. With it on, an ask carries the cookies the browser would send to that page. The app keeps them in memory only, never in its database. The video engine writes them to a file of its own for each program it starts and deletes the file when that program ends; leftovers go at its next start. Cost: an unfinished video that used a login carries on without it after the app was closed, and fails with "This video needs a login"; it is started again from its page.
- **Where the button shows:** over a `<video>` that has loaded, is at least 200 by 120 on screen and does not show a camera or a call, while the pointer is over it. Not in full screen, and not on a player the page keeps inside a shadow root of its own: the popup's "Find video on this page" covers those. The button follows the capture switch: with capture off in Settings, or off for the site, no button is drawn. That is also the way to be rid of it on a site where it is in the way. The popup's button works all the same.
- **The page cannot use the button:** it is drawn inside a closed shadow root, acts only on clicks the owner made (`isTrusted`), and the script in the page sends the worker no address except the one its player is playing, which becomes a row only.
- **Protected video:** a player that reports encrypted media turns its button into "Protected video, can't download". The popup says the same when any frame of the tab has such a player. When `yt-dlp` says the site of the player's page protects its video, nothing of the tab is offered. When a stream turns out to be protected and nothing else is left to offer, the list says so too.
- **Left out:** "Download later" in the browser's video list. The capture rules about blocked types and small files do not apply to a video the owner asked for.
- **New permissions:** `webRequest`, `webNavigation` and `storage`. A browser takes up the changed extension when it starts again, or with the reload button on its Extensions page.

## Global Constraints

- Plan 1's Global Constraints hold here too, except "without cookies or any browser login": a login now reaches `yt-dlp`, only through the cookie file described above.
- No way around protection, as in plan 1. A protected video is refused with exactly `Protected video, can't download`.
- A login's cookies are never written to the database, a log, a notification or the window. A file's cookies are sealed on the row as a captured download's are. No cookie is part of a command line: a login goes in a file named by `--cookies=<file>`.
- Everything a browser sends is checked in `parseMessage` before anything acts on it: addresses are `http` or `https` and at most 8192 characters, texts have no control characters, counts are whole numbers of zero or more, lists have a largest length. The script in a page sends the worker no address but its player's own.
- The script in a page stays one plain script. `content.ts` and the files in `src/extension/page/` import only from each other; nothing else imports them. A word both sides use is written out on both.
- Exact words: `Download video`, `Protected video, can't download`, `Looking for video…`, `Starting…`, `Download started`, `No video found on this page`, `Find video on this page`, `Use my login on this site`, `YouTube can flag an account that is used for downloads like this.`, `Switch on "Use my login on this site" in the extension's popup and try again.`, `This player's file`, `Download Manager is not running`, `Download Manager did not answer`, `This version of Download Manager cannot download video. Update the app.`, `That list is out of date. Press the button again.`, `The browser sent something this app cannot use`, `Could not add the download`.
- Numbers: a file under 102400 bytes is ignored; a tab keeps 8 streams, 12 files and 10 frames with a player; an ask names 1 or 2 pages, at most 20 media and at most 300 cookies in at most 600000 bytes; a title is cut to 300 characters; the app asks about at most 2 pages and 2 streams at once and lists at most 4 files; the extension waits 90000 ms for a list and 20000 ms for a pick; the app remembers an ask for 10 minutes and 10 asks per browser, the worker its newest 10; the button needs a video of 200 by 120, looks at the pointer every 100 ms, asks the worker again after 5000 ms, hides 800 ms after the pointer left, sits 8 px inside the corner, and shows `Download started` for 1500 ms.
- What the video engine may delete grows by one thing: files directly inside `<userData>\video-engine\cookies`.
- Tests and checks never start a real browser with the owner's profile, never write the registry, never run the installer, and reach no address but `127.0.0.1`.
- ESLint: every function declaration has a return type; `eslint.config.mjs` is not edited. Plain words in every message.
- Branch `video-capture`. Commits carry the personal identity already set in this repository, no attribution lines. Nothing is pushed.

## Review Focus

- A page with several videos, with an advert before the video, or that goes from one video to the next without loading a page: the list belongs to the player that was clicked whenever that player plays a plain file. What no test covers: a site that changes only the part of its address after `?` or `#` between two videos can leave the earlier video's stream in the list, and an advert that is itself a stream is seen first. (Tasks 3, 5, 7)
- What a browser sends that the extension never would: a cookie for another site, an address that is not a web address, a `here` that names a stream, a pick of a row that was never offered, a list far too long. None of it is used, and the ask is answered in plain words. What no test covers: a message of more than 1 MB, which ends the connection before any check; the worker's cut of the login is what prevents it. (Tasks 1, 6, 7)
- A login: its cookies stand in a file only while a program runs, are never in the database or the window, and a file left by a crash is gone at the next start. What no test covers: another program on the PC, such as an indexer or a virus scanner, reading the file while it is there. (Task 4)
- The worker put to sleep and woken: the tab's notes are still there, two answers arriving together both count, an ask whose answer never comes ends in plain words. What no test covers: a real browser stopping the worker while an ask waits; the hand list does. (Tasks 3, 7)
- The button in a real page: it does not react to a click the page's script made, does not show over a camera picture, lets no click through to the player under it, and the page cannot read its list. What no test covers: real players, such as YouTube's, one inside a page's shadow root, or full screen; the hand list does. (Task 8)

---

**Every task:** tests are written first and seen to fail. A task ends with `npm test` (whole suite green), `npm run typecheck`, `npx eslint .` and `npx prettier --check src tests scripts`, then its commit.

### Task 1: The words the two sides add

**Files:**
- Modify: `src/shared/capture.ts`, `src/main/capture/messages.ts`, `src/main/capture/service.ts` (the `state` message only), `src/extension/link.ts`
- Test: `tests/main/capture-messages.test.ts`, `tests/main/capture-service.test.ts`, `tests/main/extension/link.test.ts`

**Interfaces:**
- Produces, `capture.ts` (`PROTOCOL` stays 1):

```ts
/** How long a browser waits for the list after it asked about a tab's video. */
export const VIDEO_ANSWER_MS = 90000
/** How long it waits to hear that a chosen row was added. */
export const VIDEO_ADD_MS = 20000

/** A media answer a browser saw in a tab. */
export interface SniffedMedia {
  /** stream: a list of stream pieces (HLS or DASH). file: one whole media file. */
  kind: 'stream' | 'file'
  url: string
  /** In small letters, without parameters. null when the server named none. */
  mime: string | null
  totalBytes: number | null
  /** The page or frame that asked for it. It decides the Referer. */
  from: string | null
}

/** One cookie of a site, as the browser holds it. */
export interface SiteCookie {
  /** In small letters, without a dot in front. */
  domain: string
  /** true: only this very host gets it. */
  hostOnly: boolean
  path: string
  secure: boolean
  httpOnly: boolean
  /** Whole seconds since 1970. null: it goes when the browser closes. */
  expires: number | null
  name: string
  value: string
}

/** One row of the list a browser shows for a tab's video. */
export interface VideoRow {
  /** "1080p · MP4 · 58 MB" */
  line: string
  /** The row's place in the ask's media list when it is a file the browser saw; null for a quality. */
  media: number | null
}

// ExtensionMessage gains
| { type: 'video'; askId: number
    /** The tab's own address. */ tab: string
    /** The tab's title. */ title: string
    /** What to ask the video engine about, the most likely first. */ pages: string[]
    media: SniffedMedia[]
    /** The place in media of the file the clicked player plays. */ here: number | null
    userAgent: string
    /** null: the login switch is off for these sites. */ login: SiteCookie[] | null }
| { type: 'videoPick'; askId: number
    /** The row's place in the list. */ choice: number
    /** The browser's cookies for the row's file; '' for a quality. */ cookie: string }

// AppMessage: 'state' gains video, and three messages are new
| ({ type: 'state'; protocol: number; video: boolean } & CaptureRules)
| { type: 'videoOffer'; askId: number; title: string; rows: VideoRow[]; preferred: number }
| { type: 'videoNone'; askId: number; message: string; protected: boolean }
| { type: 'videoAdded'; askId: number; ok: boolean; message: string }
```

- Produces, `messages.ts`: `parseMessage` knows `video` and `videoPick`; `askOf(raw: unknown): { type: 'video' | 'videoPick'; askId: number } | null`, what a message that failed its checks was about, read the way `offerIdOf` reads an offer's number. Limits: a title 300 characters, 2 pages, 20 media, 300 cookies, a cookie's name and value 4096 characters each, its path 1024, its domain 253.
- The checks for `video`. Refused as a whole (`null`): `askId` is no count; `tab` is no web address; `title` is not plain text within its limit (empty is fine); `pages` is not a list of 1 or 2 web addresses, or names one twice; `media` is not a list of at most 20 entries, or one entry is not `{ kind: 'stream' | 'file', url: a web address, mime: null or plain text of at most 200 characters, totalBytes: null or a count, from: null or a web address }`; `here` is neither `null` nor the place of a `file` entry; `userAgent` is not plain text within its limit; `login` is neither `null` nor a list of at most 300 entries. `mime` is put in small letters.
- A cookie in `login` that fails a check is left out, and the message stands: `domain` (after one dot in front is taken off, in small letters) is 1 to 253 letters, digits, dots and hyphens, and belongs to the host of `tab` or of one of `pages`: a host-only cookie's domain is that very host; another cookie's is that host or a parent of it, and has a dot inside; `path` is plain text that starts with `/`; `name` is plain text of 1 or more characters; `value` is plain text; `hostOnly`, `secure` and `httpOnly` are true or false; `expires` is `null` or a number of zero or more, rounded down.
- `videoPick`: `askId` and `choice` are counts, `cookie` is plain text of at most 65536 characters.
- `service.ts`: the `state` message carries `video: false` for now. Task 6 makes it true. Every expectation of a `state` message that the suite has from the app's side gains `video: false`.
- Produces, `link.ts`: `Link.video(): boolean`, true while the link is connected and the last `state` said `video: true` (exactly `true`). `heard()` hands `videoOffer`, `videoNone` and `videoAdded` to `onApp` when their fields have the types above (`rows` a list of `{ line: text, media: number or null }`), and ignores them otherwise.

- [ ] **Step 1: Write the failing tests.** The message the first ones use:

```ts
const VIDEO = {
  type: 'video', askId: 7, tab: 'https://www.video.test/watch?v=1', title: 'My clip',
  pages: ['https://embed.test/p/9', 'https://www.video.test/watch?v=1'],
  media: [
    { kind: 'stream', url: 'https://cdn.test/hls/master.m3u8', mime: 'Application/X-MPEGURL',
      totalBytes: null, from: 'https://www.video.test/watch?v=1' },
    { kind: 'file', url: 'https://cdn.test/v/clip.mp4', mime: 'video/mp4', totalBytes: 5242880, from: null }
  ],
  here: 1, userAgent: 'UA 1',
  login: [{ domain: '.Video.Test', hostOnly: false, path: '/', secure: true, httpOnly: true,
            expires: 1798761600.75, name: 'sid', value: 'a=b' }]
}
```

  - `parseMessage(VIDEO)` equals `VIDEO` with `mime: 'application/x-mpegurl'`, `domain: 'video.test'` and `expires: 1798761600`.
  - refused: `tab: 'ftp://x/'`; `pages` empty, with three entries, with the same address twice, with `chrome://x`; 21 media entries; an entry with `kind: 'image'`, with a `blob:` address, with `totalBytes: -1`; `here: 0` (a stream); `here: 5`; a title with a line break, and one of 301 characters; `login: 'x'`; 301 cookies; `askId: 1.5`.
  - cookies left out while the message stands: `domain: 'other.test'`; a host-only cookie for `video.test` (the page is on `www.video.test`); a cookie for `test` that is not host-only; a value with a tab in it; an empty name; `path: 'x'`; `secure: 'yes'`; `expires: -1`. Kept: a host-only cookie for `embed.test`; a cookie for `www.video.test`.
  - `login: null` stays `null`, and `login: []` stays `[]`.
  - `{ type: 'videoPick', askId: 3, choice: 0, cookie: 'a=b' }` comes back the same; `choice: -1`, a cookie with a line break, and no `askId` → `null`.
  - `askOf({ type: 'video', askId: 7, tab: 5 })` → `{ type: 'video', askId: 7 }`; `askOf({ type: 'videoPick', askId: 3 })` → `{ type: 'videoPick', askId: 3 }`; of `{ type: 'offer', askId: 3 }`, of `{ type: 'video', askId: 'x' }` and of `null` → `null`.
  - service: the `state` a browser gets after its hello has `video: false`.
  - link: after a `state` with `video: true`, `link.video()` is true; with `video: 'yes'`, and with none, false; false again after the relay says the app is away.
  - link: a `videoOffer` with two rows, a `videoNone` and a `videoAdded` reach `onApp`; a `videoOffer` with `rows: 'x'`, a `videoNone` without `message`, and a `videoAdded` with `ok: 1` do not.
- [ ] **Step 2: Run** `npx vitest run tests/main/capture-messages.test.ts tests/main/capture-service.test.ts tests/main/extension/link.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Commit** `feat: the words for asking about a tab's video`

### Task 2: Which answers are media

**Files:**
- Create: `src/extension/media.ts`
- Test: `tests/main/extension/media.test.ts`

**Interfaces:**
- Produces:

```ts
/** A response, as the browser's request events describe it. */
export interface ResponseLike {
  url: string
  /** 'media', 'xmlhttprequest', 'main_frame', … */
  type: string
  statusCode: number
  responseHeaders?: { name: string; value?: string }[]
}
export interface MediaFound { kind: 'stream' | 'file'; url: string; mime: string | null; totalBytes: number | null }
/** The kinds of request the worker listens to. */
export const MEDIA_REQUEST_TYPES = ['main_frame', 'sub_frame', 'object', 'xmlhttprequest', 'media', 'other']
export const MIN_FILE_BYTES = 102400
/** What a response is for the tab's list of media, or null when it is nothing for it. */
export function mediaIn(response: ResponseLike): MediaFound | null
/** What makes two answers the same media: a file's address without what follows #, a stream's without what follows ? as well. */
export function mediaKey(found: Pick<MediaFound, 'kind' | 'url'>): string
```

- Rules, in this order. The address is `http` or `https` and at most 8192 characters long, and the status is 200 or 206, else `null`. `mime` is the first `Content-Type` header (its name in any case) up to a `;`, trimmed, in small letters; none or empty is `null`. A stream: one of the five types named under Decisions, or a path that ends in `.m3u8` or `.mpd` (any case) with a type that is not `text/html`; its size is `null`. A piece (`null`): the type `video/mp2t` or `video/iso.segment`, or a path that ends in `.ts`, `.m4s`, `.m4f`, `.cmfv`, `.cmfa` or `.cmft`. A file: the request type is `media` and the type does not start with `text/` or `image/`; or the request type is `main_frame`, `sub_frame` or `object` and the type starts with `video/` or `audio/`. Everything else is `null`. A file's size: with status 206, the number after the `/` of `Content-Range` (`*` or unreadable is `null`); with status 200, `Content-Length` when it is a whole number of zero or more. A file whose size is known and below `MIN_FILE_BYTES` is `null`.

- [ ] **Step 1: Write the failing tests**
  - `{ url: 'https://cdn.test/v/master.m3u8?t=1', type: 'xmlhttprequest', statusCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'application/vnd.apple.mpegURL; charset=utf-8' }] }` → `{ kind: 'stream', url: 'https://cdn.test/v/master.m3u8?t=1', mime: 'application/vnd.apple.mpegurl', totalBytes: null }`.
  - `/a/manifest.MPD` with `application/octet-stream` → a stream; `/manifest` with `application/dash+xml` → a stream; `/x.m3u8` with `text/html` → `null`; a stream answered to request type `media` → a stream, not a file.
  - request type `media`, status 206, `Content-Range: bytes 0-1048575/5238714`, `Content-Type: video/mp4` → `{ kind: 'file', url, mime: 'video/mp4', totalBytes: 5238714 }`; `bytes 0-99/*` → `totalBytes: null`, kept.
  - request type `media`, status 200, `content-length: 788493`, no type → a file with `mime: null`; no headers at all → a file with both `null`.
  - sizes: 102400 is kept, 102399 and 50000 are `null`.
  - request type `xmlhttprequest` with `video/mp4` and 3 MB → `null`.
  - request type `main_frame` with `video/mp4` → a file; with `text/html` → `null`; with `application/octet-stream` at `/a.mp4` → `null`; request type `sub_frame` with `audio/mpeg` → a file.
  - request type `media` with `text/vtt`, and with `image/gif` → `null`.
  - pieces: request type `media` with `video/mp2t`; `/seg-12.m4s`; `/seg-12.ts?x=1` → `null`.
  - status 404, 301 and 304 → `null`; `ftp://a.test/v.mp4` → `null`; an address of 8193 characters → `null`.
  - `mediaKey({ kind: 'file', url: 'https://a.test/v.mp4?x=1#t=10' })` → `https://a.test/v.mp4?x=1`; `mediaKey({ kind: 'stream', url: 'https://a.test/hls/master.m3u8?token=1#x' })` → `https://a.test/hls/master.m3u8`.
- [ ] **Step 2: Run** `npx vitest run tests/main/extension/media.test.ts` — Expected: FAIL (module missing).
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat: tell streams and media files from everything else a tab loads`

### Task 3: What a tab has shown

**Files:**
- Create: `src/extension/tab-media.ts`
- Test: `tests/main/extension/tab-media.test.ts`

**Interfaces:**
- Consumes: `mediaIn`, `mediaKey`, `ResponseLike`, `MediaFound` (Task 2).
- Produces:

```ts
export interface MediaNote extends MediaFound {
  frameId: number
  /** The origin that asked for it, when that is a web origin. */
  initiator: string | null
}
export interface TabState {
  /** The tab's address as last seen. */
  address: string | null
  notes: MediaNote[]
  /** Frames that hold a player, by frame number, with their addresses. */
  players: Record<string, string>
  /** Frames whose player shows protected video. */
  protectedFrames: number[]
}
/** Where the notes are kept: the browser's session storage. */
export interface TabStore {
  get(key: string): Promise<unknown>
  set(key: string, value: unknown): Promise<void>
  remove(key: string): Promise<void>
}
export interface TabMedia {
  /** A response in a tab. */
  seen(tabId: number, frameId: number, initiator: string | undefined, response: ResponseLike): Promise<void>
  /** A new page was loaded in the tab. */
  loaded(tabId: number, address: string): Promise<void>
  /** The tab's address changed without a load. */
  moved(tabId: number, address: string): Promise<void>
  closed(tabId: number): Promise<void>
  /** A frame says it holds a player. */
  player(tabId: number, frameId: number, address: string | null): Promise<void>
  protectedPlayer(tabId: number, frameId: number, on: boolean): Promise<void>
  /** A copy of what is known about the tab. */
  read(tabId: number): Promise<TabState>
}
export const MAX_STREAMS = 8
export const MAX_FILES = 12
export const MAX_PLAYERS = 10
export function createTabMedia(store: TabStore): TabMedia
```

- Rules. A tab's state is kept under the key `tab:<id>`. It is read from the store the first time the tab is met (anything unreadable counts as an empty tab), held in memory, and written back after every change, and only then. The calls for one tab run one after the other, so two that arrive together both count. No call ever rejects: a store that fails leaves the state in memory. `seen`: a tab number below 0 is nothing, and a response `mediaIn` has nothing for touches neither the memory nor the store (the worker hears of every answer a browser gets); what `mediaIn` gives is noted with the frame and the initiator (kept only when it starts with `http://` or `https://`). A note with the same `mediaKey` is replaced in its place when something differs. A new stream when there are 8 is not noted; a new file when there are 12 pushes the oldest file out. `loaded`: the notes, players and protected frames go, except a note whose address, without what follows `#`, is the new address without what follows `#` (a tab that shows a video file by itself); the address is noted. `moved`: when an address is noted and the origin or the path of the new one is another, everything goes as in `loaded`, with no exception; the address is noted either way. `player`: an address that is not `http` or `https` is nothing; the eleventh frame is not noted. `closed`: forgets the tab and removes its key.

- [ ] **Step 1: Write the failing tests** (the store is a `Map` that counts its `set` calls)
  - a stream and then a file in tab 5 → `read(5)` has both in that order, with `frameId` and `initiator`; the store holds `tab:5`.
  - a second `createTabMedia` on the same store reads the same notes.
  - the same file seen again → one note, and no further `set`.
  - a stream seen again with another part after `?` → one note, with the new address, in its old place.
  - nine streams → the first eight; thirteen files → the last twelve, and the streams are untouched.
  - tab number −1 → nothing is stored; a response that is no media (a script, type `text/javascript`) in a tab not met before → the store's `get` was never called.
  - initiators `undefined`, `'null'` and `'chrome-extension://abc'` → `null`; `'https://player.test'` is kept.
  - `loaded(5, 'https://a.test/watch')` empties notes, players and protected frames; a note for `https://a.test/clip.mp4` is still there after `loaded(5, 'https://a.test/clip.mp4#t=3')`.
  - `moved` from `https://a.test/watch?v=1` to `https://a.test/watch?v=2`, and to `…#x` → the notes stay; to `https://a.test/other` and to `https://b.test/watch?v=1` → emptied; `address` is the new one each time. In a tab with notes and no address noted, `moved` keeps the notes.
  - `player(5, 3, 'https://embed.test/p/1')` → `players['3']`; `'about:blank'` and `null` → nothing; with ten frames noted, an eleventh is not.
  - `protectedPlayer(5, 0, true)` twice → `[0]`; then `false` → `[]`.
  - `closed(5)` → the store has no `tab:5`, and `read(5)` is empty.
  - two `seen` calls for one tab made without waiting for the first → both notes are there.
  - a store whose `get` answers `'junk'`, and one whose `get` throws → an empty tab and no throw; a store whose `set` rejects → no throw, and `read` still has the note.
- [ ] **Step 2: Run** `npx vitest run tests/main/extension/tab-media.test.ts` — Expected: FAIL (module missing).
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat: remember the media each tab has shown`

### Task 4: Headers and a login for the video engine

**Files:**
- Create: `src/main/engine/ytdlp/cookies.ts`
- Modify: `src/main/engine/engine.ts` (one field), `src/main/engine/ytdlp/args.ts`, `src/main/engine/ytdlp/engine.ts`, `src/main/downloads/manager.ts`, `tests/helpers/media-server.ts`
- Test: `tests/main/ytdlp-cookies.test.ts`, `tests/main/ytdlp-args.test.ts`, `tests/main/ytdlp-engine.test.ts`, `tests/main/manager.test.ts`, `tests/integration/ytdlp-engine.test.ts`

**Interfaces:**
- Consumes: plan 1's `inspectArgs`, `jobArgs`, `ToolPaths`, `YtdlpEngine`, `Asked`, `EngineJobSpec`, `NewVideo`, `addVideo`, `startMediaServer`; `CapturedDownload` and `addCaptured`; `SiteCookie` (Task 1).
- Produces:

```ts
// ytdlp/cookies.ts
/** The text of a cookie file as yt-dlp reads it (the Netscape format). */
export function cookieFileText(cookies: SiteCookie[]): string

// ytdlp/args.ts: both take what a browser adds
export function inspectArgs(url: string, tools: ToolPaths, extra?: { headers?: Record<string, string>; cookieFile?: string }): string[]
export function jobArgs(spec: EngineJobSpec, extra: { tools: ToolPaths; limitBps: number | null; cookieFile?: string }): string[]

// engine/engine.ts: EngineJobSpec gains
/** A browser's login, for the video engine. Other engines take no notice of it. */
cookies?: SiteCookie[]

// ytdlp/engine.ts
ask(url: string, extra?: { headers?: Record<string, string>; cookies?: SiteCookie[] }): Promise<Asked>

// downloads/manager.ts: NewVideo gains
/** The page the video was found on. */
sourcePage?: string | null
/** Sent with every request for it. Only Referer and User-Agent are taken. */
headers?: Record<string, string>
/** A browser's login for the site. Held in memory, never saved. */
cookies?: SiteCookie[]
// CapturedDownload gains
/** What asked for the file, when that is not the source page. It decides the Referer. */
referrer?: string | null

// tests/helpers/media-server.ts: the result gains
requests: { path: string; headers: IncomingHttpHeaders }[]
```

- The cookie file. First line `# Netscape HTTP Cookie File`. Then one line per cookie, seven fields with a tab between them: the domain (a dot in front unless it is host-only, and `#HttpOnly_` before that for an `httpOnly` cookie); `FALSE` for a host-only cookie, else `TRUE`; the path; `TRUE` for a `secure` cookie, else `FALSE`; `expires`, or `0` for `null`; the name; the value. Every line ends with `\n`. A cookie with a tab, a carriage return or a line break in one of its texts is left out.
- The arguments. `inspectArgs`: after `--dump-single-json` comes `--add-headers`, `<name>:<value>` for each header, then `--cookies=<cookieFile>`, then `--` and the address. `jobArgs`: `--cookies=<cookieFile>` after its `--add-headers` pairs. Both throw for a header as plan 1's `jobArgs` does. Without `extra`, both give plan 1's lists.
- The engine. A program that is given cookies (a list that is not empty) gets a file of its own, `<dataFolder>\cookies\<32 hex digits>.txt`: written before the program starts, never over a file that is there, named to the program as `cookieFile`, and deleted when that program has ended, however it ended. A job keeps its cookies in memory, and every later start of it (`resume`, the start after an unexpected end) writes a new file. When the file cannot be written, no program is started: an ask answers `Video engine could not start`, `start` rejects with it, and a later start of a job reports `failed` with it. `init` deletes the files in `cookies\` when none of the engine's programs runs.
- The manager. `addVideo`: `sourcePage` goes on the row as `addCaptured` cleans one (a web address without name and password, else `null`); of `headers`, `Referer` and `User-Agent` go on the row and every other is dropped; `cookies` that are not empty are held in memory under the row's id, given to the engine with the job at every start of that row, and forgotten when the row is done or removed. `addCaptured`: the Referer is worked out from `referrer` when one is given, else from `sourcePage` as before; the row's `sourcePage` is not touched by it.

- [ ] **Step 1: Write the failing tests.** `SID` is `{ domain: 'video.test', hostOnly: false, path: '/', secure: true, httpOnly: true, expires: 1798761600, name: 'sid', value: 'a=b' }`, and `PREF` is `{ domain: 'www.video.test', hostOnly: true, path: '/w', secure: false, httpOnly: false, expires: null, name: 'pref', value: '' }`.
  - `cookieFileText([SID, PREF])` is exactly these three lines, with tabs between the fields and `\n` after each:

    ```text
    # Netscape HTTP Cookie File
    #HttpOnly_.video.test	TRUE	/	TRUE	1798761600	sid	a=b
    www.video.test	FALSE	/w	FALSE	0	pref	
    ```

  - a cookie whose value holds a tab is left out; `cookieFileText([])` is the first line alone.
  - `inspectArgs(url, tools, { headers: { Referer: 'https://a.test/', 'User-Agent': 'UA 1' }, cookieFile: 'C:\\data\\cookies\\x.txt' })` ends with `--dump-single-json`, `--add-headers`, `Referer:https://a.test/`, `--add-headers`, `User-Agent:UA 1`, `--cookies=C:\data\cookies\x.txt`, `--`, the address; without `extra` it equals plan 1's list.
  - `jobArgs` with `cookieFile` has `--cookies=…` as the element before `--`; a header value with a line break throws in both functions.
  - engine, `ask(url, { cookies: [SID] })`: while the run is open, `cookies\` holds exactly one file, its text is `cookieFileText([SID])`, and the run's arguments are `inspectArgs(url, tools, { cookieFile: <that file> })`. After the run ended with code 0, with code 1, and after the 60000 ms were over, the folder is empty.
  - `ask(url, { headers })` runs `inspectArgs(url, tools, { headers })` and writes no file; `ask(url, { cookies: [] })` writes none and has no `--cookies` argument.
  - a file standing where the `cookies` folder should be → `ask(url, { cookies: [SID] })` answers `{ ok: false, reason: 'Video engine could not start' }`, `start` with cookies rejects with the same words, and no program was started for either.
  - a job started with `cookies: [SID]` → one file while its program runs, and `--cookies=<that file>` among the arguments; the folder is empty after `done`, after `failed`, after `pause`, after `cancel` and after `dispose`.
  - `resume` after a pause, and the start that follows an unexpected end → a file again, under another name.
  - two jobs with cookies → two files.
  - `init` with `cookies\old.txt` lying there → gone; an `init` while a job with cookies runs leaves that job's file.
  - manager: `addVideo({ url, title, format, totalBytes, sourcePage: 'https://user:pw@site.test/watch', headers: { Referer: 'https://site.test/', 'User-Agent': 'UA 1', Cookie: 'x=1', 'X-Other': '1' }, cookies: [SID] })` → the row has `sourcePage: 'https://site.test/watch'`, `headers` exactly `{ Referer: 'https://site.test/', 'User-Agent': 'UA 1' }` and `captured: false`; the video engine was started with those headers and `cookies: [SID]`; no row the store was given holds the text `a=b`.
  - the video engine says `restarted` → the row is started again with `cookies: [SID]`.
  - a second manager made on the same store, with engines of its own, starts the row without `cookies`.
  - `addVideo` without the three new fields gives the row plan 1 describes.
  - `addCaptured({ url: 'https://cdn.test/v/clip.mp4', sourcePage: 'https://blog.test/post', referrer: 'https://embed.test/p/1', cookie: '', userAgent: 'UA 1' })` → the first request carries `Referer: https://embed.test/`, and the row's `sourcePage` is `https://blog.test/post`; without `referrer` the Referer is `https://blog.test/`.
  - with the real programs (the file is skipped without them, as in plan 1): `ask(<master.m3u8>, { headers: { Referer: 'https://ref.test/', 'User-Agent': 'UA-test/1' }, cookies: [{ domain: '127.0.0.1', hostOnly: true, path: '/', secure: false, httpOnly: false, expires: null, name: 'sid', value: 'abc' }] })` → ok, and the server's request for `/master.m3u8` had `referer: https://ref.test/`, `user-agent: UA-test/1` and `cookie: sid=abc`; `cookies\` is empty afterwards.
  - with the real programs: the 240 choice downloaded with the same headers and cookies → `done`; a request for a piece under `/v240/` had that `referer` and that `cookie`; `cookies\` is empty.
  - with the real programs: the same ask with the cookie's domain changed to `other.test` → no request carried a `cookie` header.
- [ ] **Step 2: Run** `npx vitest run tests/main/ytdlp-cookies.test.ts tests/main/ytdlp-args.test.ts tests/main/ytdlp-engine.test.ts tests/main/manager.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command and `npx vitest run tests/integration/ytdlp-engine.test.ts` — Expected: PASS. A real-program case that fails because `yt-dlp` treats a header or the cookie file otherwise than assumed is ruled on, as plan 1's Task 12 says.
- [ ] **Step 5: Commit** `feat: the video engine takes a browser's headers and login`

### Task 5: One list for a tab

**Files:**
- Create: `src/main/video/tab.ts`, `src/shared/format.ts`
- Modify: `src/main/video/choices.ts`, `src/main/downloads/manager.ts` (two exports), `src/renderer/src/lib/format.ts`
- Test: `tests/main/video-tab.test.ts`, `tests/main/video-choices.test.ts`

**Interfaces:**
- Consumes: `Asked`, `foundIn`, `preferredIndex`, `Found`, `videoFileName`, `choiceLine`, `formatBytes`, `VideoQuality` (plan 1); `NewVideo`, `CapturedDownload` (Task 4); `SniffedMedia`, `SiteCookie`, `VideoRow` (Task 1).
- Produces:

```ts
// video/choices.ts: Found gains
/** true when yt-dlp's general page reader answered, and not a reader made for the site. */
generic: boolean

// shared/format.ts: formatBytes and choiceLine, moved here unchanged from the renderer's
// lib/format.ts, which exports them on from here.
// downloads/manager.ts: refererFor and pageAddress are exported as they are.

// video/tab.ts
export interface TabAsk {
  tab: string
  title: string
  pages: string[]
  media: SniffedMedia[]
  here: number | null
  userAgent: string
  /** Empty when the browser sent no login. */
  cookies: SiteCookie[]
}
export type TabPick =
  | { kind: 'video'; video: NewVideo }
  // The cookie is added when the row is picked.
  | { kind: 'file'; file: Omit<CapturedDownload, 'cookie'> }
export type TabOffer =
  | { ok: true; title: string; rows: VideoRow[]; preferred: number; /** One for each row. */ picks: TabPick[] }
  | { ok: false; message: string; protected: boolean }
export interface TabSearch {
  /** Never rejects. */
  find(ask: TabAsk): Promise<TabOffer>
}
export function createTabSearch(deps: {
  ask(url: string, extra?: { headers?: Record<string, string>; cookies?: SiteCookie[] }): Promise<Asked>
  quality(): VideoQuality
}): TabSearch
/** "clip.mp4 · MP4 · 3.2 MB" */
export function fileLine(media: SniffedMedia, here: boolean): string
/** The name a file gets when its server names none with an ending. */
export function fallbackFileName(title: string, media: SniffedMedia): string
```

- `generic`: the answer's `extractor_key`, else its `extractor`, is `generic` in any case. For a playlist the first entry's counts, else the playlist's own. Neither given: `false`.
- `find`, the asking. A page that is itself one of the `file` entries (what follows `#` aside) is not asked about: a tab that shows a file by itself has that file as its row already. At once: every other page, with the cookies; and the first two `stream` entries, each with the cookies and the headers `Referer` (what `refererFor` gives for the stream's `from` and its own address; left out when that is `null`) and `User-Agent` (left out when empty). An ask has video when it answered, `foundIn` gives choices and it is not live. The first page answering `protected` ends everything at once: `{ ok: false, message: "Protected video, can't download", protected: true }`. The qualities are those of the first ask that has video, in the order pages then streams: an earlier ask is waited for before a later one is taken, and once an earlier one has video the later ones are not waited for.
- The files: the `file` entries. The one `here` names comes first; the others by size, the largest first, those of unknown size last in the order they came. Four at most.
- The rows. When the qualities come from a page and are not `generic`: the qualities, then the files. Otherwise: the `here` file when there is one, then the qualities, then the other files. `preferred` is 0 when a file is the first row, else `preferredIndex(choices, quality())`.
- Nothing to show: when any ask answered `protected`, the protected words with `protected: true`. Otherwise `{ ok: false, message, protected: false }`, where the message is the first page's reason when its ask failed, else `Live streams are not supported` when any ask found a live stream, else `No video found on this page`.
- The title: the qualities' own when they come from a page; else the tab's title, cut to 120 characters; else `Video`.
- A quality: its line is `choiceLine(choice)`, its `media` is `null`, its pick `{ kind: 'video', video: { url, title, format, totalBytes, sourcePage: tab } }` with `url` the answer's `pageUrl`, else the address asked; `headers` is there when that ask was sent with headers, `cookies` when they are not empty.
- A file: its line is `fileLine`, its `media` its place in `ask.media`, its pick `{ kind: 'file', file: { url, sourcePage: tab, referrer: from, userAgent, expect: { totalBytes, mime, fileName: fallbackFileName(<the tab's title>, media) } } }`. A file is named after the tab, not after the qualities' title, which can belong to another video of the page.
- `fileLine`: the name is the last part of the address's path, decoded (left as it is when it cannot be), and cut to 40 characters with `…` as the fortieth; `This player's file` stands in its place when `here` is true. The kind is the name's ending in capitals when that is 2 to 4 letters or digits; else what follows the `/` of the type, in capitals, when it is at most 5 characters; else `FILE`. The size is `formatBytes(totalBytes)` and is left out when not known. The parts are joined with ` · `.
- `fallbackFileName`: `videoFileName(title)` with its `.mp4` replaced by the type's ending: `video/mp4` mp4, `video/webm` webm, `video/quicktime` mov, `video/x-matroska` mkv, `video/ogg` ogv, `audio/mpeg` mp3, `audio/mp4` m4a, `audio/aac` aac, `audio/ogg` ogg, `audio/webm` weba, `audio/wav` and `audio/x-wav` wav, `audio/flac` flac. For another type: the ending of the address's last path part when it is 2 to 4 letters or digits, else `mp4`.

- [ ] **Step 1: Write the failing tests.** `PAGE` is `https://site.test/watch/1`, `FRAME` is `https://embed.test/p/9`. `STREAM` is `{ kind: 'stream', url: 'https://cdn.test/hls/master.m3u8', mime: 'application/vnd.apple.mpegurl', totalBytes: null, from: PAGE }` and `FILE` is `{ kind: 'file', url: 'https://cdn.test/v/clip.mp4', mime: 'video/mp4', totalBytes: 5242880, from: PAGE }`. The ask is `{ tab: PAGE, title: 'My page', pages: [PAGE], media: [STREAM, FILE], here: null, userAgent: 'UA 1', cookies: [] }` unless a case says otherwise, and the quality is `1080p`. `ask` is a stand-in that answers by address; an answer "with 1080 and 720" has two formats with picture and sound at those heights and no sizes.
  - the page answers with 1080 and 720, `extractor_key: 'Youtube'`, `title: 'Site video'`, `webpage_url: PAGE` → `rows` are `[{ line: '1080p · MP4', media: null }, { line: '720p · MP4', media: null }, { line: 'clip.mp4 · MP4 · 5.0 MB', media: 1 }]`, `preferred: 0`, `title: 'Site video'`.
  - its picks: the first is `{ kind: 'video', video: { url: PAGE, title: 'Site video', format: <the 1080 format>, totalBytes: null, sourcePage: PAGE } }`, without `headers` and without `cookies`; the third is `{ kind: 'file', file: { url: FILE.url, sourcePage: PAGE, referrer: PAGE, userAgent: 'UA 1', expect: { totalBytes: 5242880, mime: 'video/mp4', fileName: 'My page.mp4' } } }`.
  - the same page with `extractor_key: 'Generic'` and `here: 1` → the lines `This player's file · MP4 · 5.0 MB`, `1080p · MP4`, `720p · MP4`; `preferred: 0`. With `'Youtube'` and `here: 1` → the qualities first, then `This player's file · MP4 · 5.0 MB`.
  - the page answers `No video found on this page`, the stream answers with 720 and 360 → those two lines, then the file; the title is `My page`; the first pick's video has `url: STREAM.url` and `headers: { Referer: 'https://site.test/', 'User-Agent': 'UA 1' }`; `ask` was called for the stream with those headers, and for the page with none.
  - `pages: [FRAME, PAGE]`, the frame answers with video and the page never answers → `find` still resolves, with the frame's qualities.
  - two streams, the second answering before the first, both with video → the first one's qualities.
  - three streams → `ask` ran for the first two only.
  - the first page answers `protected` → not ok, the protected words, `protected: true`, although `FILE` is there.
  - `pages: [FRAME, PAGE]`, the frame has no video and the page answers `protected` → the file's row.
  - nothing anywhere (no media), the page failing with `This video needs a login` → that message; the page answering without video → `No video found on this page`; a live page → `Live streams are not supported`.
  - the page answering without video and the only stream answering `protected` → the protected words, `protected: true`; the same with a file among the media → the file's row.
  - a tab that shows a file by itself (`tab` and `pages` are `FILE.url` with `#t=3` after it, `media: [FILE]`, `here: 0`) → `ask` was never called, and the one row is `{ line: "This player's file · MP4 · 5.0 MB", media: 0 }`.
  - `cookies: [SID]` → every `ask` got them, and each video pick has `cookies: [SID]`.
  - six files of 1, 9 and 5 MB, one of unknown size, 7 and 3 MB → rows for 9, 7, 5 and 3 MB, in that order; with `here` naming the one of unknown size → that one, then 9, 7 and 5.
  - `fileLine` for `https://cdn.test/v/My%20Clip.webm?x=1` with `video/webm` and no size → `My Clip.webm · WEBM`; for a name of 60 characters → 39 of them and `…`; for `https://cdn.test/videoplayback` with `video/mp4` and 1048576 → `videoplayback · MP4 · 1.0 MB`; the same without a type → `videoplayback · FILE · 1.0 MB`; with `here` → `This player's file · MP4 · 1.0 MB`.
  - `fallbackFileName('AC/DC: Live', <video/webm>)` → `AC-DC Live.webm`; `audio/mpeg` → `AC-DC Live.mp3`; no type and the address `https://a.test/a.mov` → `AC-DC Live.mov`; nothing known → `AC-DC Live.mp4`; an empty title → `video.mp4`.
  - `foundIn`: `extractor_key: 'Generic'` → `generic: true`; `'Youtube'` → `false`; `extractor: 'generic'` alone → `true`; a playlist whose first entry says `Generic` → `true`; neither key → `false`.
  - `formatBytes` and `choiceLine` come from `src/shared/format.ts`, and the renderer's own tests pass unchanged.
- [ ] **Step 2: Run** `npx vitest run tests/main/video-tab.test.ts tests/main/video-choices.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test` — Expected: PASS.
- [ ] **Step 5: Commit** `feat: one list of qualities and files for a tab`

### Task 6: The app answers a browser

**Files:**
- Modify: `src/main/capture/service.ts`
- Test: `tests/main/capture-service.test.ts`

**Interfaces:**
- Consumes: `TabAsk`, `TabOffer`, `TabPick` (Task 5); `NewVideo`, `AddResult`, `addCaptured` (Task 4 and before); the messages and `askOf` (Task 1).
- Produces, `CaptureDeps`:

```ts
/** The video work. Without it browsers are told this app has none. */
video?: {
  find(ask: TabAsk): Promise<TabOffer>
  addVideo(video: NewVideo): Promise<AddResult>
}
```

- Rules. `state` says `video: true` when `deps.video` is given. A `video` message becomes `find({ tab, title, pages, media, here, userAgent, cookies: login ?? [] })`; an offer is remembered with its picks under the browser and the `askId` and answered with `videoOffer` (the title, the rows, `preferred`); a refusal is answered with `videoNone`; a `find` that rejects with `videoNone` and `No video found on this page`; without `deps.video` the answer is `videoNone` with `Video engine could not start`. An ask is remembered for 10 minutes, 10 per browser (the oldest goes), and until its browser's connection ends; a second ask under the same number takes the first one's place.
- A `videoPick`: an ask or a row that is not remembered is answered with `videoAdded`, not ok, `That list is out of date. Press the button again.` Otherwise the ask is taken out, `stopCountdown()` is called, and the pick is added: a video through `deps.video.addVideo`, a file through `addCaptured({ ...file, cookie })`. Added: `announce(id, <the title for a video, the address for a file>, 'Download started')` and `videoAdded` with `ok: true` and `Download started`. Refused: `videoAdded` with the refusal's message, nothing else is shown, and the ask is remembered again so another row can be picked. An add that rejects is answered with `Could not add the download`.
- A message that fails its checks and that `askOf` can read is answered in kind: a `video` with `videoNone`, a `videoPick` with `videoAdded`, not ok, both with `The browser sent something this app cannot use`. One it cannot read is dropped, as before.
- The capture rules are not asked: capture switched off, a site on the off list, a blocked type or a small file do not stand in the way of a video the owner asked for.

- [ ] **Step 1: Write the failing tests** (the file's rig; `find` and `addVideo` are stand-ins)
  - the `state` after a hello has `video: true` with `deps.video` and `false` without. The expectation Task 1 wrote is changed to this.
  - Task 1's `VIDEO` message → `find` is called with `{ tab, title, pages, media, here: 1, userAgent: 'UA 1', cookies: [<the cookie as parsed>] }`; with `login: null` → `cookies: []`.
  - an offer with three rows → the browser hears `{ type: 'videoOffer', askId: 7, title, rows, preferred }`, and nothing of `picks`.
  - a refusal → `{ type: 'videoNone', askId: 7, message, protected }`; `find` rejecting → `videoNone` with `No video found on this page`; no `deps.video` → `videoNone` with `Video engine could not start`.
  - a pick of a quality row → `stopCountdown` was called, `addVideo` got that pick's video, `announce(id, <the title>, 'Download started')` was called, and the browser hears `{ type: 'videoAdded', askId: 7, ok: true, message: 'Download started' }`.
  - a pick of a file row with `cookie: 'sid=1'` → `addCaptured` got the pick's file with `cookie: 'sid=1'`.
  - `addCaptured` refusing with `Server answered with a different file` → `videoAdded` with `ok: false` and that message; `announce` and `refused` were not called; a pick of another row of the same ask is still taken.
  - a second pick after one that was added → the out-of-date words.
  - `choice: 9` of three rows; an `askId` never asked; the same `askId` from another browser; an ask 10 minutes old (timers of the test) → the out-of-date words, and nothing is added.
  - eleven asks from one browser → a pick of the first gets the out-of-date words, a pick of the eleventh is taken.
  - `gone(peer)` while `find` has not answered → the answer is sent to nobody and nothing throws.
  - `{ type: 'video', askId: 4, tab: 'ftp://x/' }` → `{ type: 'videoNone', askId: 4, message: 'The browser sent something this app cannot use', protected: false }`; `{ type: 'videoPick', askId: 4, choice: -1, cookie: '' }` → `videoAdded`, not ok, with the same words; `{ type: 'video' }` → nothing is sent.
  - with `captureOn: false`, and with the tab's site on the list of sites where capture is off → the ask and its pick go through as before.
  - `addVideo` rejecting → `videoAdded`, not ok, `Could not add the download`.
- [ ] **Step 2: Run** `npx vitest run tests/main/capture-service.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat: the app answers a browser that asks about a tab's video`

### Task 7: The worker's side

**Files:**
- Create: `src/extension/video.ts`
- Modify: `src/extension/wire.ts`, `src/extension/manifest.ts`, `src/extension/chrome.d.ts`
- Test: `tests/main/extension/video.test.ts`, `tests/main/extension/wire.test.ts`, `tests/main/extension/manifest.test.ts`

**Interfaces:**
- Consumes: `Link` with `video()`, the messages, `VIDEO_ANSWER_MS`, `VIDEO_ADD_MS` (Task 1); `MEDIA_REQUEST_TYPES` (Task 2); `createTabMedia`, `TabMedia` (Task 3); `cookieHeader`, `siteOf` (as they are).
- Produces, `video.ts`:

```ts
export interface TabInfo { id: number; /** null when the browser does not say. */ url: string | null; title: string }
/** Who asks: the button in a frame, or the popup. */
export type AskedFrom =
  | { frameId: number; frameUrl: string | null; /** The address the player plays, when it is a web address. */ src: string | null }
  | 'popup'
/** What the list in a page or in the popup shows. */
export type VideoList =
  | { ok: true; askId: number; title: string; lines: string[]; preferred: number }
  | { ok: false; message: string; protected: boolean; /** A second line, or null. */ hint: string | null }
export interface VideoFlow {
  /** A frame holds a player: whether the button may show there. */
  here(tab: TabInfo, frameId: number, frameUrl: string | null): Promise<{ button: boolean }>
  find(tab: TabInfo, from: AskedFrom): Promise<VideoList>
  /** by: the tab the pick comes from, or 'popup'. */
  pick(askId: number, choice: number, by: number | 'popup'): Promise<{ ok: boolean; message: string }>
  /** Something the app said. */
  app(message: AppMessage): void
  linkChanged(): void
}
export interface VideoFlowEnv {
  link: Pick<Link, 'status' | 'rules' | 'video' | 'send'>
  media: Pick<TabMedia, 'read' | 'player'>
  cookiesFor(address: string): Promise<chrome.cookies.Cookie[]>
  /** The sites whose login the owner lets the video engine use. */
  loginSites(): Promise<string[]>
  userAgent: string
  setTimeout(cb: () => void, ms: number): unknown
  clearTimeout(timer: unknown): void
}
export function createVideoFlow(env: VideoFlowEnv): VideoFlow
/** A browser's cookie as the app takes it: the domain without a dot in front, expires in whole seconds or null. */
export function siteCookie(cookie: chrome.cookies.Cookie): SiteCookie
```

- `here`: `button` is true only when the link is connected, `link.video()` is true, the rules are there and say `capture`, and the tab's site (`siteOf(tab.url)`) is a site that is not on `offSites`. Every call passes the frame on to `media.player`.
- `find`, in this order. The tab's address is not `http` or `https`: `No video found on this page`. The link is not connected: `Download Manager is not running`. `link.video()` is false: `This version of Download Manager cannot download video. Update the app.` From the popup, with a protected frame noted for the tab: `Protected video, can't download`, `protected: true`. In none of these is anything sent. Otherwise:
  - `pages`: from a frame other than the top one, whose address is a web address other than the tab's: that address, then the tab's. From the top frame: the tab's. From the popup: the tab's, then the address of the noted player frame with the lowest number above 0, when it is another address.
  - `media`: the tab's streams in their order, then its files, each with `from`: the tab's address for a note of frame 0; for another frame the address that frame reported as a player, else the note's initiator, else `null`.
  - `here`: with a `src` from the button, the place of the file whose address is `src` (what follows `#` aside). When no note has it, the entry `{ kind: 'file', url: src, mime: null, totalBytes: null, from: <the frame's address, else the tab's> }` is put in front of the others and `here` is 0. A `src` that is a noted stream, and no `src`: `null`. The list is then cut to 20 entries, the last ones going.
  - An address of more than 8192 characters is never sent: as a `from` it becomes `null`, as a second page it is left out, and a tab with such an address counts as no web page.
  - `login`: for each of `pages` whose site is in `loginSites()`, the cookies `cookiesFor` gives for that address, as `siteCookie`, the same cookie (domain, path, name) once; cut to 300 cookies, and further from the end until its JSON text is at most 600000 bytes in UTF-8. No page's site in the list: `null`, and `cookiesFor` is not called.
  - The message is `{ type: 'video', askId, tab, title, pages, media, here, userAgent, login }`, with ask numbers counting up from 1 and the title's control characters turned into spaces before it is cut to 300 characters. `send` answering false: `Download Manager is not running`. A `videoOffer` within `VIDEO_ANSWER_MS`: the ask is remembered with who asked, its media and its rows (the newest 10 asks), and the answer is `{ ok: true, askId, title, lines, preferred }`. A `videoNone`: `{ ok: false, message, protected, hint }`, where the hint is `Switch on "Use my login on this site" in the extension's popup and try again.` when the message is `This video needs a login` and `login` was `null`, else `null`. No answer in time: `Download Manager did not answer`.
- `pick`: an ask that is not remembered, one that another tab or the popup made, or a row it does not have: `That list is out of date. Press the button again.`, nothing sent. Otherwise `{ type: 'videoPick', askId, choice, cookie }`, where `cookie` is `cookieHeader` of the cookies for the row's file, or `''` for a quality (a row that names a place the ask's media did not have counts as one). The answer is the `videoAdded` message's `{ ok, message }`; `Download Manager did not answer` after `VIDEO_ADD_MS`; `Download Manager is not running` when nothing could be sent.
- `linkChanged`: when the link is no longer connected, every ask and pick that waits is answered with `Download Manager is not running`.
- Produces, `manifest.ts`: `permissions` is `['contextMenus', 'cookies', 'downloads', 'nativeMessaging', 'storage', 'webNavigation', 'webRequest']`, and the key `incognito: 'not_allowed'` is new.
- `chrome.d.ts` gains, of each only what is used: `runtime.MessageSender.tab` and `.frameId`; `tabs.Tab.id` and `.title`, `tabs.get`, `tabs.onRemoved`, `tabs.onReplaced`; `webRequest.onResponseStarted` (a listener, a filter with `urls` and `types`, and a list of extras); `webNavigation.onCommitted`, `.onHistoryStateUpdated` and `.onReferenceFragmentUpdated` (each with `tabId`, `frameId`, `url`); `storage.session` and `storage.local` (`get`, `set`, `remove`); and on `cookies.Cookie`: `domain`, `hostOnly`, `secure`, `httpOnly`, `session`, `expirationDate`.
- `wire.ts`, all registered the moment the worker starts, like the listeners that are there:
  - `webRequest.onResponseStarted`, with the filter `{ urls: ['http://*/*', 'https://*/*'], types: MEDIA_REQUEST_TYPES }` and the extra `['responseHeaders']` → `tabMedia.seen(tabId, frameId, initiator, details)`.
  - `webNavigation.onCommitted` in frame 0 → `tabMedia.loaded`; `onHistoryStateUpdated` and `onReferenceFragmentUpdated` in frame 0 → `tabMedia.moved`; `tabs.onRemoved` → `tabMedia.closed`; `tabs.onReplaced` → `tabMedia.closed` for the tab that went.
  - `tabMedia` keeps its notes in `storage.session`; the login sites are the list `loginSites` in `storage.local`.
  - The link's `onApp` goes to the video flow as well, and its `onChange` calls the video flow's `linkChanged`.
  - Messages from the extension's script in a page (the sender is this extension and has a tab with a number): `{ type: 'video-here' }` → the answer of `here`; `{ type: 'video-protected', on: boolean }` → `tabMedia.protectedPlayer`; `{ type: 'video-ask', src: string | null }` → the answer of `find`; `{ type: 'video-pick', askId: number, choice: number }` → the answer of `pick` with the sender's tab. The tab, the frame and the frame's address are always the sender's, as the browser names them, never anything in the message. A `src` that is not text of at most 8192 characters starting with `http://` or `https://` counts as `null`.
  - Messages from the extension's own pages: `status` answers `video: link.video()` besides what it answers today; `{ type: 'video-find', tabId: number }` → `find` for the tab `tabs.get` names, from `'popup'`; `{ type: 'video-pick', askId, choice }` → `pick` by `'popup'`; `{ type: 'login', host: string, on?: boolean }` → with `on`, the host is put on or taken off the list; the answer is `{ on: <whether it is on the list now> }`. The host goes through `siteName`; one it does not take changes nothing and is answered `{ on: false }`.
  - Before `here`, `find` and `pick` the link is asked first, as `status` does it today: `link.ensure()`, then `link.ready(READY_MS)`.

- [ ] **Step 1: Write the failing tests.** The flow's tests use stand-ins for the link, the notes, the cookies and the timers; `TAB` is `{ id: 5, url: 'https://www.video.test/watch?v=1', title: 'My clip' }`.
  - `here`: connected, with video, capture on, the site not on the list → `{ button: true }`, and `player(5, 0, <address>)` was called. Each of these alone gives `{ button: false }`: not connected; `video()` false; `capture: false`; the site on `offSites`; a tab at `chrome://extensions`.
  - `find` from the top frame, with a stream noted in frame 0 and a file noted in frame 3: the message sent is `{ type: 'video', askId: 1, tab: TAB.url, title: 'My clip', pages: [TAB.url], media: [<the stream, from: TAB.url>, <the file, from: …>], here: null, userAgent, login: null }`. The file's `from` is the player address noted for frame 3; without one, its initiator; without either, `null`.
  - from frame 3 at `https://embed.test/p/9` → `pages: ['https://embed.test/p/9', TAB.url]`; from a frame at `about:blank` → `[TAB.url]`; from the popup with frames 3 and 7 noted as players → `[TAB.url, <frame 3's address>]`.
  - `src` equal to the noted file's address with `#t=5` after it → `here` is that file's place; a `src` nobody noted → it is the first entry, with `mime: null` and `totalBytes: null`, `here: 0`, and the noted entries follow; `src: null` → `here: null`; a `src` that is the noted stream's address → `here: null`.
  - with 8 streams and 12 files noted and a `src` nobody noted → 20 entries are sent, the `src` first; from a frame whose address has 9000 characters → `pages` is the tab's alone, and that frame's notes have `from: null` unless they have an initiator; a tab whose address has 9000 characters → `No video found on this page`, nothing sent.
  - login: `www.video.test` on the list → `login` is `siteCookie` of each cookie the browser has for the tab's address; only `embed.test` on the list, asked from that frame → that address's cookies only; nothing on the list → `login: null`, and `cookiesFor` was not called.
  - `siteCookie({ domain: '.video.test', hostOnly: false, path: '/', secure: true, httpOnly: true, session: false, expirationDate: 1798761600.7, name: 'sid', value: 'a=b' })` → `{ domain: 'video.test', hostOnly: false, path: '/', secure: true, httpOnly: true, expires: 1798761600, name: 'sid', value: 'a=b' }`; a session cookie → `expires: null`.
  - 400 cookies → 300 are sent; 300 cookies with values of 4000 characters → the JSON text of `login` is at most 600000 bytes.
  - the title `'A\tB\u0000C'` is sent as `'A B C'`; one of 400 characters is cut to 300.
  - a `videoOffer` → `{ ok: true, askId: 1, title, lines, preferred }`; a `videoNone` → `{ ok: false, message, protected, hint: null }`; `This video needs a login` after `login: null` → the hint; after a login was sent → `hint: null`.
  - no answer within 90000 ms → `Download Manager did not answer`, and an answer that comes later changes nothing.
  - not connected → `Download Manager is not running` and nothing is sent; `video()` false → the "cannot download video" words; `send` answering false → `Download Manager is not running`.
  - from the popup, with a protected frame noted → the protected words, `protected: true`, nothing sent; the same tab asked from its button → the app is asked.
  - a tab at `file:///C:/a.html` → `No video found on this page`, nothing sent.
  - `pick` of a quality row → `{ type: 'videoPick', askId: 1, choice: 0, cookie: '' }`, and `cookiesFor` was not called; of a file row → `cookie` is `cookieHeader` of the cookies for that file's address.
  - `videoAdded` → its `ok` and `message`; none within 20000 ms → `Download Manager did not answer`.
  - a pick by tab 6 of tab 5's ask, by the popup of a tab's ask, of an unknown ask, and of row 9 → the out-of-date words, nothing sent.
  - the link goes while a `find` waits, and while a `pick` waits → each is answered `Download Manager is not running`.
  - after eleven asks the first is no longer remembered.
  - wire: when the worker starts, `webRequest.onResponseStarted` has a listener with exactly that filter and `['responseHeaders']`, and the three navigation events and the two tab events have one each.
  - wire: a response event for tab 5 with a stream's type → session storage holds `tab:5` with that note; a commit in frame 0 empties it; a commit in frame 3 does not.
  - wire: `video-here` from a page is answered with `{ button: … }`; from a sender without a tab nothing is answered.
  - wire: `video-ask` from a page whose message also carries `tab: 'https://evil.test/'` → the `video` message the app gets has the sender's tab address as `tab`; what the app answers comes back through the response.
  - wire: `video-ask` with `src: 'javascript:alert(1)'` → `here: null`, and that text is nowhere in the message.
  - wire: `video-find` and `login` from a page are ignored; from the popup, `video-find` asks about the tab `tabs.get` names, and `login` with `on: true` puts the host in `loginSites` of local storage and answers `{ on: true }`; without `on` it only answers.
  - wire: `status` answers `video` besides `status` and `rules`.
  - manifest: `permissions` is exactly the seven names, `incognito` is `not_allowed`, and the list of keys in the "these fields and no others" test has `incognito`.
- [ ] **Step 2: Run** `npx vitest run tests/main/extension` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat: the extension notes a tab's media and asks the app about it`

### Task 8: The button over the player

**Files:**
- Create: `src/extension/page/players.ts`, `src/extension/page/overlay.ts`, `src/extension/page/video-button.ts`
- Modify: `src/extension/content.ts`, `vitest.config.mts`, `vite.extension.config.ts` (the comment at the `content` entry)
- Test: `tests/page/video-button.test.ts`, `tests/main/extension/page-imports.test.ts`

**Interfaces:**
- Consumes: the four messages of Task 7 and their answers, by their shapes only (nothing is imported from outside `page/`).
- Produces:

```ts
// page/players.ts
/** Whether the button belongs over a video: it has loaded its first data (readyState 1 or more), is at least 200 by 120 on screen, and does not show a camera or a call (its srcObject is no MediaStream). */
export function isPlayer(video: HTMLVideoElement): boolean
/** The player under a point of the window; the smallest one when several lie there. */
export function playerAt(videos: Iterable<HTMLVideoElement>, x: number, y: number): HTMLVideoElement | null

// page/overlay.ts
export type ListView =
  | { title: string; lines: string[]; preferred: number }
  | { note: string; hint?: string | null }
export interface Overlay {
  /** The page cannot reach it: the root is closed. The script and its tests read it here. */
  root: ShadowRoot
  /** Puts the button 8 px inside the top right corner of a box, and inside the window. */
  showAt(box: DOMRect): void
  hide(): void
  /** Whether an event came from the button or its list. */
  owns(event: Event): boolean
  setButton(text: string, enabled: boolean): void
  /** null closes the list. */
  setList(view: ListView | null): void
  onButton(cb: (event: Event) => void): void
  onRow(cb: (index: number, event: Event) => void): void
}
export function createOverlay(doc: Document): Overlay

// page/video-button.ts
export interface Messenger { send(message: unknown): Promise<unknown> }
/** trusted decides whether a click counts as the owner's; left out, event.isTrusted does. */
export function startVideoButton(win: Window, messenger: Messenger, options?: { trusted?: (event: Event) => boolean }): void
```

- The overlay: one `<div>` per document, made at the first show and appended to `document.documentElement` (not to the body, which pages replace). On the `<div>`: `all: initial`, `position: fixed`, `z-index: 2147483647`, `top: <box.top + 8>px` and `right: <window width − box.right + 8>px`, neither below 8 px. Everything else is inside its closed shadow root, with its own style: the system's font at 13 px, a dark panel with white text that can be read on a bright and on a dark picture. The button and each row are real `<button>` elements; the preferred row carries `aria-current="true"`; a note is a line with `role="status"`. A list taller than the room under the button scrolls inside itself. `click`, `dblclick`, `pointerdown`, `pointerup`, `mousedown` and `mouseup` on the `<div>` go no further up, so the player under it does not hear them.
- The script, `startVideoButton`. It listens on the document, on the way down, for `loadedmetadata`, `playing`, `emptied` and `encrypted` from `<video>` elements and remembers the videos it has seen without holding them (weakly). The first time a video of the document passes `isPlayer`, it sends `{ type: 'video-here' }` once, so the worker knows this frame holds a player.
  - `pointermove`, looked at every 100 ms at most: `playerAt` over the remembered videos that are still in the document and pass `isPlayer`. For a player found, `{ type: 'video-here' }` is sent unless an answer is less than 5000 ms old; `button: true` shows the button at the player's box, anything else (also a call that throws or rejects) shows nothing. With the pointer on neither the player nor the overlay for 800 ms, and no list open, it hides. The place is worked out again at every look, and on `scroll` and `resize`.
  - `encrypted` marks its video as protected and sends `{ type: 'video-protected', on: true }`; `emptied` takes the mark off and sends `on: false` when no remembered video has one. Over a protected video the button reads `Protected video, can't download` and is switched off. Otherwise it reads `Download video`.
  - A click on the button that counts: the list opens with the note `Looking for video…`, and `{ type: 'video-ask', src }` is sent, `src` being the player's `currentSrc` when that starts with `http://` or `https://`, else `null`. An answer with `ok: true`: the title and the rows. One with `ok: false`: its message as the note, with its hint; when it says `protected: true`, the button turns protected as above. Anything else, and a call that throws or rejects: the note `Download Manager did not answer`.
  - A click on a row that counts: the note `Starting…`, and `{ type: 'video-pick', askId, choice }`. `ok: true`: the note `Download started`, and the list closes 1500 ms later. Otherwise the answer's message stays as the note (`Download Manager did not answer` without one).
  - A click that does not count does nothing. The list closes on Escape and on a `pointerdown` anywhere outside the overlay.
  - Nothing is done about full screen: the overlay is outside the element that fills the screen, so it is not seen.
- `content.ts` keeps its `Alt` listener and adds one call, `startVideoButton(window, { send: (message) => chrome.runtime.sendMessage(message) })`, inside a `try`. Its top comment now says that what it imports is built into it.
- `vitest.config.mts` gets a third project: `name: 'page'`, `environment: 'jsdom'`, `globals: true`, `include: ['tests/page/**/*.test.ts']`.

- [ ] **Step 1: Write the failing tests.** In jsdom nothing is laid out and no click is trusted: the tests give each video its box (`getBoundingClientRect`), its `readyState` and its `currentSrc` by hand, make pointer events with `MouseEvent`, pass `trusted: () => true` unless a case says otherwise, and use the test's timers. `VIDEO` is a `<video>` with the box left 100, top 100, 640 wide and 360 high, `readyState` 1, in a window 1024 wide; it has fired `loadedmetadata`.
  - the pointer moves to (200, 200) and the worker answers `{ button: true }` → the overlay's root has a button that reads `Download video`; its `<div>` is a child of `document.documentElement`, has `top: 108px` and `right: 292px`, and its `shadowRoot` is `null`.
  - `{ button: false }`, a `send` that rejects, and one that throws → no button is shown.
  - a video 100 wide and 80 high; one with `readyState` 0; one whose `srcObject` is a `MediaStream` (a class the test puts on the window) → `video-here` is never sent for it.
  - `loadedmetadata` on the first player of a document sends `video-here` once, with no pointer move.
  - the pointer back on the player 3000 ms after an answer → no second `video-here`; 5000 ms after → one.
  - the pointer moves to (10, 10) → the button is hidden 800 ms later; moved onto the button within that time, it stays.
  - `encrypted` on `VIDEO` → `{ type: 'video-protected', on: true }` was sent; the button reads `Protected video, can't download` and is disabled; a click on it sends nothing. After `emptied` → `{ type: 'video-protected', on: false }`, and the button reads `Download video` again.
  - a click on the button → the note `Looking for video…` and the message `{ type: 'video-ask', src: 'https://a.test/clip.mp4' }` for that `currentSrc`; `blob:https://a.test/1` and `''` → `src: null`.
  - the answer `{ ok: true, askId: 3, title: 'My clip', lines: ['1080p · MP4', '720p · MP4'], preferred: 1 }` → the text `My clip` and two row buttons with those lines; the second has `aria-current="true"`.
  - a click on the first row → the note `Starting…` and `{ type: 'video-pick', askId: 3, choice: 0 }`; `{ ok: true, message: 'Download started' }` → that note, and 1500 ms later the list is closed. `{ ok: false, message: 'Server answered with a different file' }` → that note stays.
  - the answer `{ ok: false, message: 'This video needs a login', protected: false, hint: 'Switch on "Use my login on this site" in the extension\'s popup and try again.' }` → both lines; one with `protected: true` → the button reads the protected words and is disabled.
  - the answer `undefined`, and a `send` that rejects → `Download Manager did not answer`.
  - without the `trusted` option, a click the test makes on the button and one on a row send nothing.
  - Escape closes the list; so does a `pointerdown` on the page; with the list open, the pointer away for 800 ms hides nothing.
  - a `click` on the button does not reach a `click` listener on `document`.
  - `VIDEO` taken out of the document → hidden at the next look.
  - imports (a test that reads the source files as text): every `import` in `src/extension/content.ts` and in `src/extension/page/*.ts` that is not `import type` names a file in `src/extension/page/`; no other file in `src/extension/` imports from `./page/`.
- [ ] **Step 2: Run** `npx vitest run tests/page tests/main/extension/page-imports.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command, then `npm run build:extension` and `grep -c -E "^(import|export) " out/extension/content.js` — Expected: PASS, exit 0 of the build, and `0` from the count.
- [ ] **Step 5: Commit** `feat: a "Download video" button over the player`

### Task 9: The popup

**Files:**
- Modify: `src/extension/popup-view.ts`, `src/extension/popup.ts`, `src/extension/popup.html`, `src/extension/popup.css`
- Test: `tests/main/extension/popup-view.test.ts`

**Interfaces:**
- Consumes: the popup's messages of Task 7 (`status` with `video`, `video-find`, `video-pick`, `login`) and `VideoList`.
- Produces, `popup-view.ts`:

```ts
export interface PopupView {
  // …as before, and:
  /** Whether the popup has its video part: the app is connected, has video, and the tab is a web page. */
  video: boolean
  loginOn: boolean
  /** A line under the login switch, or null. */
  loginWarning: string | null
}
/** video.has: the app says it has video. video.login: the tab's site is on the login list. */
export function popupView(
  status: LinkStatus, rules: CaptureRules | null, site: string | null,
  video: { has: boolean; login: boolean }
): PopupView
/** Whether a host is YouTube's: youtube.com, youtu.be, youtube-nocookie.com, or a name that ends in .youtube.com or .youtube-nocookie.com. */
export function isYouTube(host: string): boolean
```

- `loginOn` is `video.login` while `video` is true, else false. `loginWarning` is `YouTube can flag an account that is used for downloads like this.` while `video` is true and the site is YouTube's, else `null`.
- The popup, under the capture switch, shown only while `video` is true: a plain button `Find video on this page`; a line with `role="status"`; the list; the tick box `Use my login on this site`; and the warning line under it. A click on the button switches it off, shows `Looking for video…` and sends `{ type: 'video-find', tabId }` for the tab the popup was opened on. An answer with `ok: true`: the title and one button per line, the preferred one marked as in the page; `ok: false`: the message, and the hint on a second line; no answer: `Download Manager did not answer`. The button is switched on again. A click on a row shows `Starting…` and sends `{ type: 'video-pick', askId, choice }`; the answer's message is shown (`Download started` when it went well). The tick box is read with `{ type: 'login', host }` when the popup opens and written with `on` when it is used. Nothing is asked about video before the button is clicked.

- [ ] **Step 1: Write the failing tests**
  - connected, `{ has: true, login: false }`, site `page.test` → `video: true`, `loginOn: false`, `loginWarning: null`; with `login: true` → `loginOn: true`.
  - `video` is false, and `loginOn` with it, for each of: the app not running; not linked; `has: false`; `site: null`.
  - site `www.youtube.com` → the warning; `isYouTube` is true for `youtube.com`, `m.youtube.com`, `music.youtube.com`, `youtu.be` and `www.youtube-nocookie.com`, and false for `notyoutube.com`, `youtube.com.evil.test` and `page.test`.
  - the expectations that are there get the fourth argument `{ has: false, login: false }` and the three new keys.
- [ ] **Step 2: Run** `npx vitest run tests/main/extension/popup-view.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** the view, the page and its script.
- [ ] **Step 4: Run** the test and `npm run build:extension` — Expected: PASS and exit 0.
- [ ] **Step 5: Commit** `feat: find video and use a site's login from the extension's popup`

### Task 10: Putting it together, the rehearsal, and the documents

**Files:**
- Modify: `src/main/index.ts`, `README.md`, `download-manager-design.md`

**Interfaces:**
- Consumes: everything above.
- In `startApp`: `createTabSearch({ ask: (url, extra) => ytdlp.ask(url, extra), quality: () => settings.get().videoQuality })`, and `createCapture` gets `video: { find: (ask) => tabSearch.find(ask), addVideo: (video) => manager.addVideo(video) }`.

- [ ] **Step 1: Wire it** and run `npm test`, `npm run typecheck`, `npx eslint .` — Expected: all clean.
- [ ] **Step 2: Build** with `npm run build` — Expected: exit 0; `out/extension/manifest.json` names the seven permissions and `"incognito": "not_allowed"`; `grep -c -E "^(import|export) " out/extension/content.js` prints `0`.
- [ ] **Step 3: Build the unpacked app** (the short-path recipe, `electron-builder --win --dir --publish never`) — Expected: exit 0.
- [ ] **Step 4: Rehearse on the built app, without the internet and without a browser.** A script kept outside the repository plays the browser's part, as in the rehearsal of browser capture (that plan's Task 12, Step 3): it starts the app with a new `--user-data-dir` and a debugging port, starts `cmd /d /c <profile>\browser-link\host.bat chrome-extension://ghojaedineiebemlgnahefejjongcfkc/ --parent-window=0` with its input and output piped, and serves the media of plan 1's Task 12, made the same way, from a server on `127.0.0.1` that records what it is asked. Checked:
  - the `state` after the hello has `video: true`.
  - an ask with `tab` and `pages` at `<server>/page.html`, the media `[<the stream master.m3u8>, <the file clip.mp4 with its size>]`, both `from` the page, `here: 1` and `login: null` → a `videoOffer` whose first row reads `This player's file · MP4 · …` with `media: 1`, and which has a row with `media: null`.
  - `videoPick` of row 0 with `cookie: 'sid=abc'` → `videoAdded` with `ok: true`; the row is `captured: true` and reaches `done` through `aria2`; the server's request for `/clip.mp4` carried `cookie: sid=abc` and the page's address as `referer`.
  - the same ask again, and a pick of a row with `media: null` → a row with `engine: 'ytdlp'` reaches `done`; its file is an MP4 in the Video folder; its `sourcePage` is the page.
  - an ask for `<server>/empty.html` with the stream, `from` that page, as its only media and `login: [<a host-only cookie sid2=xyz for 127.0.0.1>]` → two rows, whose lines start with `240p` and `120p`; the server's request for `/master.m3u8` carried `cookie: sid2=xyz`, the page's address as `referer` and the ask's user agent; after the picked row is done, the profile's `video-engine\cookies` folder is empty, and no row that `window.api.list()` gives holds the text `xyz`.
  - the same ask with the cookie's domain changed to `other.test` → none of the requests it caused carried a `cookie` header.
  - an ask for `<server>/empty.html` without media → `videoNone` with `No video found on this page`.
  - a `videoPick` for an ask that was never made → `videoAdded`, not ok, with the out-of-date words.
  - quitting the app leaves no `yt-dlp.exe` that the app started.
- [ ] **Step 5: Write the README.** Under "Browser capture", a part "Video": the button over the player and what its list shows; `Find video on this page` in the extension's popup for players the button cannot sit on and for full screen; the rows (qualities from the video engine, `This player's file`, other files the page loaded); where the button does not show (capture off in Settings or for the site, a camera picture, a small video) and that the popup's button works there all the same; that neither is there while the app is not running; `Protected video, can't download`; live streams. "Use my login on this site": what it sends, that the app holds the login in memory and in a file only while a program of the video engine runs, that an unfinished video loses it when the app is closed and is started again from its page, that the switch counts for the site the popup names and not for players of other sites inside the page, and the warning about YouTube. Good to know: a file that a page's own script loads piece by piece is not listed as a file; the extension asks the browser for three more permissions and is taken up after a restart of the browser or the reload button on its Extensions page; it can no longer be switched on for private windows; on a page that plays an advert first, or that goes to the next video without loading a page, the list can hold the advert's or the earlier video's stream, and reloading the page with the video itself clears it. "Safety" gains: what the worker looks at (response headers of the kinds of request named in this plan, never a page's content), that the app is told nothing about a tab before the button is clicked, and what a click sends to it. In "What stays with the browser", the line about downloads in a private window now says that the extension does not run in private windows at all.
- [ ] **Step 6: Write the hand list** into the README's "Check it by hand", once in each browser. These pages answered on 2026-12-23; one that no longer does is replaced by another public page of the same kind.
  1. A YouTube video page: the button shows over the player, its list has qualities, and the 1080p row gives an MP4 in the Video folder.
  2. `https://www.w3schools.com/html/html5_video.asp`: the first row is `This player's file`, and it arrives as `mov_bbb.mp4`.
  3. `https://hlsjs.video-dev.org/demo/`: rows with heights, and one MP4 file.
  4. `https://reference.dashif.org/dash.js/latest/samples/dash-if-reference-player/index.html`, after its Load button: rows with heights, and one MP4 file.
  5. A video only signed-in people can watch, on a site you have an account on, YouTube left out: with the switch on, the video downloads. Without it, the list says `This video needs a login` and names the switch, or offers only what the player itself loaded.
  6. `https://reference.dashif.org/dash.js/latest/samples/drm/widevine.html`: the button reads `Protected video, can't download` and does nothing, and the popup says the same.
  7. The popup's `Find video on this page` on page 3 gives the same list.
  8. A page of another site with a YouTube video inside it: the button shows over that player, and the list is that video's.
  9. `https://test-videos.co.uk/vids/bigbuckbunny/mp4/h264/1080/Big_Buck_Bunny_1080_10s_5MB.mp4` opened by itself in a tab: the button shows, and the file downloads.
  10. With capture switched off for the site in the popup, page 2 shows no button, and `Find video on this page` still lists the file. With the app closed, no page shows the button.
  11. A page that shows your camera has no button over that picture.
  12. Leave page 3 playing for five minutes without touching the browser, then press the button: the list still comes.
- [ ] **Step 7: Bring the design up to date.** 5.2 (the list as built: qualities, `This player's file`, other files; the popup's button). 7.4 (sniffed streams are asked about with the browser's `Referer` and `User-Agent`; the login as built: in memory, a file per program, lost when the app closes). 7.7 "Finding video" (the event, what is a stream and what a file, the threshold, what a tab remembers and when it forgets, the ask and its answer, the permissions, private windows, the button's rules). 8 (what is checked of a video ask; where a login's cookies are and are not). 10 (what the tests and the rehearsal cover, the hand list with its pages, and that no test drives a real browser). 11 (step 3 built as two plans). 12 (the threshold settled, and each other call from "Decisions the design left to the builder").
- [ ] **Step 8: Commit** `feat: the video button wired into the app` and `docs: the video button and the login switch`
