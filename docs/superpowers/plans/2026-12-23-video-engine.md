# Video Engine Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A page address pasted into Add URL offers a short list of qualities, and the chosen one downloads as one MP4 file through `yt-dlp`, with pause, resume, the queue, the speed limit and an "Update video engine" button.

**Architecture:** A second engine behind the existing engine interface runs one `yt-dlp.exe` per video and reads its progress from lines of a fixed shape; the download manager holds one engine per kind and gives each row to its own. Before a row exists, the app asks `yt-dlp` what the address offers (`--dump-single-json`) and turns the answer into the quality list. `ffmpeg` joins the parts into MP4, and Deno runs YouTube's scripts for `yt-dlp`. The `yt-dlp.exe` that runs is a copy in the app's data folder, so it can update itself without an update of the app.

**Tech Stack:** Electron 44, TypeScript, React 19, Vitest; `yt-dlp` 2026.12.12, Deno 2.9.10 and FFmpeg 9.1 as separate programs fetched by `scripts/fetch-tools.ps1`. No new npm packages.

**Spec:** `download-manager-design.md` (sections 5.2, 5.3, 7.2, 7.4, 7.5, 7.6, 7.11, 8, 9, 10, 12)

**This is plan 1 of 2 for the design's video step.** It is the app's half and touches no extension code. Plan 2, `2026-12-23-video-button.md`, is the browser's half: finding video on a page, the button over the player, the list in the popup and "Use my login on this site". After this plan the app downloads video from a pasted address; the button comes with plan 2.

## Decisions the design left to the builder

Each is a call made in this plan. The last task writes them into the design.

- **Which `yt-dlp`:** the single file `yt-dlp.exe`. It is the only Windows form that updates itself; its makers mark the zipped form "no auto-update". Cost: it unpacks itself into a temporary folder at every start (a second or two) and leaves that folder behind when it is ended by force. The engine therefore gives it a temporary folder of the app's own and empties it.
- **Where it runs from:** a copy at `<userData>\video-engine\yt-dlp.exe`. The one inside the installed app is the spare: it is copied when there is no copy, when an app update brings a newer one, and when the copy does not run.
- **Deno and FFmpeg:** named to `yt-dlp` by full path at every run (`--no-js-runtimes --js-runtimes deno:<path>`, `--ffmpeg-location <folder>`). A Deno, Node or FFmpeg that happens to be on the PC is never used. `ffmpeg.exe` and `ffprobe.exe` both ship.
- **Which FFmpeg:** the "essentials" build 9.1 from gyan.dev, taken from its GitHub releases: one file per version at a fixed address, with its licence and build notes inside. `yt-dlp`'s own FFmpeg builds are rolling daily builds of FFmpeg's development branch; a build with a version number pins better.
- **Installer size:** grows from 123 MB by roughly 100 to 140 MB (`yt-dlp` 23 MB, Deno about 45 MB, FFmpeg and ffprobe 35 to 75 MB packed).
- **One MP4, always:** `--merge-output-format mp4 --remux-video mp4`. A rare stream whose sound or picture MP4 cannot hold fails with a plain reason rather than landing as another kind of file.
- **Quality list:** one row per picture height, highest first, at most 8. Within a height: H.264 first, then the higher frame rate, then the higher bitrate. A picture-only format is paired with the best sound-only format (the original language first, then AAC, then the higher bitrate). A page with sound only counts as having no video.
- **Size in the list:** shown only where the site states it; "about" when it is the site's estimate. Sizes of streams are not guessed: `yt-dlp` itself stopped estimating them because they were far off.
- **Preferred quality** (Settings > Video): Best available, 2160p, 1440p, 1080p (the default), 720p, 480p, 360p. It only decides which row of the list is chosen first: the highest one not above it, else the lowest.
- **What counts as a page:** the server's first answer says `text/html` or `application/xhtml+xml`, or the address is a list of streams (`.m3u8`, `.mpd`, or their types). Only then is `yt-dlp` asked; a plain file goes to `aria2` as before. An address the server keeps back (for example status 403 for a program that is not a browser) is asked about too, because `yt-dlp` gets through where a plain request does not.
- **A page without video is not added.** Today it would be saved as an `.html` file. The dialog says "No video found on this page".
- **Playlists:** the first video only. **Live streams:** refused with "Live streams are not supported".
- **Pause and resume:** pause ends the job's program and everything it started; resume starts it again and `yt-dlp` carries on with its partial files. They live in a work folder `<download folder>\.video-parts\<12 hex digits>\`, so no half file ever stands under the final name. The work folder goes when the download is done, restarted or removed.
- **Removing an unfinished download** always clears what its engine keeps for carrying on: for a video its parts, for a plain file `aria2`'s small control file. The file itself goes only with "delete files", as before.
- **Speed limit:** given to a video job when it starts (design 7.4). Each video job gets the whole limit, not a share of it.
- **Connections:** "Connections per download" is the number of stream pieces fetched at once (`--concurrent-fragments`). A video that is one plain file comes over one connection.
- **Programs left running:** if the app is ended from outside while a video downloads, `yt-dlp` runs on. The engine notes each job's process number in a file and, at its next start, ends those that are still a `yt-dlp.exe`.
- **A job that ends without an error message** (ended from outside, a crash) is started again, up to 3 times, 2000 ms apart (design 9), then fails with "Video engine stopped unexpectedly".
- **The weekly check is the self-update.** `yt-dlp` cannot only look. Once a week, when no video work runs, the app runs the same self-update the button runs. A fresh copy counts as checked. There is no extra switch: the design puts two things in the Video group.
- **Update only while idle:** refused with "Pause the video downloads first" while a video job runs. While the update runs, video rows wait.
- **Login:** `yt-dlp` runs without any browser login (design 7.4's default). A video that needs one fails with "This video needs a login". The per-site login switch is in plan 2.
- **An address given to the exe** that turns out to be a video page is added in the preferred quality without asking.
- **Offers are remembered** in the main process for 30 minutes (the newest 20). The window sends back the offer's number and the chosen format only, never a file name or an address.

## Global Constraints

- Windows 11, x64. The three programs, pinned; the checksums are the ones GitHub publishes for each release file, read on 2026-12-23:

  | Program | Address | Bytes | SHA-256 |
  | --- | --- | --- | --- |
  | `yt-dlp` 2026.12.12 | `https://github.com/yt-dlp/yt-dlp/releases/download/2026.12.12/yt-dlp.exe` | 23676803 | `4ecf269cf8d492df9a1e5c8b52658a2b531bb18cb7739045229707fa3d8c76b6` |
  | Deno 2.9.10 | `https://github.com/denoland/deno/releases/download/v2.9.10/deno-x86_64-pc-windows-msvc.zip` | 44231544 | `a450f28de01bcad49005eb4a1963883e871c19a0a1f642292882e5d079f3482d` |
  | FFmpeg 9.1 essentials | `https://github.com/GyanD/codexffmpeg/releases/download/9.1/ffmpeg-9.1-essentials_build.zip` | 119467219 | `b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd` |

  Licence texts that ship beside them: `https://raw.githubusercontent.com/yt-dlp/yt-dlp/2026.12.12/THIRD_PARTY_LICENSES.txt` (SHA-256 `510233b06ab5222b087d3384ac82ee3f369fde9991fb71e08175d88b72383584`), `https://raw.githubusercontent.com/yt-dlp/yt-dlp/2026.12.12/LICENSE` (`7e12e5df4bae12cb21581ba157ced20e1986a0508dd10d0e8a4ab9a4cf94e85c`), `https://raw.githubusercontent.com/denoland/deno/v2.9.10/LICENSE.md` (`f62497fffecc0852960c8d3e6934b9db86d16396e9b604072e923892cae3a588`). FFmpeg's licence and build notes are inside its archive.
- **Downloading them needs the owner's yes**, asked once, naming the three programs and the three licence texts, where each comes from and how big it is (about 187 MB in all). Without it, Task 1 is committed without running the script, Tasks 2 to 11 go ahead (they use stand-ins), and the steps of Task 12 that need the real programs wait.
- Besides Task 1's fetch, no step of this plan reaches the internet. Tests that run the real programs use a server on `127.0.0.1` and media they make themselves.
- Every program is started with its arguments as an array, never through a shell. Nothing from a page, a title or an address is ever part of a line a shell reads. An address is always the last argument, after `--`. A value that could begin with `-` is passed in the `--name=value` form.
- `yt-dlp` always runs with `--ignore-config` (never the owner's own `yt-dlp` settings) and, in this plan, without cookies or any browser login.
- No way around protection: never `--allow-unplayable-formats`, no keys, no decryption. A protected video is refused with exactly `Protected video, can't download`.
- Exact words: `Choose a quality`, `Quality`, `Download`, `Back`, `Checking the address…`, `No video found on this page`, `Protected video, can't download`, `Live streams are not supported`, `This video needs a login`, `That quality is no longer offered. Remove the download and add it again.`, `The site's video could not be read. Try "Update video engine" in Settings.`, `Video engine could not start`, `Video engine stopped unexpectedly`, `That list is out of date. Add the address again.`, `Preferred quality`, `Update video engine`, `Video engine is up to date.`, `Video engine updated to <version>.`, `Pause the video downloads first`.
- Numbers: a question to `yt-dlp` may take 60000 ms and answer with at most 52428800 bytes; `--socket-timeout 20`; progress at most every 0.5 s; `--version` may take 30000 ms; the self-update 180000 ms; restart tries 3, 2000 ms apart; offers kept 30 minutes, 20 at most, and the same address asked again within 5 minutes gets the remembered offer; the weekly check is due after 7 days, and 24 hours after one that failed; it is looked at 60 s after the app starts and every 6 hours; a title is cut to 120 characters; the list has at most 8 rows.
- What the engine may delete, and nothing else: files directly inside a job's own work folder `<download folder>\.video-parts\<12 hex digits>` and then that folder and `.video-parts` when they are empty (`rmdir`, never a walk into sub-folders); folders named `_MEI…` inside `<userData>\video-engine\temp`; its own notes in `<userData>\video-engine`.
- Tests and checks never run the real self-update, never end a process they did not start, never run the installer, never write the registry and never touch the owner's browser profiles.
- ESLint: every function declaration has a return type; `eslint.config.mjs` is not edited. One solid blue button per screen or dialog. Plain words in every message.
- Branch `video-capture`. Commits carry the personal identity already set in this repository, no attribution lines. Nothing is pushed.

## Review Focus

- A title with characters Windows refuses, a very long one, one in another alphabet, one made only of symbols: the row gets a usable name and the finished file is found under exactly that name. What no test covers: a download folder so deep that the whole path is longer than Windows allows. (Tasks 2, 7, 12)
- Output the engine does not expect: `NA` in every field, a size that shrinks or is passed, two parts, a line cut in half, an end without an error line, an answer that is not JSON or is huge. No crash, never more than 100 %, a plain reason. What no test covers: a later `yt-dlp` that renames a field of the progress line; only Task 12's run against the real program would show it. (Tasks 3, 4, 7, 8, 12)
- The app ended from outside while a video downloads: at the next start the `yt-dlp.exe` left running is ended before the row carries on, so two programs never write one file. What no test covers: Windows having given that process number to another `yt-dlp.exe` the owner started themselves; it would be ended. (Tasks 7, 12)
- The self-update going wrong: no network, no answer, a new copy that does not run. The engine is usable afterwards with the copy it had, and the weekly check waits a day before it tries again. (Task 8)
- One engine's trouble is not the other's: `aria2` restarting or down while a video runs, the video engine updating or missing while files download, two jobs with the same id from two engines. (Task 6)

---

**Every task:** tests are written first and seen to fail. A task ends with `npm test` (whole suite green), `npm run typecheck`, `npx eslint .` and `npx prettier --check src tests scripts`, then its commit.

### Task 1: The three programs

**Files:**
- Create: `scripts/tool-files.json`
- Modify: `scripts/tools.lock.json`, `scripts/fetch-tools.ps1`, `scripts/check-tools.mjs`, `electron-builder.yml`, `THIRD-PARTY-NOTICES.md`
- Test: `tests/main/tools.test.ts`

**Interfaces:**
- Produces, in `resources\bin` after the script has run (the folder stays out of git): `aria2c.exe`, `aria2-COPYING.txt`, `yt-dlp.exe`, `yt-dlp-LICENSE.txt`, `yt-dlp-THIRD_PARTY_LICENSES.txt`, `deno.exe`, `deno-LICENSE.md`, `ffmpeg.exe`, `ffprobe.exe`, `ffmpeg-LICENSE.txt`, `ffmpeg-README.txt`, and `tools.json` (the versions that are there).
- Produces, `scripts/tool-files.json`: a JSON list of the first eleven names above, in that order. `check-tools.mjs` reads it.
- Produces, `scripts/tools.lock.json`: `aria2` unchanged, and

```json
"ytdlp": {
  "version": "2026.12.12", "url": "<address from Global Constraints>", "sha256": "<its SHA-256>",
  "texts": [
    { "as": "yt-dlp-THIRD_PARTY_LICENSES.txt", "url": "<address>", "sha256": "<its SHA-256>" },
    { "as": "yt-dlp-LICENSE.txt", "url": "<address>", "sha256": "<its SHA-256>" }
  ]
},
"deno": { "version": "2.9.10", "url": "…", "sha256": "…", "texts": [{ "as": "deno-LICENSE.md", "url": "…", "sha256": "…" }] },
"ffmpeg": { "version": "9.1", "url": "…", "sha256": "…" }
```

- [ ] **Step 1: Write the failing tests** (they read the files as text; no program is run)
  - the lock has `aria2`, `ytdlp`, `deno`, `ffmpeg`; the three new `url` and `sha256` values, and the three texts', equal the ones in Global Constraints; every `sha256` is 64 lower-case hex digits; every `url` begins with `https://github.com/` or `https://raw.githubusercontent.com/`.
  - `tool-files.json` is exactly the eleven names.
  - each name stands as its own line under the `resources/bin` filter of `electron-builder.yml`, and that filter has eleven lines.
  - `check-tools.mjs` mentions `tool-files.json` and no file name of its own.
  - `THIRD-PARTY-NOTICES.md` names each of the six licence and notes files.
- [ ] **Step 2: Run** `npx vitest run tests/main/tools.test.ts` — Expected: FAIL.
- [ ] **Step 3: Write the lock, the list, the build check and the installer filter.**
- [ ] **Step 4: Rewrite `scripts/fetch-tools.ps1`** for the four programs. One new, empty temporary folder holds every download and is removed at the end. Each download is checked against its SHA-256 before anything is unpacked or copied; a wrong or missing hash prints the hash found and ends with exit code 1, as today. From the Deno archive only `deno.exe` is taken; from the FFmpeg archive `<top folder>\bin\ffmpeg.exe`, `<top folder>\bin\ffprobe.exe`, `<top folder>\LICENSE` (as `ffmpeg-LICENSE.txt`) and `<top folder>\README.txt` (as `ffmpeg-README.txt`); a missing entry stops the script with its name. A program whose files are all in `resources\bin` and whose version stands in `resources\bin\tools.json` is skipped with a line saying so; `-Force` fetches everything again.
- [ ] **Step 5: Write the notices.** `THIRD-PARTY-NOTICES.md` gets a section each for `yt-dlp` (finds and downloads video; its own code is under the Unlicense, the single-file program also contains parts under the GNU GPL version 3 or later, so that copy as a whole is under the GPL; texts in `bin/yt-dlp-LICENSE.txt` and `bin/yt-dlp-THIRD_PARTY_LICENSES.txt`; source at `https://github.com/yt-dlp/yt-dlp/tree/2026.12.12`; the app starts it as a separate program; after "Update video engine" the copy in the app's data folder is a newer release from the same place), Deno (runs scripts for `yt-dlp`; MIT; `bin/deno-LICENSE.md`; `https://github.com/denoland/deno/tree/v2.9.10`) and FFmpeg (joins video and sound; the unchanged "essentials" build 9.1 by gyan.dev, GNU GPL version 3; `bin/ffmpeg-LICENSE.txt`; `bin/ffmpeg-README.txt` lists what it was built from; source at `https://github.com/FFmpeg/FFmpeg` and `https://github.com/GyanD/codexffmpeg/releases/tag/9.1`).
- [ ] **Step 6: Run** the test — Expected: PASS.
- [ ] **Step 7: Ask the owner, then fetch.** Ask as Global Constraints says. After a yes run `pwsh scripts/fetch-tools.ps1` — Expected: exit 0 and the twelve files in `resources\bin`. Run it again — Expected: four "already there" lines, nothing downloaded. Run `resources\bin\yt-dlp.exe --version` — Expected: `2026.12.12`. Run `resources\bin\deno.exe --version` and `resources\bin\ffmpeg.exe -version` — Expected: `deno 2.9.10` and `ffmpeg version 9.1` in the first line. Run `node scripts/check-tools.mjs` — Expected: exit 0. If an archive is laid out differently from Step 4, rule on the smallest change to the script and say so in the ledger.
- [ ] **Step 8: Commit** `build: fetch yt-dlp, Deno and FFmpeg beside aria2`

### Task 2: What a video row is made of

**Files:**
- Modify: `src/shared/types.ts`, `src/main/store/store.ts`, `src/main/settings/settings.ts`, `src/main/files/names.ts`, `src/main/downloads/manager.ts` (one line), `tests/helpers/row.ts`, `tests/helpers/sample.ts`
- Test: `tests/main/store.test.ts`, `tests/main/settings.test.ts`, `tests/main/names.test.ts`

**Interfaces:**
- Produces, `types.ts`:

```ts
export type VideoQuality = 'best' | '2160p' | '1440p' | '1080p' | '720p' | '480p' | '360p'
export const VIDEO_QUALITIES: VideoQuality[] // in that order
/** One quality a video can be had in. */
export interface VideoChoice {
  /** The video engine's own words for it. Sent back unchanged to ask for it. */
  format: string
  /** "1080p", "720p60", or "Original" when the height is not known. */
  label: string
  height: number | null
  /** null when the site does not say. */
  totalBytes: number | null
  /** true when totalBytes is the site's estimate. */
  approximate: boolean
}
/** What an address offers, as the Add dialog shows it. */
export interface VideoOffer { id: number; title: string; choices: VideoChoice[]; /** Index of the choice chosen first. */ preferred: number }
export type AddResult = { ok: true; id: number } | { ok: false; message: string; video?: VideoOffer }
export interface VideoEngineStatus { state: 'ready' | 'updating' | 'down'; version: string | null; /** ISO time of the last finished check. */ checkedAt: string | null }
export interface VideoUpdateResult { updated: boolean; version: string }
```

- Produces: `DownloadRecord.videoFormat: string | null` (column `video_format text`, added like the other later columns; `SCHEMA_VERSION` 4); `Settings.videoQuality: VideoQuality` (default `'1080p'`, refused with `Choose a quality from the list`).
- Produces, `names.ts`: `videoFileName(title: string): string` — every `/` and `\` becomes `-`, each run of white space one space, a final `.mp4` in any case is dropped, then `cleanFileName`; nothing usable left gives `video`; the result is cut to 120 characters, loses dots and spaces at its end, and gets `.mp4`.
- `manager.ts` `addRow` passes `videoFormat: null` for now (Task 9 changes it). `row()` and `sample()` get `videoFormat: null`.

- [ ] **Step 1: Write the failing tests**
  - store: a download saved with `engine: 'ytdlp'` and `videoFormat: '137+140'` reads back the same; one saved without reads `null`. A database made by the build before this one (version 3, no `video_format` column, one row in it) opens, keeps its row with `videoFormat: null`, and then says version 4.
  - settings: the default is `'1080p'`; a database from before reads the default; each of the seven values is saved; `'4k'`, `1080` and `null` are refused with the quality message.
  - `videoFileName`: `'AC/DC: Live at "River Plate"?'` → `AC-DC Live at River Plate.mp4`; `'Line one\nLine two'` → `Line one Line two.mp4`; `'Wait...'` → `Wait.mp4`; `'clip.MP4'` → `clip.mp4`; `'CON'` → `_CON.mp4`; `''`, `'???'` and `' . '` → `video.mp4`; 300 times `a` → 120 times `a` and `.mp4`; `'Видео 日本語'` → `Видео 日本語.mp4`.
- [ ] **Step 2: Run** `npx vitest run tests/main/store.test.ts tests/main/settings.test.ts tests/main/names.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.** Settings objects written out in other tests get the new key.
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Commit** `feat: a download can be a video in a chosen quality`

### Task 3: Reading what yt-dlp prints

**Files:**
- Create: `src/main/engine/ytdlp/output.ts`
- Test: `tests/main/ytdlp-output.test.ts`

**Interfaces:**
- Produces:

```ts
export const PROGRESS_MARK = 'dm-progress'
export const FILE_MARK = 'dm-file'
/** One line of the shape dm-progress|status|downloaded|total|estimate|speed|fragment index|fragment count|format id */
export interface ProgressLine {
  status: string
  formatId: string
  doneBytes: number | null
  totalBytes: number | null
  estimateBytes: number | null
  speedBps: number | null
  fragmentIndex: number | null
  fragmentCount: number | null
}
/** null for any other line. A field that is not a number of zero or more ("NA", "None", text) is null. */
export function parseProgress(line: string): ProgressLine | null
/** The path in a line of the shape dm-file|<path>, or null. */
export function parseFileLine(line: string): string | null
export interface Tally { add(line: ProgressLine): { doneBytes: number; totalBytes: number | null } }
/** Adds up a download made of this many parts (picture and sound are two). */
export function createTally(parts: number): Tally
export interface Failure { reason: string; protected?: true }
/** The plain reason for what yt-dlp wrote to its error output. The last line that starts with "ERROR:" decides. */
export function reasonFor(errorOutput: string): Failure
export function hasError(errorOutput: string): boolean
/** "2026.12.12" from the answer to --version, or null. */
export function versionFrom(output: string): string | null
/** Whether a is newer than b. Both are numbers joined by dots, compared number by number. */
export function isNewer(a: string, b: string): boolean
```

- Tally rules: a part is known by its format id; a line that follows a `finished` line under the same id begins a new part; a part's count never goes down; a `finished` line's count is its total when it has one. `doneBytes` is the sum over the parts seen. `totalBytes` is the sum of their totals (the total, else the estimate) once as many parts as expected have been seen and each has one, and it is never below `doneBytes`; until then `null`.
- Reasons, first match wins, letters in any case, after `ERROR: ` and a leading `[name] id: ` have been removed:

  | The line holds | Reason |
  | --- | --- |
  | the word `DRM` | `Protected video, can't download`, with `protected: true` |
  | `Unsupported URL`, `No video formats found`, `No media found` | `No video found on this page` |
  | `Requested format is not available` | `That quality is no longer offered. Remove the download and add it again.` |
  | `not available in your country`, `geo` followed by `restrict` | `This video is not available in your country` |
  | `Sign in`, `log in`, `login`, `--cookies`, `members-only`, `Private video` | `This video needs a login` |
  | `live event`, `is live`, `will begin`, `Premieres in` | `Live streams are not supported` |
  | `HTTP Error 404` | `Video not found` |
  | `HTTP Error 403` | `The site refused the download` |
  | `HTTP Error 429` | `The site is limiting requests. Try again later.` |
  | `Video unavailable`, `has been removed`, `no longer available` | `This video is not available` |
  | `timed out`, `getaddrinfo`, `Connection refused`, `Connection reset`, `Unable to connect`, `unreachable` | `Could not reach the site` |
  | `No space left`, `Errno 28` | `The disk is full` |
  | `ffmpeg` or `ffprobe` together with `not found` or `not installed` | `Video tools are missing` |
  | `Postprocessing`, `Conversion failed` | `Could not turn the video into an MP4 file` |
  | `please report this issue`, `Unable to extract`, `nsig`, `Signature extraction` | `The site's video could not be read. Try "Update video engine" in Settings.` |
  | anything else | the line itself, cut to 200 characters |
  | no `ERROR:` line at all | `Video download failed` |

- [ ] **Step 1: Write the failing tests**
  - `parseProgress('dm-progress|downloading|1048576|10485760|NA|524288.5|NA|NA|137')` → `{ status: 'downloading', formatId: '137', doneBytes: 1048576, totalBytes: 10485760, estimateBytes: null, speedBps: 524289, fragmentIndex: null, fragmentCount: null }`.
  - `'dm-progress|downloading|2097152|NA|31457280.0|NA|3|12|hls-1080'` → estimate `31457280`, fragment `3` of `12`, speed `null`. `'dm-progress|finished|NA|5242880|NA|NA|NA|NA|140'` → `finished`, `doneBytes: null`, `totalBytes: 5242880`.
  - a format id with a bar in it (`…|NA|a|b`) → `formatId: 'a|b'`; `-5`, `None` and `abc` in a number field → `null`; `'[download] Destination: x'`, `''` and `'dm-progress|downloading|1'` → `null`.
  - `parseFileLine('dm-file|C:\\dl\\Video\\My clip.mp4')` → that path; `'dm-file|'` and `'x'` → `null`.
  - tally of 2 parts: (`137`, downloading, 100 of 1000) → `{ doneBytes: 100, totalBytes: null }`; (`137`, finished, total 1000) → `{ 1000, null }`; (`140`, downloading, 50 of 200) → `{ 1050, 1200 }`; (`140`, finished, total 200) → `{ 1200, 1200 }`.
  - tally of 1 part: (downloading 300, estimate 900) → `{ 300, 900 }`; then (950, estimate 900) → `{ 950, 950 }`; a count of 500 followed by 400 stays 500; nothing known → `{ 0, null }`.
  - tally of 2 parts where every line carries the id `NA`: (finished, total 1000), then (downloading, 10 of 200) → `{ 1010, 1200 }`.
  - `reasonFor`, one line per row of the table, written the way `yt-dlp` writes them, among them: `ERROR: [generic] Unsupported URL: https://example.com/`; `ERROR: [DRM] The requested site is known to use DRM protection. It will NOT be supported.`; `ERROR: [youtube] abc: Sign in to confirm you’re not a bot. Use --cookies-from-browser or --cookies for the authentication.`; `ERROR: [youtube] abc: Requested format is not available. Use --list-formats for a list of available formats`; `ERROR: unable to download video data: HTTP Error 403: Forbidden`; `ERROR: [generic] Unable to download webpage: <urlopen error [Errno 11001] getaddrinfo failed>`; `ERROR: [youtube] abc: Video unavailable. This video is not available in your country` (the country reason, not the general one); `ERROR: Postprocessing: Conversion failed!`; `ERROR: [x] 1: Unable to extract video data; please report this issue on https://github.com/yt-dlp/yt-dlp/issues`.
  - two error lines: the last decides; `WARNING:` lines are ignored; `''` → `Video download failed`; `ERROR: [x] 1: Something new happened` → `Something new happened`; a line of 500 characters is cut to 200.
  - `hasError('WARNING: x\nERROR: y')` → `true`; `hasError('WARNING: x')` → `false`.
  - `versionFrom('2026.12.12\r\n')` → `2026.12.12`; `'2026.12.12.232901'` stays whole; `'yt-dlp: error'` and `''` → `null`.
  - `isNewer('2026.12.20', '2026.12.12')` → `true`; equal → `false`; `('2026.12.12.1', '2026.12.12')` → `true`; `('2026.2.1', '2026.12.1')` → `false`.
- [ ] **Step 2: Run** `npx vitest run tests/main/ytdlp-output.test.ts` — Expected: FAIL (module missing).
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat: read yt-dlp's progress, errors and version`

### Task 4: The quality list

**Files:**
- Create: `src/main/video/choices.ts`
- Test: `tests/main/video-choices.test.ts`

**Interfaces:**
- Consumes: `VideoChoice`, `VideoQuality` (Task 2).
- Produces:

```ts
export interface Found { title: string; /** The video's own page, when yt-dlp names one. */ pageUrl: string | null; live: boolean; choices: VideoChoice[] }
/** What yt-dlp's answer to --dump-single-json offers, or null when it holds no video. Never throws, whatever it is given. */
export function foundIn(answer: unknown): Found | null
/** The choice chosen first: the highest one not above the preferred quality, else the lowest with a known height, else 0. */
export function preferredIndex(choices: VideoChoice[], quality: VideoQuality): number
```

- Rules, in the order they apply. An answer whose `_type` is `playlist` stands for its first entry. A format is left out when its `format_id` is not text without white space, when `has_drm` is `true`, when `ext` or `protocol` is `mhtml`, or when both `vcodec` and `acodec` are `none`. Sound-only: `vcodec` is `none`. Picture-only: `acodec` is `none`. The others count as having a picture. Picture formats are grouped by `height` (a whole number above 0; anything else is the group "not known"). Within a group the best is the one with the lowest codec rank (`avc1` or `h264` 0, `hev1`, `hvc1` or `h265` 1, `vp09` or `vp9` 2, `av01` 3, others 4), then the higher `fps`, then the higher `tbr`, then the later one in the list. A picture-only format is joined with `+` to the best sound-only format: highest `language_preference` (not given counts as −1), then `mp4a` or `aac` before `opus` before others, then the higher `abr` (else `tbr`), then the later one. With no sound-only format it stands alone. Size: `filesize`, else `filesize_approx` (that makes it approximate); if any part has neither, the size is not known. Label: `<height>p`, with the rounded `fps` added when it is 50 or more; `Original` for the group "not known". Order: highest first, `Original` last, the first 8. No picture format left: `null`. `title`: the answer's `title`, else its `id`, else `video`. `pageUrl`: `webpage_url` when it is an `http` or `https` address. `live`: `is_live` is `true`, or `live_status` is `is_live` or `is_upcoming`.

- [ ] **Step 1: Write the failing tests.** The first uses this answer (`title: 'A/B: test?'`, `webpage_url: 'https://video.test/watch?v=abc'`):

  | `format_id` | `ext` | `height` | `fps` | `vcodec` | `acodec` | `tbr` / `abr` | size | other |
  | --- | --- | --- | --- | --- | --- | --- | --- | --- |
  | `sb0` | `mhtml` | | | `none` | `none` | | | |
  | `139` | `m4a` | | | `none` | `mp4a.40.5` | abr 48 | `filesize` 100 | |
  | `140` | `m4a` | | | `none` | `mp4a.40.2` | abr 129 | `filesize` 1000 | `language_preference` 10 |
  | `140-dub` | `m4a` | | | `none` | `mp4a.40.2` | abr 129 | `filesize` 1000 | `language_preference` −1 |
  | `251` | `webm` | | | `none` | `opus` | abr 160 | `filesize` 1200 | `language_preference` 10 |
  | `18` | `mp4` | 360 | 30 | `avc1.42001E` | `mp4a.40.2` | tbr 500 | `filesize_approx` 5000 | |
  | `136` | `mp4` | 720 | 30 | `avc1.4d401f` | `none` | tbr 1500 | `filesize` 20000 | |
  | `247` | `webm` | 720 | 30 | `vp09.00.31.08` | `none` | tbr 1800 | `filesize` 18000 | |
  | `137` | `mp4` | 1080 | 30 | `avc1.640028` | `none` | tbr 4000 | `filesize` 40000 | |
  | `299` | `mp4` | 1080 | 60 | `avc1.64002a` | `none` | tbr 6000 | `filesize` 60000 | |
  | `303` | `webm` | 1080 | 60 | `vp09.00.41.08` | `none` | tbr 5000 | `filesize` 50000 | |
  | `313` | `webm` | 2160 | 30 | `vp09.00.51.08` | `none` | tbr 15000 | | |

  Expected choices, in order: `{ format: '313+140', label: '2160p', height: 2160, totalBytes: null, approximate: false }`, `{ format: '299+140', label: '1080p60', height: 1080, totalBytes: 61000, approximate: false }`, `{ format: '136+140', label: '720p', height: 720, totalBytes: 21000, approximate: false }`, `{ format: '18', label: '360p', height: 360, totalBytes: 5000, approximate: true }`; `title` and `pageUrl` as given; `live` false.
  - two stream formats without sizes (`hls-500` at 360, `hls-1500` at 720, both with picture and sound) → `hls-1500` as `720p` then `hls-500` as `360p`, sizes `null`.
  - two formats without a height or codecs (`0` with tbr 800, `1` with tbr 2000) → one choice, `format: '1'`, `label: 'Original'`, `height: null`.
  - a playlist with two entries → the first one's choices; with no entries → `null`.
  - every picture format marked `has_drm: true` → `null`; one of two marked → only the other.
  - sound formats only, `formats: []`, no `formats`, `null`, `'text'` and `42` → `null`.
  - `is_live: true` → `live` true; `live_status: 'is_upcoming'` → true.
  - nine heights from 144 to 4320 → the eight highest; a format id with a space in it is left out; a missing title gives the `id`.
  - `preferredIndex` with heights 2160, 1080, 720, 360: `best` → 0, `1080p` → 1, `1440p` → 1, `480p` → 3, `360p` → 3; with heights 1080, 720 and `480p` → 1; with one `Original` → 0; with 1080 and `Original` and `720p` → 0.
- [ ] **Step 2: Run** `npx vitest run tests/main/video-choices.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat: the quality list from yt-dlp's answer`

### Task 5: The commands and the programs

**Files:**
- Create: `src/main/engine/ytdlp/args.ts`, `src/main/engine/ytdlp/process.ts`
- Modify: `src/main/engine/engine.ts` (the job's new field only)
- Test: `tests/main/ytdlp-args.test.ts`, `tests/integration/tool-process.test.ts`

**Interfaces:**
- Produces, `engine.ts`: `EngineJobSpec.videoFormat: string | null` — the chosen quality of a video, in the engine's own words; `null` for a plain file. Every place that builds a spec passes it: `manager.ts` passes `row.videoFormat`.
- Produces, `args.ts`:

```ts
export interface ToolPaths { /** Holds ffmpeg.exe and ffprobe.exe. */ ffmpegFolder: string; /** deno.exe */ deno: string; cacheFolder: string }
export const VERSION_ARGS = ['--ignore-config', '--version']
export const UPDATE_ARGS = ['--ignore-config', '--update']
/** <the file's folder>\.video-parts\<the first 12 hex digits of the SHA-1 of the file's name in small letters> */
export function workFolderFor(filePath: string): string
/** How many files a format is made of: '137+140' is 2, '18' is 1. */
export function partsIn(format: string): number
export function inspectArgs(url: string, tools: ToolPaths): string[]
/** Throws when the spec has no videoFormat, one with white space in it, or a header with a line break or a colon in its name. */
export function jobArgs(spec: EngineJobSpec, extra: { tools: ToolPaths; limitBps: number | null }): string[]
```

- The arguments, exactly. Shared start: `--ignore-config`, `--encoding`, `utf-8`, `--color`, `never`, `--no-playlist`, `--playlist-items`, `1`, `--socket-timeout`, `20`, `--cache-dir`, `<cacheFolder>`, `--ffmpeg-location`, `<ffmpegFolder>`, `--no-js-runtimes`, `--js-runtimes`, `deno:<deno>`.
  - `inspectArgs`: the shared start, then `--no-warnings`, `--dump-single-json`, `--`, `<url>`.
  - `jobArgs`: the shared start, then `--no-simulate`, `--progress`, `--newline`, `--progress-delta`, `0.5`, `--progress-template`, `download:dm-progress|%(progress.status)s|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.fragment_index)s|%(progress.fragment_count)s|%(info.format_id)s`, `--print`, `after_move:dm-file|%(filepath)s`, `--paths`, `home:<folder>`, `--paths`, `temp:<work folder>`, `--output=<file name without .mp4, each % doubled>.%(ext)s`, `--format=<videoFormat>`, `--merge-output-format`, `mp4`, `--remux-video`, `mp4`, `--concurrent-fragments`, `<connections, held between 1 and 16>`, `--match-filters`, `!is_live`, then `--limit-rate`, `<limitBps>` when there is a limit, then `--add-headers`, `<name>:<value>` for each header, then `--`, `<url>`.
  - These were checked against `yt-dlp`'s own README on 2026-12-23, not against the program. Task 12 runs them against it; a difference found there is ruled on and the test here changed to match.
- Produces, `process.ts`:

```ts
export interface ToolRun {
  /** null when the program could not be started. */
  pid: number | null
  /** Whole lines as UTF-8, without their line ends. A last line without a line end is handed over when the program ends. */
  onLine(cb: (from: 'out' | 'err', line: string) => void): void
  /** The exit code; null when it was ended or never started. Resolves after the last line was handed over. Never rejects. */
  ended: Promise<number | null>
  /** Ends the program and everything it started. Resolves when it is gone. */
  stop(): Promise<void>
}
export type StartTool = (exe: string, args: string[], env: NodeJS.ProcessEnv) => ToolRun
/** No shell, no window, arguments as given. */
export const startTool: StartTool
export interface Collected { code: number | null; out: string; err: string; timedOut: boolean; tooBig: boolean }
/** Waits for a run to end and keeps what it wrote. Stops it when it takes too long or writes too much. */
export function collect(run: ToolRun, limits: { timeoutMs: number; maxBytes: number }): Promise<Collected>
/** taskkill /pid <pid> /t /f. Never rejects. */
export function endTree(pid: number): Promise<void>
/** The program a process number belongs to now, in small letters ("yt-dlp.exe"), or null. Read from tasklist. */
export function imageOf(pid: number): Promise<string | null>
```

- [ ] **Step 1: Write the failing tests**
  - args: with tools `{ ffmpegFolder: 'C:\\app\\bin', deno: 'C:\\app\\bin\\deno.exe', cacheFolder: 'C:\\data\\cache' }`, `inspectArgs('https://video.test/watch?v=1', tools)` equals the list above, written out in full.
  - `jobArgs` for `{ url: 'https://video.test/w', folder: 'C:\\dl\\Video', fileName: '100% real.mp4', connections: 8, headers: {}, continuePartial: false, videoFormat: '299+140' }` without a limit equals the list above, written out in full, with `--output=100%% real.%(ext)s`, `--format=299+140`, `home:C:\dl\Video` and `temp:` followed by `workFolderFor('C:\\dl\\Video\\100% real.mp4')`.
  - with `limitBps: 65536` the pair `--limit-rate`, `65536` stands before `--`; with headers `{ Referer: 'https://a.test/', 'User-Agent': 'UA 1' }` two `--add-headers` pairs do; `connections: 99` gives `16` and `0` gives `1`; the address is always the last element and `--` the one before it, also for the address `--exec=calc`.
  - a file name that begins with `-` stays inside `--output=`; `videoFormat` `null`, `''` and `'a b'` throw; a header value with `\n` and a header named `a:b` throw.
  - `workFolderFor('C:\\dl\\Video\\My Clip.mp4')` is `C:\dl\Video\.video-parts\` and 12 hex digits, the same for `my clip.MP4`, another for `Other.mp4`.
  - `partsIn('137+140')` → 2; `'18'` → 1; `'a+b+c'` → 3.
  - process (the program is `process.execPath` with `-e`): text `a\nb\r\nc` on the output and `e1\n` on the error output arrive as `out` lines `a`, `b`, `c` and `err` line `e1`, and `ended` is `0`; one line of 3000000 characters arrives whole; exit code 3 is reported; `C:\no\such.exe` gives `pid: null`, `ended` `null` and throws nothing.
  - `stop()`: a program that starts a second one and prints both process numbers, both running forever → after `stop()` neither is alive (`process.kill(pid, 0)` throws for both) within 5000 ms.
  - `collect`: a program that never ends, with `timeoutMs: 300` → `timedOut: true` and the program is gone; one that writes 10000 bytes, with `maxBytes: 1000` → `tooBig: true`.
  - `imageOf(process.pid)` is `node.exe`; of a program that has ended, `null`.
- [ ] **Step 2: Run** `npx vitest run tests/main/ytdlp-args.test.ts tests/integration/tool-process.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** both files and the new field.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat: yt-dlp's command lines and a runner for programs`

### Task 6: A manager for more than one engine

**Files:**
- Modify: `src/main/engine/engine.ts`, `src/main/engine/aria2/engine.ts`, `src/main/downloads/manager.ts`, `src/main/settings/apply.ts`, `src/main/index.ts`, `tests/helpers/fake-engine.ts`
- Test: `tests/main/manager.test.ts`, `tests/integration/aria2-engine.test.ts`, `tests/main/ipc-settings.test.ts` (it covers `applySettings`), `tests/main/ipc.test.ts` (its rig builds a manager)

**Interfaces:**
- Produces, `engine.ts`:

```ts
/** The file a job writes. */
export interface JobFile { folder: string; fileName: string }
// the 'done' event gains: totalBytes?: number — the finished file's size, when it is not what was counted on the way
export interface Engine {
  // …as before, and:
  /** Whether an unfinished job for this file left something on disk to carry on from. */
  hasLeftovers(file: JobFile): boolean
  /** Removes what an unfinished job for this file keeps beside the file itself. Never the file. */
  discard(file: JobFile): Promise<void>
}
```

- `aria2`: `hasLeftovers` is "the control file is there"; `discard` deletes the control file. `controlFileFor` stays where it is; the manager no longer uses it.
- Produces, `fake-engine.ts`: `createFakeEngine(kind: EngineKind = 'aria2')`; `leftovers: Set<string>` (full paths); `hasLeftovers` reads it; `discard` adds `discard:<full path>` to `calls` and takes the path out.
- Produces, `ManagerDeps`: `engines: Engine[]` in place of `engine` (one per kind). `ApplyDeps`: `engines: Pick<Engine, 'setSpeedLimit'>[]` in place of `engine`; the limit goes to each. `index.ts` passes `[engine]` to both for now.
- Manager rules. Each engine has its own status and its own listener. A queued row starts only while its own engine is ready; a row whose engine is not ready, or is not among the engines, is passed over and the rows behind it still start. An event reaches only rows of the engine it came from: job ids are matched together with the kind. `restarted` and a status that is not `ready` touch only that engine's rows. A launch that fails while the row's engine is not ready puts the row back in the queue, as today. A `done` event with `totalBytes` sets the row's size and count to it. Where the manager deleted or looked for the control file it now asks the row's engine: `continuePartial` is `row.doneBytes > 0 || engine.hasLeftovers(file)`, and `discard(file)` is called where the control file was deleted, in the same order. Removing a row that is not done calls `discard` also when its files are kept. A name counts as taken when a file is there, a row has it, or an engine has leftovers under it.

- [ ] **Step 1: Write the failing tests.** The rig builds `engines: [engine]`; `setup({ engine: x })` becomes `setup({ engines: [x] })`; the five expectations on `controlFileFor` become `expect(engine.calls).toContain('discard:' + full)`. New, with a second fake engine of kind `ytdlp` and a video row put into the store before the manager is made (`engine: 'ytdlp'`, `videoFormat: '137+140'`, `fileName: 'v.mp4'`, `category: 'video'`):
  - the video row starts on the video engine with `{ url, folder, fileName: 'v.mp4', connections: 8, headers: {}, continuePartial: false, videoFormat: '137+140' }`; the file engine starts nothing; a plain row's spec has `videoFormat: null`.
  - the video engine says `restarting` before the rows are queued: the video row stays `queued` and a file row behind it runs; back to `ready`, the video row starts.
  - the file engine goes `down`: a running video row stays `running` with its job id; the file rows go back to `queued`.
  - the file engine says `restarted`: the video row keeps its job id.
  - both engines name their job `job-1`: `progress` from the video engine changes only the video row; `done` from the file engine finishes only the file row.
  - `done` with `totalBytes: 4321` → the row's `totalBytes` and `doneBytes` are 4321; `done` without it → as before.
  - removing the video row with its files: the video engine's calls hold `discard:<folder>\v.mp4`, `files.remove` was called with that path, and the file engine saw no `discard`. Removing an unfinished row without its files: `discard` is called, `files.remove` is not.
  - restart of the video row: `discard` on its engine, then a start with `continuePartial: false`.
  - the video engine has leftovers for a row with `doneBytes: 0`: it is started with `continuePartial: true`.
  - a new download whose name has leftovers of the file engine under it is filed as `a (1).zip`.
  - a `ytdlp` row with only the file engine given stays `queued`, and it can be removed.
  - `aria2` (integration): `hasLeftovers` is true for a paused job's file and false after `discard`; `discard` leaves the partial file itself.
  - `applySettings` with two engines: both get `limit:65536`, and `limit:off` when the limit is switched off.
- [ ] **Step 2: Run** `npx vitest run tests/main/manager.test.ts tests/main/ipc-settings.test.ts tests/integration/aria2-engine.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test` — Expected: PASS, every earlier manager test included.
- [ ] **Step 5: Commit** `refactor: the download manager runs one engine per kind`

### Task 7: The video engine's jobs

**Files:**
- Create: `src/main/engine/ytdlp/engine.ts`, `tests/helpers/fake-tools.ts`
- Test: `tests/main/ytdlp-engine.test.ts`

**Interfaces:**
- Consumes: `Engine`, `JobFile`, `EngineJobSpec` (Tasks 5, 6); `jobArgs`, `workFolderFor`, `partsIn`, `VERSION_ARGS`, `ToolPaths` (Task 5); `StartTool`, `collect` (Task 5); everything of Task 3.
- Produces:

```ts
export interface YtdlpDeps {
  /** The yt-dlp.exe that is run. */
  exe: string
  tools: ToolPaths
  /** The engine's own folder. It keeps temp\ and jobs.json there. */
  dataFolder: string
  start: StartTool
  endTree(pid: number): Promise<void>
  imageOf(pid: number): Promise<string | null>
  /** Resolves this many milliseconds later. Without it, a timer. */
  wait?: (ms: number) => Promise<void>
}
export type YtdlpEngine = Engine & {
  /** The version the program gave at init, or null. */
  version(): string | null
  /** Whether one of its programs is running. A paused job has none. */
  busy(): boolean
}
export function createYtdlpEngine(deps: YtdlpDeps): YtdlpEngine
```

- Produces, `fake-tools.ts`: `createFakeTools(): { start: StartTool; runs: FakeRun[]; next(): Promise<FakeRun> }`, where a `FakeRun` has `exe`, `args`, `env`, `pid`, `out(line)`, `err(line)`, `end(code)` and `stopped`; `stop()` on its `ToolRun` sets `stopped` and ends it with `null`.
- Rules. `kind` is `ytdlp`. Every program gets the app's environment with `TEMP` and `TMP` set to `<dataFolder>\temp`. `init` never rejects: the first time it ends every process number noted in `jobs.json` (`{ "pids": [...] }`; unreadable counts as empty) that `imageOf` still calls `yt-dlp.exe`, and empties the note; every time it removes the `_MEI…` folders in `temp` when none of its programs runs, runs `VERSION_ARGS` (30000 ms) and says `ready` with the version or `down`. `start` rejects with `Video engine is not ready` unless the status is `ready`; with `continuePartial: false` it first empties the job's work folder; it makes the work folder, starts `jobArgs`, notes the process number, and answers a job id of its own (`v1`, `v2`, …). Progress lines go through a tally of `partsIn(videoFormat)` parts into `progress` events; `speedBps` is 0 when not known; `connections` is 1, or the smaller of the job's connections and the fragment count when that is above 1. Exit code 0: the file is looked for under `<folder>\<fileName>` first; if it is not there and a `dm-file` line named a file that is, that file is renamed to it; then `done` with `filePath` and `totalBytes` (its size on disk), the work folder goes and the job is forgotten; with no file anywhere, `failed` with `Live streams are not supported` when the output held `does not pass filter`, else `Video download failed`. Another exit code with an `ERROR:` line: `failed` with `reasonFor`, the job forgotten, the work folder kept. Another end without an `ERROR:` line, not asked for: started again after 2000 ms with the same arguments, three times per job, then `failed` with `Video engine stopped unexpectedly`. `pause` stops the program and keeps the job; `resume` starts it again without emptying anything; `cancel` stops it and forgets the job; none of them makes an event, all three resolve for an id that is not known. `setSpeedLimit` holds for jobs started afterwards. `hasLeftovers` is "the work folder is there"; `discard` deletes the files directly inside it, then the folder, then `.video-parts` if empty, and leaves alone a work folder that holds a folder. `dispose` stops every program, empties the note, and nothing is reported afterwards. After any program has gone, the `_MEI…` folders are removed if none other runs.

- [ ] **Step 1: Write the failing tests** (real temporary folders, fake programs)
  - init: `2026.12.12` → a `status` event `ready`, `version()` `2026.12.12`; exit code 1, a program that cannot start, and the answer `hello` → `down`, version `null`; `status()` is `down` before init.
  - init with `jobs.json` `{ "pids": [4321, 4322] }`, `imageOf` answering `yt-dlp.exe` and `notepad.exe`: `endTree` is called with 4321 only and the note is empty afterwards; `jobs.json` holding `not json` changes nothing and throws nothing.
  - init removes `temp\_MEI123` with a file in it and keeps `temp\keep.txt`.
  - `start` before init rejects with `Video engine is not ready`.
  - `start`: the program is `deps.exe` with `jobArgs(spec, { tools, limitBps: null })`; `env.TEMP` and `env.TMP` are `<dataFolder>\temp`; the work folder exists; `has(id)` is true; `jobs.json` holds the run's process number; `busy()` is true.
  - a file left in the work folder is gone after a start with `continuePartial: false` and still there after one with `true`.
  - the two-part lines of Task 3 give `progress` events `(100, null)`, `(1000, null)`, `(1050, 1200)`, `(1200, 1200)` with `connections: 1`; a line with fragment 3 of 12 and 8 connections gives `connections: 8`, with 2 connections `2`; a speed of `NA` gives 0.
  - exit code 0 with a file of 1234 bytes under the expected name → `{ type: 'done', jobId, filePath, totalBytes: 1234 }`, the work folder is gone, `has(id)` false, the note empty, `busy()` false.
  - exit code 0, nothing under the expected name, `dm-file|<folder>\other.mp4` named and there → it is renamed to the expected name, then `done`. A `dm-file` line naming a path that does not exist, with the file under the expected name → `done` (the line is ignored).
  - exit code 0 and no file: `failed` with `Video download failed`; with an output line holding `does not pass filter` → `Live streams are not supported`.
  - exit code 1 after `ERROR: [x] 1: Requested format is not available` → `failed` with the quality reason; the work folder is still there.
  - exit code 1 without an error line → after `wait(2000)` a second run with the same arguments, and the work folder was not emptied; the fourth such end → `failed` with `Video engine stopped unexpectedly`.
  - `pause` → the run is `stopped`, no event, `has(id)` true, `busy()` false; `resume` → a new run; a line the stopped run still writes changes nothing.
  - `cancel` → `stopped`, `has(id)` false, no event; `pause('nope')`, `resume('nope')` and `cancel('nope')` resolve.
  - `setSpeedLimit(65536)` → the next start carries `--limit-rate`, `65536` and a running job is not restarted; `null` → no such pair.
  - `hasLeftovers` is true once the work folder exists; `discard` removes its files, the folder and the empty `.video-parts`; with a folder inside the work folder, the plain files go and both folders stay.
  - with one job running, another job's end does not touch `temp\_MEI9`; once nothing runs, it is gone.
  - `dispose` → every run `stopped`, the note empty, a later line or end makes no event.
- [ ] **Step 2: Run** `npx vitest run tests/main/ytdlp-engine.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat: an engine that runs yt-dlp jobs`

### Task 8: Questions, the working copy and the self-update

**Files:**
- Create: `src/main/video/tool.ts`
- Modify: `src/main/engine/ytdlp/engine.ts`
- Test: `tests/main/ytdlp-engine.test.ts`, `tests/main/video-tool.test.ts`

**Interfaces:**
- Consumes: Task 7; `inspectArgs`, `UPDATE_ARGS` (Task 5); `reasonFor`, `isNewer` (Task 3); `VideoEngineStatus`, `VideoUpdateResult` (Task 2).
- Produces, on `YtdlpEngine`:

```ts
export type Asked = { ok: true; answer: unknown } | { ok: false; reason: string; protected?: true }
/** What yt-dlp says about an address. Never rejects. */
ask(url: string): Promise<Asked>
/** Keeps the engine from starting anything until the returned function is called; its status is 'restarting' meanwhile. Throws while busy. */
hold(): () => void
/** Runs the program's self-update. Rejects unless the engine is held. */
selfUpdate(): Promise<Collected>
```

- `ask`: runs `inspectArgs` (60000 ms, 52428800 bytes) and counts as busy. Not ready → `Video engine could not start`; held → `The video engine is being updated. Try again in a moment.`; too long → `The site took too long to answer`; exit code 0 and one JSON value on the output → `{ ok: true, answer }`; an error line → `reasonFor`; anything else → `The site's answer could not be read`.
- `init` may be called again at any time; it asks for the version again and reports the status.
- Produces, `tool.ts`:

```ts
/** <dataFolder>\yt-dlp.exe */
export function workingExe(dataFolder: string): string
export interface VideoToolDeps {
  /** The yt-dlp.exe that came with the app. */
  bundledExe: string
  dataFolder: string
  engine: Pick<YtdlpEngine, 'init' | 'status' | 'version' | 'busy' | 'hold' | 'selfUpdate' | 'on'>
  /** The version a yt-dlp.exe gives, or null when it does not run. */
  versionOf(exe: string): Promise<string | null>
  now(): Date
}
export interface VideoTool {
  /** Puts a copy that runs in place and brings the engine up. Never rejects. */
  start(): Promise<void>
  status(): VideoEngineStatus
  /** Rejects with the reason to show. */
  update(): Promise<VideoUpdateResult>
  /** Runs update() when the weekly check is due, the engine is ready and nothing runs. Never rejects. */
  checkIfDue(): Promise<void>
  onStatus(cb: (status: VideoEngineStatus) => void): () => void
}
export function createVideoTool(deps: VideoToolDeps): VideoTool
```

- Rules. Notes in `dataFolder`: `bundled.json` (`{ size, mtimeMs }` of the bundled file as it was when last looked at) and `update-check.json` (`{ checkedAt, triedAt }`, ISO times or `null`). `start`: with a bundled file, and when the copy is missing or the note differs from the bundled file, the bundled file is copied if the copy is missing, gives no version, or is older than the bundled one (`versionOf` on both); the note is written; a copy that was made sets `checkedAt` to now. Then `engine.init()`. If the engine is `down`, a bundled file exists and no copy was made in this call, the bundled file is copied and `init` runs once more. `status`: `updating` while an update runs, else `ready` when the engine is ready, else `down`; `version` from the engine; `checkedAt` from the note. It is reported whenever it changes, also when the engine's status does. `update`: a second call while one runs gets the same answer; engine busy → `Pause the video downloads first`; engine not ready → `Video engine could not start`. It copies the working copy to `yt-dlp.previous.exe`, holds the engine, runs `selfUpdate`, lets go and runs `init`. `selfUpdate` ended with another code than 0 → `triedAt` is now, and it rejects with `Could not update the video engine: <reason>`, where the reason is `the update server did not answer` after a timeout and `reasonFor`'s otherwise. The engine `down` afterwards → the previous copy is put back, `init` runs again, `triedAt` is now, and it rejects with `Could not update the video engine: the new version does not run`. Otherwise both times are now and the answer is `{ updated: <the version changed>, version }`. `checkIfDue`: due when `checkedAt` is `null` or 7 days old, and `triedAt` is `null` or 24 hours old.

- [ ] **Step 1: Write the failing tests**
  - `ask`: the run's arguments are `inspectArgs(url, tools)`; `{"title":"x"}` on the output and exit code 0 → `{ ok: true, answer: { title: 'x' } }`; exit code 1 after a DRM error line → `{ ok: false, reason: "Protected video, can't download", protected: true }`; `not json` → `The site's answer could not be read`; no end within 60000 ms (fake timers) → `The site took too long to answer` and the run is `stopped`; before init → `Video engine could not start`; `busy()` is true while it runs.
  - `hold`: a `status` event `restarting`; `start` rejects with `Video engine is not ready`; `ask` answers with the "being updated" reason; the returned function brings `ready` back, and calling it twice changes nothing more; `hold()` while a job runs throws.
  - `selfUpdate` without a hold rejects; held, it runs `UPDATE_ARGS` and answers what `collect` gives.
  - tool, first start: no copy → the bundled file's bytes are at `workingExe(dataFolder)`, `bundled.json` is written, `checkedAt` is now, `init` ran once.
  - second start with the same bundled file: `versionOf` is not called and nothing is copied.
  - the bundled file changed and is newer (`2026.12.20` against `2026.12.12`) → copied; older or the same → the copy stays; a copy that gives no version → replaced.
  - no bundled file: nothing is copied, `init` runs, the status is `down` when the engine says so.
  - the engine `down` after `init`, with a bundled file → copied once, `init` ran twice.
  - update, the version going from `2026.12.12` to `2026.12.20`: `{ updated: true, version: '2026.12.20' }`; the engine was held during `selfUpdate` and let go after; `init` ran again; both times in the note are now; the statuses reported were `updating`, then `ready` with the new version.
  - update with the same version → `{ updated: false, version: '2026.12.12' }`.
  - update while busy → rejects with `Pause the video downloads first`, and the engine was not held.
  - `selfUpdate` ends with 1 after `ERROR: Unable to obtain version info (<urlopen error [Errno 11001] getaddrinfo failed>)` → rejects with `Could not update the video engine: Could not reach the site`; the hold was let go; `triedAt` is now and `checkedAt` as before; a timeout → `…: the update server did not answer`.
  - the engine `down` after the update → the copy's bytes are the old ones again, the rejection says the new version does not run, the status ends `ready`.
  - `checkIfDue`: checked 6 days ago → nothing; 7 days ago → an update; failed 23 hours ago → nothing; 24 hours ago → an update; busy → nothing; an update that rejects does not make it reject.
- [ ] **Step 2: Run** `npx vitest run tests/main/ytdlp-engine.test.ts tests/main/video-tool.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat: ask yt-dlp about an address, and keep its copy up to date`

### Task 9: Offers, and adding a video

**Files:**
- Create: `src/main/video/service.ts`
- Modify: `src/main/downloads/manager.ts`, `src/main/shell/outside.ts`
- Test: `tests/main/video-service.test.ts`, `tests/main/manager.test.ts`, `tests/main/outside.test.ts`

**Interfaces:**
- Consumes: `Asked` (Task 8); `foundIn`, `preferredIndex` (Task 4); `videoFileName` (Task 2); `ProbeResult`.
- Produces, `manager.ts`:

```ts
export interface NewVideo { /** The video's page, or the stream's own address. */ url: string; title: string; /** The video engine's words for the chosen quality. */ format: string; totalBytes: number | null; later?: boolean }
// ManagerDeps
/** Asked about a web address before it becomes a plain download. A non-null answer is the answer to the add. */
offerFor?: (url: string, first: ProbeResult) => Promise<AddResult | null>
// DownloadManager
addVideo(d: NewVideo): Promise<AddResult>
```

- `addUrl`, for `http` and `https`: after the first request the hook is asked; a non-null answer is returned as it is; `null`, or a hook that throws, leaves everything as before. `addVideo`: an address that is not `http` or `https`, or an empty format, is refused; the row is filed like any other, under `videoFileName(title)`, with `engine: 'ytdlp'`, `videoFormat`, `mimeType: 'video/mp4'`, `resumable: null`, `validator: null`, `captured: false`, no headers and no source page.
- Produces, `service.ts`:

```ts
export type Inspection = { ok: true; offer: VideoOffer } | { ok: false; reason: string; protected?: true }
export interface VideoService {
  /** Asks what an address offers and remembers the answer. Never rejects. */
  inspect(url: string): Promise<Inspection>
  /** For ManagerDeps.offerFor. */
  offerFor(url: string, first: ProbeResult): Promise<AddResult | null>
  /** The download a remembered offer and a choice from it stand for. */
  resolve(offerId: number, format: string): { ok: true; video: NewVideo } | { ok: false; message: string }
}
export function createVideoService(deps: { ask(url: string): Promise<Asked>; quality(): VideoQuality; now(): Date }): VideoService
/** Whether a server's first answer is a web page or a list of streams. */
export function isPageOrStream(mimeType: string | null, address: string): boolean
```

- Rules. `isPageOrStream`: the type is `text/html`, `application/xhtml+xml`, `application/vnd.apple.mpegurl`, `application/x-mpegurl`, `audio/mpegurl`, `audio/x-mpegurl` or `application/dash+xml`, or the address's path ends in `.m3u8` or `.mpd` in any case. `inspect`: an address that is not `http` or `https` → `No video found on this page`; the same address already being asked shares that answer; one answered less than 5 minutes ago gets the remembered offer; `foundIn` gives `null` → `No video found on this page`; live → `Live streams are not supported`; else a new offer with the next number, `preferred` from `quality()`, remembered with the address to download (`pageUrl`, else the address asked). The newest 20 are kept. `resolve`: an offer not known, older than 30 minutes, or without that format → `That list is out of date. Add the address again.` `offerFor`: a first answer that is fine and not a page or stream → `null`; a first answer that failed without `refused` → `null`; else `inspect`: an offer → `{ ok: false, message: 'Choose a quality', video: offer }`; no offer after a refused first answer → `null`; no offer for a page → `{ ok: false, message: <the reason> }`.
- Produces, `outside.ts`: `OutsideAddDeps.addVideo(offerId: number, format: string): Promise<AddResult>`. An add whose answer carries `video` with at least one choice goes on with `addVideo(video.id, video.choices[video.preferred].format)`, and that answer is handled like any other.

- [ ] **Step 1: Write the failing tests**
  - `isPageOrStream`: `('text/html', 'https://a.test/x')`, `('application/dash+xml', …)`, `(null, 'https://a.test/v/master.M3U8?t=1')`, `('application/octet-stream', 'https://a.test/a.mpd')` → true; `('video/mp4', 'https://a.test/a.mp4')`, `(null, 'https://a.test/a.zip')`, `('application/json', …)` → false.
  - `inspect` with the first answer of Task 4 and quality `1080p`: an offer with `id: 1`, the title, four choices, `preferred: 1`; asked again at once and again 4 minutes later: `ask` ran once and the id is 1; 6 minutes later: `ask` ran again, id 2.
  - two `inspect` calls for one address while `ask` has not answered → one `ask`.
  - `ask` failing with the protected reason → the same reason with `protected: true`; an answer with no video → `No video found on this page`; a live one → `Live streams are not supported`; `ftp://x/y` → no `ask` at all.
  - `resolve(1, '299+140')` → `{ ok: true, video: { url: 'https://video.test/watch?v=abc', title: 'A/B: test?', format: '299+140', totalBytes: 61000 } }`; `resolve(1, '999')`, `resolve(77, '18')` and offer 1 after 31 minutes → the "out of date" message; after 21 more offers the first is gone.
  - `offerFor`: a page with an offer → `{ ok: false, message: 'Choose a quality', video }`; a page without video → `{ ok: false, message: 'No video found on this page' }`; a `video/mp4` answer → `null` and no `ask`; a refused first answer with an offer → the offer; refused without one → `null`; a first answer that could not reach the server → `null` and no `ask`.
  - manager: a hook that answers with an offer → `addUrl` returns it, no row is made, and the hook got the address and the first answer; a hook that answers `null` or throws → a plain download as before; an `ftp` address → the hook is not asked.
  - manager, `addVideo({ url: 'https://video.test/watch?v=abc', title: 'AC/DC: Live', format: '299+140', totalBytes: 61000 })` with both engines: a row with `engine: 'ytdlp'`, `videoFormat: '299+140'`, `fileName: 'AC-DC Live.mp4'`, `category: 'video'`, the Video folder, `totalBytes: 61000`, `mimeType: 'video/mp4'`, `captured: false`; it starts on the video engine. The same again → `AC-DC Live (1).mp4`. With `later: true` and the schedule closed → `paused`. An `ftp` address or `format: ''` → not ok, no row.
  - outside: `addUrl` answering with an offer whose `preferred` is 1 → `addVideo` is called with the offer's id and the second choice's format, and its `{ ok: true, id }` leads to "Download started"; `addVideo` answering not ok → "Download not added" with its message; a plain refusal → as before, `addVideo` not called.
- [ ] **Step 2: Run** `npx vitest run tests/main/video-service.test.ts tests/main/manager.test.ts tests/main/outside.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat: a page address becomes an offer of qualities`

### Task 10: The Add dialog asks for a quality

**Files:**
- Modify: `src/shared/api.ts`, `src/preload/index.ts`, `src/main/ipc.ts`, `src/renderer/src/components/AddUrlDialog.tsx`, `src/renderer/src/App.tsx`, `src/renderer/src/lib/format.ts`, `src/renderer/src/theme.css`
- Test: `tests/main/ipc.test.ts`, `tests/renderer/app.test.tsx`, `tests/renderer/format.test.tsx`

**Interfaces:**
- Consumes: `VideoService.resolve`, `DownloadManager.addVideo` (Task 9); `VideoOffer`, `VideoChoice` (Task 2).
- Produces, `Api`: `addVideo(offerId: number, format: string, later?: boolean): Promise<AddResult>`; channel `addVideo: 'downloads:addVideo'`.
- Produces, `IpcDeps`: `video: Pick<VideoService, 'resolve'>`. The handler checks that the id is a safe whole number, the format text of 1 to 300 characters and `later` a flag or absent; otherwise `Invalid request`. It answers `resolve`'s refusal as `{ ok: false, message }`, else `manager.addVideo({ ...video, later })`.
- Produces, `format.ts`: `choiceLine(choice: VideoChoice): string` — `1080p60 · MP4 · 58 MB`; `· about 5.0 MB` for an estimate; `1080p · MP4` when the size is not known.
- The dialog. While the first request runs, a line with `role="status"` says `Checking the address…`. An answer with `video` turns the dialog to its second step, under the same heading: the video's title on one line, a group of radio buttons named `Quality` with one row per choice reading `choiceLine`, the preferred one chosen and holding the keyboard, the "Download later" tick box with its hint as before, and the buttons `Back` and `Download` (the strong one). `Back` returns to the address, which is still in the field. `Download` calls the new prop `onAddVideo(offerId: number, format: string, later: boolean): Promise<AddResult>`; ok closes the dialog; a refusal, or a call that throws, shows its message (`Could not add the download` for a throw) with `role="alert"` and keeps the list. `App.tsx` passes `window.api.addVideo`.

- [ ] **Step 1: Write the failing tests**
  - ipc: `downloads:addVideo` with `(7, '18', true)` and a `resolve` that gives a video → `manager.addVideo` is called with that video and `later: true`, and its answer is returned; without the third value `later` is `false`; `resolve` refusing → `{ ok: false, message }` and `addVideo` is not called; `('7', '18')`, `(7, '')`, `(7, 5)`, a format of 301 characters and `(7, '18', 'yes')` → `Invalid request`.
  - `choiceLine`: `{ label: '1080p60', totalBytes: 61000000, approximate: false }` → `1080p60 · MP4 · 58 MB`; `{ label: '360p', totalBytes: 5242880, approximate: true }` → `360p · MP4 · about 5.0 MB`; `{ label: '2160p', totalBytes: null }` → `2160p · MP4`.
  - dialog, with `addUrl` answering `{ ok: false, message: 'Choose a quality', video: { id: 7, title: 'My clip', choices: [the first two above], preferred: 0 } }`: a radio group named `Quality` shows two radios with those two lines, the first checked, and the text `My clip`.
  - choosing the second and pressing `Download` calls `api.addVideo(7, '18', false)` and closes the dialog; with "Download later" ticked the call is `(7, '299+140', true)` for the first row.
  - `Back` shows the address field with the address in it, and `api.addVideo` was not called.
  - `addVideo` answering `{ ok: false, message: 'That list is out of date. Add the address again.' }` shows that message and keeps the list; `addVideo` throwing shows `Could not add the download`.
  - while `addUrl` has not answered, `Checking the address…` is shown; it is gone when the answer is there.
  - a plain refusal without `video` still shows its message under the field.
- [ ] **Step 2: Run** `npx vitest run tests/main/ipc.test.ts tests/renderer/app.test.tsx tests/renderer/format.test.tsx` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat: choose a video's quality in the Add dialog`

### Task 11: Settings: Video

**Files:**
- Create: `src/main/ipc-video.ts`
- Modify: `src/shared/api.ts`, `src/preload/index.ts`, `src/renderer/src/components/SettingsScreen.tsx`
- Test: `tests/main/ipc-video.test.ts`, `tests/renderer/settings.test.tsx`

**Interfaces:**
- Consumes: `VideoTool` (Task 8); `Settings.videoQuality`, `VIDEO_QUALITIES`, `VideoEngineStatus`, `VideoUpdateResult` (Task 2).
- Produces, `Api`: `videoEngineStatus(): Promise<VideoEngineStatus>`; `updateVideoEngine(): Promise<VideoUpdateResult>` (rejects with the reason); `onVideoEngineStatus(cb: (status: VideoEngineStatus) => void): () => void`. Channels `videoStatus: 'video:status'`, `videoUpdate: 'video:update'`, and main to window `videoChanged: 'video:changed'`.
- Produces, `ipc-video.ts`: `registerVideoIpc(deps: { ipcMain: Pick<IpcMain, 'handle'>; tool: Pick<VideoTool, 'status' | 'update' | 'onStatus'>; send(channel: string, payload: unknown): void }): void`.
- The screen. A group **Video** (icon `Film`, `tone-orange`) between "Browser link" and "Folders by type". A list box `Preferred quality`, built like "When a download starts", with the choices `Best available`, `2160p (4K)`, `1440p`, `1080p`, `720p`, `480p`, `360p` and the hint `Chosen first when a video offers several qualities. If a video has no such quality, the next lower one is chosen.` A line with `role="status"`: `Video engine version <version>.`, followed by ` Last checked on <day> <month in words> <year>.` when there is a time; `Updating the video engine…` while it updates; `Video engine could not start.` when it is down. A plain button `Update video engine`, off unless the state is `ready`. After a click a second line with `role="status"` says `Video engine is up to date.` or `Video engine updated to <version>.`; a rejection shows its message with `role="alert"`. The group asks for the status when the screen opens and listens while it is open, as "Browser link" does.

- [ ] **Step 1: Write the failing tests**
  - ipc: `video:status` answers `tool.status()`; `video:update` answers what `tool.update()` gives and rejects with its reason; a status from `tool.onStatus` is sent on `video:changed`.
  - screen: choosing `720p` calls `onChange({ videoQuality: '720p' })`; a refused value shows the reason under the list box.
  - screen: `{ state: 'ready', version: '2026.12.12', checkedAt: '2026-12-20T12:00:00.000Z' }` → `Video engine version 2026.12.12. Last checked on 20 December 2026.`; without a time only the first sentence; `updating` → `Updating the video engine…` and the button is off; `down` → `Video engine could not start.` and the button is off.
  - screen: a click calls `api.updateVideoEngine`; `{ updated: false, version: '2026.12.12' }` → `Video engine is up to date.`; `{ updated: true, version: '2026.12.20' }` → `Video engine updated to 2026.12.20.`; a rejection with `Pause the video downloads first` shows it.
  - screen: a status pushed while the screen is open replaces the line; one pushed before the first answer is not overwritten by that answer.
- [ ] **Step 2: Run** `npx vitest run tests/main/ipc-video.test.ts tests/renderer/settings.test.tsx` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat: Video in Settings, with "Update video engine"`

### Task 12: Putting it together, the real programs, and the documents

**Files:**
- Create: `tests/integration/ytdlp-engine.test.ts`, `tests/helpers/media-server.ts`
- Modify: `src/main/index.ts`, `README.md`, `download-manager-design.md`

**Interfaces:**
- Consumes: everything above.
- In `startApp`: the folder `video-engine` under `app.getPath('userData')`; `createYtdlpEngine({ exe: workingExe(folder), tools: { ffmpegFolder: dirname(toolPath('ffmpeg.exe')), deno: toolPath('deno.exe'), cacheFolder: join(folder, 'cache') }, dataFolder: folder, start: startTool, endTree, imageOf })`; `createVideoTool` with `bundledExe: toolPath('yt-dlp.exe')` and a `versionOf` that runs `VERSION_ARGS` through `startTool` and `collect`; `createVideoService` with `ask` from the engine and `quality` from the settings. The manager gets `engines: [engine, ytdlp]` and `offerFor` from the service; `applySettings` gets both engines; `registerIpc` gets `video`; `registerVideoIpc` is called; the outside add gets an `addVideo` that goes through `resolve` and `manager.addVideo`. At start, after the queue is up and without being waited for: `videoTool.start()`; `checkIfDue()` 60 s later and every 6 hours, on timers that do not keep the app alive. At quit the video engine is disposed beside `aria2` and the timers stop.
- Produces, `media-server.ts`: `startMediaServer(folder: string, options?: { segmentDelayMs?: number }): Promise<{ url: string; close(): Promise<void> }>` — serves the folder on `127.0.0.1` with the types `application/vnd.apple.mpegurl`, `application/dash+xml`, `video/mp2t`, `video/mp4`, `text/html`, answers 404 for what is not there, and holds each `.ts` answer back by the delay.

- [ ] **Step 1: Wire it** and run `npm test`, `npm run typecheck`, `npx eslint .` — Expected: all clean.
- [ ] **Step 2: Write the test against the real programs.** `tests/integration/ytdlp-engine.test.ts`, skipped as a whole unless `resources/bin` holds `yt-dlp.exe`, `ffmpeg.exe`, `ffprobe.exe` and `deno.exe`. Before the tests, the bundled `ffmpeg.exe` makes the media in a temporary folder from its own test picture and tone (`-f lavfi -i testsrc=duration=8:size=320x240:rate=25 -f lavfi -i sine=frequency=440:duration=8`, H.264 and AAC): an HLS stream of 1-second pieces in `v240\`, the same at 160x120 in `v120\`, a `master.m3u8` written by the test that names both with `RESOLUTION=320x240` and `RESOLUTION=160x120`, a DASH stream in `dash\manifest.mpd`, a 3-second `clip.mp4`, `page.html` with `<video src="clip.mp4" controls></video>`, and `empty.html` with a line of text. Each test has 90000 ms. The cases:
  - `ask(<master.m3u8>)` → ok, and `foundIn` gives two choices with the heights 240 and 120, in that order.
  - downloading the 240 choice with 4 connections → `done`; bytes 4 to 8 of the file are `ftyp`; `totalBytes` is its size on disk; a `progress` event had `doneBytes` above 0; the work folder is gone.
  - `ask(<dash\manifest.mpd>)` → a choice whose format holds a `+`; downloading it → `done` and an MP4 file (picture and sound joined).
  - with each piece held back 400 ms: `pause` after the first `progress` event → within 5000 ms none of the process numbers in `jobs.json` is a `yt-dlp.exe`, no file stands under the final name, and the work folder is there; `resume` → `done`.
  - `cancel`, then `discard` → no work folder and no file.
  - the file name `Видео 日本語 – проба.mp4` → `done`, and the file is there under exactly that name.
  - `ask(<page.html>)` → ok with at least one choice, and downloading it gives an MP4 file.
  - `ask(<empty.html>)` → `No video found on this page`; `ask` of an address that answers 404 → `Video not found`.
  - a second engine made on the same `dataFolder` runs `init()` while the first one's job is running → the first job's process number is no `yt-dlp.exe` within 5000 ms. Both engines are disposed at once.
  - after `dispose()`, `temp` holds no `_MEI…` folder.
  - the program run with `inspectArgs` plus `--verbose` writes a line that holds `JS runtimes` and `deno`.
- [ ] **Step 3: Run** `npx vitest run tests/integration/ytdlp-engine.test.ts` — Expected: PASS, every case run and none skipped. A case that fails because the program behaves otherwise than Task 5 or Task 7 assumed is ruled on: the arguments or the engine change, their unit tests with them, and the ledger says what and why.
- [ ] **Step 4: Build the unpacked app** (the short-path recipe used for 0.2.0, `electron-builder --win --dir --publish never`) — Expected: exit 0, and `dist\win-unpacked\resources\bin` holds the eleven files of `tool-files.json`. Note the folder's size for the README.
- [ ] **Step 5: Rehearse on the built app, without the internet.** A script kept outside the repository starts the app with a new `--user-data-dir` and a debugging port, serves the media of Step 2 from a local server, and asks through the window's `window.api`. Checked:
  - the profile has `video-engine\yt-dlp.exe`, and `videoEngineStatus()` says `ready` with the version `2026.12.12` and a `checkedAt`;
  - `addUrl(<master.m3u8>)` answers `{ ok: false, message: 'Choose a quality', video }` with two choices; `addVideo(video.id, <the first format>, false)` answers ok; the row reaches `done` with `engine: 'ytdlp'`; its file is an MP4 in the Video folder of the profile's download folder; no `.video-parts` folder is left;
  - `addUrl(<empty.html>)` answers `No video found on this page` and makes no row; `addUrl(<clip.mp4>)` makes a plain row that `aria2` downloads;
  - a second video paused through `window.api.pause` leaves no `yt-dlp.exe` that the app started, and `resume` finishes it;
  - `updateSettings({ videoQuality: '720p' })` is saved; `updateVideoEngine` is not called;
  - quitting the app with a video running leaves no `yt-dlp.exe` that the app started.
- [ ] **Step 6: Write the README.** "Set up": the script now fetches four programs (about 190 MB to download) and what each is for. A section "Video": paste a page address in Add URL, choose a quality, the file is an MP4 in Video; what is refused and with which words (protected video, live streams, a video that needs a login, a page without video); playlists give their first video; Settings > Video; the speed limit holds for a video from its start and for each video by itself; where the engine's copy lives and that "Update video engine" replaces only that copy; the button over the player comes with the next plan. "Check video by hand", for the owner: a YouTube page in 1080p and in the highest quality offered; the stream `https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8`; the stream `https://dash.akamaized.net/akamai/bbb_30fps/bbb_30fps.mpd`; pause and resume in the middle; "Download later" with the schedule off; the speed limit on; "Update video engine"; a film's page on a service that protects its video says "Protected video, can't download". Both stream addresses answered on 2026-12-23; one that no longer does is replaced by another public test stream. The Settings table gets the Video row; "Where things live" gets `video-engine`; the installer's new size is stated.
- [ ] **Step 7: Bring the design up to date.** 5.3 (what counts as a page; a page without video is not added), 7.2 (what the engine interface gained), 7.4 (the working copy and the spare, the tools named by path, the work folder, pause as ending the program, the weekly check being the self-update, programs left running), 7.6 (the `video_format` column), 7.11 (the Video group as built), 9 (a job restarted three times; a failed update), 10 (what the tests and the rehearsal covered, and the hand checks that wait for the owner), 11 (step 3 split into two plans) and 12 (each call from "Decisions the design left to the builder").
- [ ] **Step 8: Commit** `feat: the video engine wired into the app` and `docs: video downloads`
