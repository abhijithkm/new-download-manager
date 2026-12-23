# Browser Capture Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A download clicked in Chrome, Edge or Brave lands in the app's list instead of the browser's, through one Manifest V3 extension, a relay the browser starts and a local pipe to the running app, without ever losing a download.

**Architecture:** The extension's service worker hears about each new download at the moment the browser works out its file name, decides from rules the app has pushed to it, and offers the download to the app. The app makes its own first request, checks that the answer is the same file, adds the row and only then answers "accepted"; only then does the extension cancel and erase the browser's copy. Messages travel extension ↔ the browser's native messaging ↔ relay (the app's own runtime started as plain Node by a small launcher) ↔ a named pipe whose name and token sit in a file in the app's data folder.

**Tech Stack:** Electron 44 (its runtime also runs the relay, through `ELECTRON_RUN_AS_NODE`), TypeScript, Vite 8 (a second build for the extension), `node:net` named pipes, `reg.exe`, Vitest. No new packages.

**Spec:** `download-manager-design.md` (sections 5.1, 7.1, 7.7, 7.8, 7.9, 7.11, 8, 10, 12)

## Decisions the design left to the builder

Each is a call made in this plan. The last task writes them into the design.

- **Event:** capture on `downloads.onDeterminingFilename`. It carries the suggested file name the design says to send, and holding its answer back keeps the browser's Save dialog and download bubble from appearing while the app decides. The extension never suggests a name of its own.
- **Relay packaging:** no separate program. A launcher `host.bat` starts the app's own exe as plain Node with the relay script from inside the app. Tried on the 0.2.0 build before this plan was written: frames pass intact both ways, a start takes 0.15 to 0.25 s, an idle relay holds about 36 MB.
- **Relay lifetime:** one relay per open browser profile, alive as long as the browser is. While the app is closed it looks for it every 2 seconds. This makes "Connected" in Settings true at every moment and lets the browser decide without waiting. Cost: about 36 MB per open browser.
- **Pipe protocol:** the framing of native messaging (4-byte little-endian length, then UTF-8 JSON), so the relay forwards whole frames without reading them. The pipe's name and a token are random per app start and written to `link.json`; the relay's first frame carries the token and the calling extension's origin.
- **Registry:** three per-user keys. Sources disagree on which key Brave reads on Windows (its own, or Chrome's) and no Brave documentation settles it, so both are written.
- **Where the extension lives:** copied at every start into the app's data folder (`extension`) and loaded from there. The install folder is emptied during an update; a browser starting at that moment would find no extension.
- **Which address is downloaded:** the final address the browser reached after redirects, with the cookies of that address only. `aria2` sends its headers to every address a redirect leads to (tried with the bundled 1.37.0: the other site got the cookie), so it is never given another site's cookies together with an address that may redirect.
- **`ftp`:** not captured. Chrome, Edge and Brave no longer download `ftp` links themselves, so there is nothing to hand over. `ftp` stays in Add URL.
- **More cases the browser keeps,** each to avoid taking over something the owner meant the browser to do: private windows; downloads another extension started; downloads the browser has flagged; web pages (so "Save page as" stays whole); a download resumed in the browser.
- **Same-file check:** a successful answer is not enough. If the app's first request brings another size than the browser saw, or a page or message (web page, text, JSON, XML) where the browser saw another type, the app declines and the browser's copy carries on. The same holds later: a captured row whose address starts answering with something else shows "Link expired" instead of saving that under the file's name.
- **Per-site switch:** exact site name (`docs.example.com` does not cover `www.example.com`), judged by the page the download came from, or by the file's address when the browser reports no page.
- **Unknown size** with "leave small files to the browser" on: captured.
- **Cookie at rest:** sealed with Windows data protection (`safeStorage`) in the database, dropped when the download is done, never sent to the window.

## Global Constraints

- Windows 11. Chrome, Edge and Brave. Manifest V3, loaded unpacked in developer mode, `minimum_chrome_version` 116.
- No new packages and no new programs. The relay is the app's own exe with `ELECTRON_RUN_AS_NODE=1`; the registry is reached through `reg.exe`.
- Pinned identity, verbatim everywhere: host name `com.abhijithkm.download_manager`; extension ID `ghojaedineiebemlgnahefejjongcfkc`; manifest `key`:
  `MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAoTc9NYoJ52vCyfkWXo7wA40vfiSlDiah0R/R+sgb9Uz00u/5qnwmhwgz58C7ejJa/bw8d9qLYt2+zRHj2sGiX0VlPd5ld+OjNkIfBexocc2uAfP73Y8NvO/rGOiRQUkehBrxrhnBZMRzxFuD9KQvGSSZENRRuw1bYczTTeHhGg2lB0dYIkzo/OjblCLErfXEXx9Ar9ATW2kofwhFq3hmXVC3coZSfFumiPMd724qEh+DKQpNzX/xkcm2o/8DRgXiA0H9+D5aahr60ul09GhX/e8OFhpYlQ8tG8UGhNjfBtAfLZ9kVfmQyuTQirr/7jF1VQPD+pSwCEIbp051TYo8PQIDAQAB`
  (a public key; its private half was thrown away when it was made, an unpacked extension never needs it). Checked before this plan was written: a two-file extension with this key is given exactly this ID by Edge 160 and by Brave (Chromium 159).
- Accepted before cancel: the extension cancels the browser's copy only after the app's `accepted`. When in doubt the browser keeps its copy. Two copies is the allowed failure, none is not.
- Only `http` and `https` addresses are captured. Everything that arrives from the browser is untrusted and checked in the main process before use: lengths, no control characters in anything that becomes a header, addresses parsed.
- Cookies: sent only to the site they came from; stored sealed and only until the download is done; never in what goes to the window; never logged.
- Protocol number 1. An unknown message type is ignored on both sides, because the extension and the app update at different moments.
- Timings: the extension waits 8000 ms for an answer; the app's first request for a capture times out at 6000 ms; `Alt` counts for 5000 ms after the click; a download older than 30000 ms is not new; the relay looks for the app every 2000 ms; a pipe client must introduce itself within 5000 ms; one frame is at most 1048576 bytes; the extension reconnects after 5000 ms, doubling to 60000 ms.
- Exact words: "Download started", "Saved for later", "Download not added", "Link expired", "Open source page", "Repair browser link", "Connected", "Not connected", "Not linked", and the browser menu entry "Download later".
- Nothing in tests or checks writes the registry, runs the installer or touches the owner's own browser profiles. The registry is reached only through an injected runner. Only the installed app with its normal profile writes the keys by itself; a copy started with `--user-data-dir` never does.
- ESLint: every function declaration has a return type; `eslint.config.mjs` is not edited. One solid blue button per screen. Plain words in every message.
- Branch `browser-capture`. Commits carry the personal identity already set in this repository, no attribution lines. Nothing is pushed.

## Review Focus

- A server that answers with 200 but not with the file (a login page, an error message, another size): at capture the app declines and the browser keeps its copy; at a later start the row shows "Link expired" and nothing is saved under the file's name. What no test covers: a file whose size was never known. (Tasks 4, 5)
- Cookies and a redirect to another site: the other site never receives them from the first request, and `aria2` is only ever handed the address the cookies belong to. What no test covers: that address itself starting to redirect elsewhere later, where `aria2` would pass its headers on. (Tasks 3, 4, 5)
- The answer and the give-up crossing each other, or the browser or the app going away in the middle of an offer: one copy survives, never none. (Tasks 6, 9)
- A local process that is not the relay, a wrong token, a malformed or oversized frame, a line break inside a cookie or user agent: closed or dropped, and nothing reaches the queue or a header. (Tasks 6, 7)
- The app started after the browser, closed and started again, the relay killed, the extension reloaded: the link comes back by itself. (Tasks 8, 9)

---

**Every task:** tests are written first and seen to fail. A task ends with `npm test` (whole suite green), `npm run typecheck`, `npx eslint .` and `npx prettier --check src tests`, then its commit.

### Task 1: The capture contract

**Files:**
- Create: `src/shared/capture.ts`, `src/main/capture/frames.ts`
- Test: `tests/main/capture-rules.test.ts`, `tests/main/frames.test.ts`

**Interfaces:**
- Produces, `src/shared/capture.ts` (no Node or Electron imports; the extension bundles it too):

```ts
export const HOST_NAME = 'com.abhijithkm.download_manager'
export const EXTENSION_ID = 'ghojaedineiebemlgnahefejjongcfkc'
export const EXTENSION_ORIGIN = `chrome-extension://${EXTENSION_ID}/`
export const EXTENSION_KEY: string // the value in Global Constraints
export const PROTOCOL = 1
export const MAX_FRAME_BYTES = 1048576
export const OFFER_ANSWER_MS = 8000
export const CAPTURE_PROBE_MS = 6000
export const ALT_WINDOW_MS = 5000
export const NEW_DOWNLOAD_MS = 30000
export type BrowserName = 'chrome' | 'edge' | 'brave' | 'other'
export type LinkedBrowser = Exclude<BrowserName, 'other'>
export interface CaptureRules { capture: boolean; blockedTypes: string[]; minBytes: number | null; offSites: string[] }
export type Why = 'capture-off' | 'address' | 'blocked-type' | 'too-small' | 'site-off'
export interface Subject { url: string; fileName: string; totalBytes: number | null; sourcePage: string | null }
/** 'Report.PDF' gives 'pdf'; no ending gives ''. */
export function endingOf(fileName: string): string
/** Lower-case host of an http or https address, else null. */
export function siteOf(address: string | null): string | null
/** A site name as typed: trimmed, lower-cased, an address cut down to its host. null when it is not one. */
export function siteName(text: string): string | null
/** The first rule that leaves this download to the browser, or null. */
export function ruleAgainst(subject: Subject, rules: CaptureRules): Why | null
export type ExtensionMessage =
  | { type: 'hello'; protocol: number; browser: BrowserName }
  | { type: 'offer'; offerId: number; url: string; finalUrl: string; fileName: string; mime: string | null; totalBytes: number | null; referrer: string | null; cookie: string; userAgent: string }
  | { type: 'withdraw'; offerId: number }
  | { type: 'later'; url: string; referrer: string | null; cookie: string; userAgent: string }
  | { type: 'site'; host: string; capture: boolean }
export type AppMessage =
  | ({ type: 'state'; protocol: number } & CaptureRules)
  | { type: 'accepted'; offerId: number }
  | { type: 'declined'; offerId: number }
/** From the relay to the extension. */
export type RelayMessage = { type: 'app'; running: boolean }
/** The relay's first frame to the app. */
export type LinkHello = { type: 'link'; token: string; origin: string }
```

- Produces, `src/main/capture/frames.ts`:

```ts
/** 4-byte little-endian length, then the payload. */
export function frameOf(payload: Buffer): Buffer
export function encodeFrame(message: unknown): Buffer
/** undefined when the payload is not JSON. */
export function decodeFrame(payload: Buffer): unknown
/** Feed it chunks; it hands over whole payloads. After onTooBig it hands over nothing more. */
export function createFrameReader(onPayload: (payload: Buffer) => void, onTooBig: () => void, maxBytes?: number): (chunk: Buffer) => void
```

- [ ] **Step 1: Write the failing tests**
  - identity: `EXTENSION_ID` equals the ID worked out from `EXTENSION_KEY` (SHA-256 of the base64-decoded bytes, first 16 bytes, each hex digit `0`–`f` written as `a`–`p`); `EXTENSION_ORIGIN` is `chrome-extension://ghojaedineiebemlgnahefejjongcfkc/`; `HOST_NAME` matches `/^[a-z0-9_]+(\.[a-z0-9_]+)*$/`.
  - `endingOf`: `Report.PDF` → `pdf`; `archive.tar.gz` → `gz`; `README` → `''`; `.gitignore` → `''`.
  - `siteOf`: `https://Docs.Example.com:8443/a?b` → `docs.example.com`; `ftp://x/`, `not an address` and `null` → `null`.
  - `siteName`: `' Example.COM '` → `example.com`; `https://Docs.Example.com/page?x=1` → `docs.example.com`; `Bücher.example` → `xn--bcher-kva.example`; `exa mple.com`, `-a.com`, `[::1]`, `''` and a name of 254 characters → `null`.
  - `ruleAgainst`, with rules `{ capture: true, blockedTypes: ['pdf'], minBytes: 1048576, offSites: ['example.com'] }` and subject `{ url: 'https://files.test/a.zip', fileName: 'a.zip', totalBytes: 5000000, sourcePage: 'https://page.test/x' }` → `null`. One change at a time: `capture: false` → `capture-off`; url `blob:https://x/1`, `data:text/plain,hi`, `ftp://h/f.zip`, `file:///C:/a.zip` → `address`; fileName `A.PDF` → `blocked-type`; totalBytes `1048575` → `too-small`, `1048576` → `null`, `null` → `null`, and with `minBytes: null` never `too-small`; sourcePage `https://example.com/p` → `site-off`, `https://www.example.com/p` → `null`, sourcePage `null` with url `https://example.com/f.zip` → `site-off`. With several at once the order is `capture-off`, `address`, `blocked-type`, `too-small`, `site-off`.
  - frames: `encodeFrame({ a: 1 })` is the bytes `07 00 00 00` followed by `{"a":1}`; a reader fed one byte at a time hands over the payload once; two frames in one chunk give two; `{ t: 'é中' }` comes back equal after `decodeFrame`; a declared length of `MAX_FRAME_BYTES + 1` calls `onTooBig` once and nothing is handed over afterwards; `decodeFrame(Buffer.from('nope'))` is `undefined`.
- [ ] **Step 2: Run** `npx vitest run tests/main/capture-rules.test.ts tests/main/frames.test.ts` — Expected: FAIL (modules missing).
- [ ] **Step 3: Implement** both files.
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Commit** `feat: capture contract, rules and message framing`

### Task 2: Settings for capture

**Files:**
- Modify: `src/shared/types.ts`, `src/main/settings/settings.ts`
- Test: `tests/main/settings.test.ts`

**Interfaces:**
- Consumes: `CaptureRules`, `siteName` (Task 1).
- Produces, in `Settings`: `captureOn: boolean` (default `true`), `captureMinSizeOn: boolean` (`false`), `captureMinSizeKb: number` (`1024`), `captureOffSites: string[]` (`[]`).
- Produces, `settings.ts`: `captureRules(s: Settings): CaptureRules` — `minBytes` is `captureMinSizeKb * 1024` when `captureMinSizeOn`, else `null`.
- Refusal messages: `Smallest size must be a whole number of KB from 1 to 1000000`; `Site names look like example.com, without http:// or a path`; `Too many sites (200 at most)`.

- [ ] **Step 1: Write the failing tests**
  - defaults as above; a database written by 0.2.0, which has none of the four keys, reads the defaults.
  - `captureMinSizeKb`: `0`, `1.5`, `'5'`, `1000001` refused with the size message; `1` and `1000000` saved.
  - `captureOffSites`: `[' Example.COM ', 'https://Docs.Example.com/page', 'example.com']` is saved as `['example.com', 'docs.example.com']`; `['exa mple.com']`, `[5]` and the text `'example.com'` (not a list) are refused with the site message; 201 names with the "too many" message.
  - `captureOn` and `captureMinSizeOn` take only `true` or `false`.
  - `captureRules`: `minBytes` is `null` when off and `1048576` for 1024 KB when on; the other three fields are passed through.
- [ ] **Step 2: Run** `npx vitest run tests/main/settings.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat: settings for browser capture`

### Task 3: A first request that keeps cookies on their own site

**Files:**
- Modify: `src/main/net/probe.ts`
- Test: `tests/main/probe.test.ts`

**Interfaces:**
- Produces: `probeUrl(url, headers, timeoutMs = 15000)` with the same signature. It now follows redirects itself (301, 302, 303, 307 and 308, at most 10, each a GET). `Cookie` and `Authorization` are sent only to addresses with the same origin as `url`; every other header goes to every address. New failure reasons: `Too many redirects`; `Server sent the download to an address this app cannot use` (a redirect to anything but `http` or `https`). Today the runtime's own redirect following happens to drop these two headers across sites. This task makes the rule the app's own, so that it does not depend on which runtime version runs the request.

- [ ] **Step 1: Write the failing tests** (two `startRangeServer` instances are two origins)
  - A answers 302 to a file on B, headers `{ Cookie: 'sid=1', Authorization: 'Basic x', Referer: 'https://page.test/', 'User-Agent': 'UA/1' }`: A's request carries all four; B's carries `Referer` and `User-Agent` and neither `Cookie` nor `Authorization`; the result's `finalUrl` is B's address.
  - A answers 302 with `Location: /file.bin` (same origin): both requests carry the cookie.
  - 303, 307 and 308 are followed.
  - eleven redirects in a row → `{ ok: false, reason: 'Too many redirects' }`; `Location: ftp://x/y` and `Location: file:///C:/x` → the "cannot use" reason.
  - the existing tests stay as they are and pass.
- [ ] **Step 2: Run** `npx vitest run tests/main/probe.test.ts` — Expected: the two refusal tests FAIL (the reasons do not exist yet). The cookie tests pass already and must still pass after Step 3: they pin the rule while the redirect following is rewritten.
- [ ] **Step 3: Implement** with `redirect: 'manual'`.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat: first request follows redirects itself and keeps cookies on their site`

### Task 4: Captured downloads in the queue

**Files:**
- Modify: `src/shared/types.ts`, `src/main/store/store.ts`, `src/main/downloads/manager.ts`, `tests/helpers/row.ts`, `tests/helpers/sample.ts`
- Test: `tests/main/store.test.ts`, `tests/main/manager.test.ts`

**Interfaces:**
- Consumes: `probeUrl` (Task 3), `CAPTURE_PROBE_MS` (Task 1), `cleanFileName`.
- Produces: `DownloadRecord.sourcePage: string | null` (column `source_page text`, added when the table lacks it, the same way as `later`; `null` for every existing row and for Add URL).
- Produces, `manager.ts`:

```ts
export interface CapturedDownload {
  /** The address the browser ended up at, after redirects. */
  url: string
  sourcePage: string | null
  /** For url's site only. '' when there is none. */
  cookie: string
  userAgent: string
  /** What the browser was told about the file. The app's own first answer must fit it. */
  expect?: { totalBytes: number | null; mime: string | null; fileName: string }
  later?: boolean
}
/** continued: a row that showed "Link expired" took this download over (Task 5). No new row was made. */
export type CapturedResult = AddResult & { continued?: true }
// in DownloadManager
addCaptured(d: CapturedDownload): Promise<CapturedResult>
// in ManagerDeps; without it the text is stored as it is
secrets?: { seal(plain: string): string; open(sealed: string): string | null }
```

- Rules of `addCaptured`: the first request is `probe(d.url, { Referer, 'User-Agent', Cookie }, CAPTURE_PROBE_MS)`, leaving out `Referer` when there is no page and `Cookie` when it is empty. The row's `url` is the answer's `finalUrl`. `headers` keep `Referer` and `User-Agent`, and the cookie, sealed, only when `finalUrl` has the same origin as `d.url`. The engine and every later request get the cookie opened; one that cannot be opened is left out. The file name is the answer's, unless it has no ending and `cleanFileName(expect.fileName)` has one. Refused with `Server answered with a different file` when both sizes are known and differ, or when the answer's type is `text/…`, `application/json` or `application/xml` and `expect.mime` is another type or unknown. Everything else (folder, unique name, later mark, queue) as `addUrl`.

- [ ] **Step 1: Write the failing tests**, with `D = { url: 'https://cdn.test/files/a.zip', sourcePage: 'https://page.test/dl', cookie: 'sid=1', userAgent: 'UA/1', expect: { totalBytes: 1000, mime: 'application/zip', fileName: 'a.zip' } }` and `secrets = { seal: (s) => 'sealed:' + s.length, open: (s) => (s === 'sealed:5' ? 'sid=1' : null) }`
  - store: a database made by 0.2.0 (no `source_page` column) opens, keeps its rows and reads them with `sourcePage: null`; a row that 0.2.0 adds afterwards (an insert that does not name the column) reads `sourcePage: null`; a row saved with a source page reads it back.
  - the probe is called with `('https://cdn.test/files/a.zip', { Referer: 'https://page.test/dl', 'User-Agent': 'UA/1', Cookie: 'sid=1' }, 6000)`.
  - accepted: `{ ok: true, id }`; the row has `sourcePage` and `url` from the answer; the engine's job has headers `{ Referer, 'User-Agent', Cookie: 'sid=1' }`; the stored row's `headers.Cookie` is `sealed:5`.
  - the answer's `finalUrl` is `https://other.test/a.zip`: neither the stored row nor the engine's job has a `Cookie`.
  - `cookie: ''` gives no `Cookie` header; `sourcePage: null` gives no `Referer`.
  - a stored cookie that `open` answers `null` for: the engine's job has no `Cookie`.
  - the probe fails: `{ ok: false, message }` with its reason, and no row.
  - same file: answer size 2000 against 1000 → `{ ok: false, message: 'Server answered with a different file' }` and no row; answer type `text/html`, `text/plain`, `application/json` or `application/xml` against `application/zip` → the same, also with both sizes unknown; answer `text/plain` against `text/plain` → accepted; `expect.totalBytes: null` with an answer of 2000 → accepted; no `expect` at all → accepted.
  - name: answer name `get` with `expect.fileName: 'get.zip'` → the row is `get.zip`; with `expect.fileName: '..\\..\\evil.exe'` the row's name holds no `\` or `/` and its folder is the category's own.
  - `later: true` with the schedule closed: the row is paused and marked.
  - with "downloads at the same time" already reached, the probe is still called and the row is queued.
- [ ] **Step 2: Run** `npx vitest run tests/main/store.test.ts tests/main/manager.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat: the queue takes downloads handed over by the browser`

### Task 5: Link expired, the source page, and how long a cookie lives

**Files:**
- Modify: `src/main/engine/engine.ts`, `src/main/engine/aria2/errors.ts`, `src/main/engine/aria2/engine.ts`, `src/main/downloads/manager.ts`, `src/main/ipc.ts`, `src/shared/api.ts`, `src/preload/index.ts`, `src/renderer/src/components/DownloadList.tsx`, `src/renderer/src/App.tsx`
- Test: `tests/main/aria2-errors.test.ts`, `tests/main/manager.test.ts`, `tests/main/ipc.test.ts`, `tests/renderer/app.test.tsx`, `tests/integration/aria2-engine.test.ts`

**Interfaces:**
- Consumes: `addCaptured`, `sourcePage` (Task 4).
- Produces: the engine's `failed` event gains `refused?: boolean` (the server answered, but not with the file); `isRefusal(errorCode: string, errorMessage: string): boolean` in `errors.ts`, true for `3`, `23` and `24`, and for `22` unless the message names a status from 500 to 599 (the bundled `aria2` answers 403 and 410 with 22, 404 with 3, 401 with 24, and 500 with 22 too); `export const LINK_EXPIRED = 'Link expired'` in `manager.ts`.
- Produces: `Api.openSourcePage(id: number): Promise<void>`, channel `downloads:openSourcePage`; `IpcDeps.shell` also needs `openExternal`.
- Behaviour: a refused failure of a row with a source page shows `Link expired`. Such a row never takes another file for its own. At a start where the app already asks the server again (a partial file with a validator), another size or validator gives `Link expired` and keeps the partial file, where a row without a source page starts over as today. While it runs, a total size from the engine that differs from the row's known size cancels the job, removes what that job wrote if the row had nothing before, and gives `Link expired`.
- A capture from the same page of the same file (same known size, same validator, neither missing) continues a row that shows `Link expired` instead of adding one: new address, new headers, back in the queue, later mark off, what is on disk kept, and the answer carries `continued: true`. A finished row loses its `Cookie`. Rows go to the window with `headers: {}`.

- [ ] **Step 1: Write the failing tests**
  - `isRefusal`: `('3', '')`, `('23', '')`, `('24', '')` and `('22', 'The response status is not successful. status=403')` → true; `('22', 'The response status is not successful. status=500')`, `('2', '')`, `('9', '')` and `('', '')` → false.
  - manager: `failed` with `refused: true` on a row with a source page → error `Link expired`; on a row without one → the engine's reason; `refused` absent → the engine's reason.
  - never another file, at a start: a row with a source page, 400 of 1000 bytes done, validator `"v1"`, started again while the server now answers with size 5000 and no validator → failed with `Link expired`, 400 bytes still counted, nothing removed from disk, the engine not started. The same row without a source page starts over, as today.
  - never another file, while running: a row with a source page, nothing done, known size 1000, whose engine job reports a total of 5000 → the job is cancelled, its file and control file are removed, the row fails with `Link expired` and still says 1000. A row without a source page takes the new size over, as today.
  - continue: a failed row showing `Link expired`, page P, size 1000, validator `"v1"`, 400 bytes done; `addCaptured` from P whose answer has the same size and validator → the answer is that row's id with `continued: true`, the list still has one row, its `url` and `headers` are the new ones, its error is gone, its later mark is off, 400 bytes are still counted and the engine is told to continue the partial file. Another size, another validator, no validator on either side, another page, or a failed row with another error → a second row.
  - a row that finishes: the stored `headers` have no `Cookie` and still have `Referer` and `User-Agent`.
  - ipc: `downloads:list` and the changed message carry `headers: {}` and the row's `sourcePage`; `openSourcePage(id)` calls `shell.openExternal` with the page; an unknown id, a row without a page, and pages `file:///C:/x` and `javascript:alert(1)` open nothing.
  - window: the menu of a row with a source page has "Open source page" and choosing it calls `api.openSourcePage` with the id; a row without one has no such entry.
  - integration, real `aria2`: a route answering 403 gives a `failed` event with `refused: true`, one answering 500 a `failed` event without it. A job with headers `{ Cookie: 'sid=1', Referer: 'https://page.test/', 'User-Agent': 'UA/1' }` reaches the server with exactly these three values on every request and no second user agent; this one passes already and pins what capture relies on.
- [ ] **Step 2: Run** `npx vitest run tests/main tests/renderer/app.test.tsx tests/integration/aria2-engine.test.ts` — Expected: FAIL in the new tests only.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat: "Link expired" with "Open source page", and cookies kept only while needed`

### Task 6: The app's side of the conversation

**Files:**
- Create: `src/main/capture/messages.ts`, `src/main/capture/service.ts`
- Modify: `src/main/shell/outside.ts`
- Test: `tests/main/capture-messages.test.ts`, `tests/main/capture-service.test.ts`, `tests/main/outside.test.ts`

**Interfaces:**
- Consumes: Task 1 types, `captureRules` (Task 2), `CapturedDownload`, `CapturedResult` (Task 4).
- Produces:

```ts
// messages.ts
export interface Peer { readonly id: number; browser: BrowserName; send(message: AppMessage): void }
/** Only what is well formed and inside the limits comes back; anything else is null. */
export function parseMessage(raw: unknown): ExtensionMessage | null
// service.ts
export interface CaptureDeps {
  settings(): Settings
  updateSettings(patch: Partial<Settings>): void
  onSettingsChange(cb: (now: Settings, changed: (keyof Settings)[]) => void): () => void
  peers(): Peer[]
  addCaptured(d: CapturedDownload): Promise<CapturedResult>
  /** Takes a row out again, with what it has on disk. */
  drop(id: number): Promise<void>
  engineUp(): boolean
  stopCountdown(): void
  announce(id: number, fallbackName: string, title: string): void
  refused(message: string): void
}
export interface Capture { message(peer: Peer, raw: unknown): void; gone(peer: Peer): void; stop(): void }
export function createCapture(deps: CaptureDeps): Capture
// outside.ts: what createOutsideAdd already does after a row was added, under a name
export function announceOutside(deps: Pick<OutsideAddDeps, 'behaviour' | 'windowOnScreenOrTaskbar' | 'showWindow' | 'windowToTaskbar' | 'fileNameOf' | 'notify'>, id: number, fallbackName: string, title: string): void
```

- Limits in `parseMessage`: addresses at most 8192 characters and `http` or `https` (a `referrer` that is anything else becomes `null`); `fileName` at most 512, `mime` at most 200 and lower-cased, `userAgent` at most 1024, `cookie` at most 65536; none of these four may hold a control character (`\u0000`–`\u001f`, `\u007f`); `totalBytes` is `null` or a whole number from 0; `offerId` a whole number from 0; `host` through `siteName`; a `browser` that is not one of the names becomes `other`.
- Behaviour of an `offer`: stop the countdown first; decline when the engine is down or `ruleAgainst` (with the app's own settings, `finalUrl`, the suggested name, the size and the referrer) names a rule; else `addCaptured({ url: finalUrl, sourcePage: referrer, cookie, userAgent, expect: { totalBytes, mime, fileName } })`; then `accepted` and `announce(id, fileName, 'Download started')`, or `declined`. A `withdraw` is obeyed whenever it arrives: before the answer, the row is dropped as soon as it exists and nothing is sent; up to 60 s after `accepted`, the row is dropped. A peer that goes away while its offer is being asked counts as a withdraw; after `accepted` its row stays. A row that was continued is never dropped: it was in the list before the offer. An offer that `parseMessage` refuses but whose `offerId` can be read is answered `declined` at once, so that the browser does not wait out the 8 seconds.

- [ ] **Step 1: Write the failing tests**
  - `parseMessage`: a valid offer comes back with `mime` lower-cased and a referrer `about:blank` as `null`. Each of these gives `null`: url `ftp://x/f`, `javascript:1`, 8193 characters; a cookie holding `\r\n`; a user agent holding `\n`; a file name of 513 characters; `totalBytes` of `-1`, `1.5`, `'5'`; no `offerId`; an unknown type; a list; `null`; a text. `{ type: 'site', host: 'Docs.Example.com', capture: false }` comes back with host `docs.example.com`; host `a b` gives `null`. A hello from `firefox` comes back as `other`.
  - `hello` → the peer is sent `state` with `protocol: 1` and the rules of the settings.
  - offer accepted: `stopCountdown` is called before `addCaptured`; `addCaptured` gets exactly the object above; the peer is sent `accepted` with the offer's id; `announce(id, 'a.zip', 'Download started')`.
  - offer the app's own rules refuse (blocked ending, capture off, site off, too small in the app's settings): `declined`, and `addCaptured` is never called. Engine down: the same.
  - `addCaptured` answers not ok: `declined`, no `announce`, no `refused`.
  - withdraw while the first request is out: when it then succeeds, `drop(id)` is called and nothing is sent. Withdraw 59 s after `accepted`: `drop(id)`. After 61 s: nothing.
  - the peer goes away while asking: `drop(id)` once the row exists. After `accepted`: the row stays.
  - a withdraw for an offer whose answer carried `continued: true`: `drop` is never called.
  - an offer with `offerId: 4` and a cookie holding a line break: `declined` with id 4 at once, and `addCaptured` is never called.
  - two peers using offer id 1 at the same time are answered separately.
  - `later`: countdown stopped; `addCaptured` with `later: true` and no `expect`; ok → `announce(id, url, 'Saved for later')`; not ok → `refused(message)`.
  - `site` with `capture: false` → `updateSettings({ captureOffSites: [...before, 'example.com'] })`; with `true` it is taken out; a name already listed is not added twice.
  - a change of `captureOn`, `blockedTypes`, `captureMinSizeOn`, `captureMinSizeKb` or `captureOffSites` sends `state` to every peer; a change of `baseFolder` sends nothing.
  - anything else `parseMessage` refuses: nothing is called, nothing is sent.
  - `outside.test.ts`: the existing tests pass unchanged; `announceOutside` with `'tray'` notifies with the given title and the row's file name, with `'show'` shows the window and does not notify.
- [ ] **Step 2: Run** `npx vitest run tests/main/capture-messages.test.ts tests/main/capture-service.test.ts tests/main/outside.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat: the app answers the browser's offers`

### Task 7: The local pipe

**Files:**
- Create: `src/main/capture/link.ts`
- Test: `tests/integration/browser-link.test.ts`

**Interfaces:**
- Consumes: `frames.ts`, `EXTENSION_ORIGIN`, `LinkHello` (Task 1), `Peer` (Task 6).
- Produces:

```ts
export interface BrowserLink {
  /** Opens the pipe, then writes { pipe, token } to the link file. */
  start(): Promise<void>
  peers(): Peer[]
  /** A browser came, went, or said which one it is. */
  onChange(cb: () => void): () => void
  /** Closes every connection and the pipe, and removes the link file. */
  stop(): Promise<void>
}
export function createBrowserLink(deps: { linkFile: string; onMessage(peer: Peer, raw: unknown): void; onGone(peer: Peer): void; helloMs?: number }): BrowserLink
```

- The pipe is `\\.\pipe\download-manager-` followed by 32 random hex characters; the token is 64. A connection becomes a peer only after a first frame `{ type: 'link', token, origin }` with this token (compared in constant time) and `origin === EXTENSION_ORIGIN`, within `helloMs` (5000). The link reads one thing from what a browser sends: the `browser` of its `hello`, to name the peer (a peer is `other` until then). Everything is passed to `onMessage` as it came.

- [ ] **Step 1: Write the failing tests** (real named pipes, a `node:net` client, `helloMs: 50`)
  - `start()` writes a link file whose `pipe` matches `/^\\\\\.\\pipe\\download-manager-[0-9a-f]{32}$/` and whose `token` is 64 hex characters; `stop()` removes the file, and a connected client sees its socket close.
  - a client that sends the right first frame and then `{ type: 'hello', protocol: 1, browser: 'edge' }`: `onMessage` gets the hello with a peer, `peers()` has one peer named `edge`, `onChange` fired; `peer.send({ type: 'accepted', offerId: 3 })` arrives at the client as one frame.
  - each of these closes the socket and never reaches `onMessage`: a wrong token; the right token with origin `chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/`; nothing sent for 50 ms; a first frame that is not JSON; a frame declaring more than `MAX_FRAME_BYTES`.
  - the client closes: `onGone` with its peer, `onChange`, and `peers()` is empty.
  - two clients are two peers with different ids.
- [ ] **Step 2: Run** `npx vitest run tests/integration/browser-link.test.ts` — Expected: FAIL (module missing).
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat: local pipe for the browser link`

### Task 8: The relay, its launcher, the registry and the extension folder

**Files:**
- Create: `src/main/capture/relay.ts`, `src/main/native-host.ts`, `src/main/capture/register.ts`, `src/main/capture/extension-files.ts`
- Modify: `electron.vite.config.ts` (a second entry `native-host` in the main build, so that `out/main/native-host.js` exists)
- Test: `tests/integration/relay.test.ts`, `tests/main/register.test.ts`, `tests/main/extension-files.test.ts`

**Interfaces:**
- Consumes: `frames.ts`, `HOST_NAME`, `EXTENSION_ORIGIN`, `LinkedBrowser` (Task 1), `createBrowserLink` (Task 7, in the relay's tests).
- Produces:

```ts
// relay.ts — nothing here or in native-host.ts may import 'electron'
export interface RelayIo { input: NodeJS.ReadableStream; output: NodeJS.WritableStream; origin: string | undefined; linkFile: string; retryMs?: number; exit(code: number): void }
export function runRelay(io: RelayIo): void
// register.ts
export const REGISTRY_KEYS: Record<LinkedBrowser, string>
export function launcherText(p: { exe: string; script: string; linkFile: string }): string
export function hostManifestText(): string
export interface Registration {
  /** host.bat and the host's manifest, into the link folder. Touches no registry. */
  writeFiles(): Promise<void>
  /** Whose key points at this copy's manifest. */
  registered(): Promise<Record<LinkedBrowser, boolean>>
  /** writeFiles, then the three values. Rejects naming the browsers it failed for. */
  repair(): Promise<void>
}
export function createRegistration(deps: { dir: string; exe: string; script: string; linkFile: string; mkdir(path: string): Promise<void>; writeFile(path: string, text: string): Promise<void>; reg(args: string[]): Promise<{ ok: boolean; out: string }> }): Registration
// extension-files.ts
/** Copies every file under from into to, sub-folders too. A file that is already the same is left alone. */
export function syncExtension(from: string, to: string): Promise<void>
```

- `native-host.ts` is the entry: it reads `--link=<file>` and the first argument that starts with `chrome-extension://` from `process.argv`, and calls `runRelay` with `process.stdin`, `process.stdout` and `process.exit`.
- Relay: an origin other than `EXTENSION_ORIGIN` exits with 1 and writes nothing. Otherwise it tells the browser `{ type: 'app', running }` at the start and at every change, reads the link file and tries the pipe every `retryMs` (2000) while the app is away, sends the `link` frame first, then passes whole frames both ways. Frames from the browser while the app is away are dropped. The browser's side ending exits with 0. A frame over the limit from either side ends that side's connection.
- Registry keys, each followed by `\com.abhijithkm.download_manager`: `HKCU\Software\Google\Chrome\NativeMessagingHosts`, `HKCU\Software\Microsoft\Edge\NativeMessagingHosts`, `HKCU\Software\BraveSoftware\Brave-Browser\NativeMessagingHosts`.
- `host.bat`, exactly, as UTF-8 without a byte order mark, with CRLF line ends and every `%` in a path doubled:

```bat
@echo off
chcp 65001 >nul 2>&1
set ELECTRON_RUN_AS_NODE=1
"<exe>" "<script>" "--link=<linkFile>" %*
```

- The manifest file is `com.abhijithkm.download_manager.json`: `{ "name": HOST_NAME, "description": "Download Manager browser link", "path": "host.bat", "type": "stdio", "allowed_origins": [EXTENSION_ORIGIN] }`.

- [ ] **Step 1: Write the failing tests**
  - relay (pass-through streams, a real link from Task 7, `retryMs: 20`): a wrong origin → `exit(1)` and no byte written. No link file → one frame `{ type: 'app', running: false }`; the app then starts → `{ type: 'app', running: true }`; a frame from the browser reaches the app's `onMessage` unchanged, and `peer.send` reaches the browser unchanged. The app stops → `running: false` once; it starts again with a new pipe and token → `running: true` again. Three frames sent by the browser while the app was away never arrive later. A link file whose pipe is gone counts as not running. The browser's side ends → `exit(0)` and the app sees the peer go.
  - `launcherText({ exe: 'C:\\Apps\\dm\\download-manager.exe', script: 'C:\\Apps\\dm\\resources\\app.asar\\out\\main\\native-host.js', linkFile: 'C:\\Users\\me\\AppData\\Roaming\\download-manager\\browser-link\\link.json' })` is the four lines above with those paths; an exe under `C:\\100%\\` has `%%` in the text.
  - `hostManifestText()` parses to the object above.
  - `writeFiles()` writes exactly `host.bat` and `com.abhijithkm.download_manager.json` into `dir` and never calls `reg`.
  - `repair()` writes the files and then calls `reg` with `['add', key, '/ve', '/t', 'REG_SZ', '/d', manifestPath, '/f']` for chrome, edge and brave in that order. With the edge call failing it still makes the other two and rejects with `Could not write the browser link for Edge`.
  - `registered()` calls `reg` with `['query', key, '/ve']`. Output `    (Default)    REG_SZ    <this copy's manifest path>` → true, also when the path differs only in upper and lower case and when the label reads `(Standard)`; another path → false; `ok: false` → false.
  - `syncExtension` (temporary folders): copies files and a sub-folder; rewrites a file whose content differs; leaves an equal file's modified time alone; a missing source folder rejects.
- [ ] **Step 2: Run** `npx vitest run tests/integration/relay.test.ts tests/main/register.test.ts tests/main/extension-files.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Check the built relay.** Run `npm run build`, then `node out/main/native-host.js; echo $?` — Expected: prints `1` and nothing else. Run `grep -rl "require(\"electron\")" out/main` — Expected: only `out/main/index.js` is named. The packed app has no `electron` module for a plain Node start, so the relay and everything it shares with the app must do without it.
- [ ] **Step 6: Commit** `feat: relay, its launcher and the registry entries for the browser link`

### Task 9: The extension's logic

**Files:**
- Create: `src/extension/chrome.d.ts`, `src/extension/decide.ts`, `src/extension/link.ts`, `src/extension/capture.ts`, `src/extension/manifest.ts`, `src/extension/popup-view.ts`
- Test: `tests/main/extension/decide.test.ts`, `tests/main/extension/link.test.ts`, `tests/main/extension/capture.test.ts`, `tests/main/extension/manifest.test.ts`, `tests/main/extension/popup-view.test.ts`

**Interfaces:**
- Consumes: everything in `src/shared/capture.ts`.
- `chrome.d.ts` declares, by hand, only the browser calls the extension uses (`runtime`, `downloads`, `cookies`, `contextMenus`, `tabs`), and `navigator.userAgentData`, which the TypeScript library does not know. No types package is added.
- Produces:

```ts
// decide.ts
export interface DownloadLike { id: number; url: string; finalUrl: string; filename: string; mime: string; totalBytes: number; referrer: string; state: string; danger: string; incognito: boolean; startTime: string; byExtensionId?: string }
export type LinkStatus = 'connected' | 'app-not-running' | 'not-linked'
export type BrowserWhy = 'app-not-running' | 'not-new' | 'private-window' | 'other-extension' | 'flagged' | 'web-page' | 'alt'
/** The address is finalUrl, or url when that is empty; the name is the last part of filename; a size below 0 is unknown; an empty referrer is no page. */
export function subjectOf(item: DownloadLike): Subject
/** Why the browser keeps this download, or null to offer it to the app. */
export function decide(item: DownloadLike, ctx: { status: LinkStatus; rules: CaptureRules | null; altClickAt: number; now: number }): BrowserWhy | Why | null
// link.ts
export interface PortLike { postMessage(message: unknown): void; disconnect(): void; onMessage: { addListener(cb: (message: unknown) => void): void }; onDisconnect: { addListener(cb: () => void): void } }
export interface Link { ensure(): void; status(): LinkStatus; rules(): CaptureRules | null; send(message: ExtensionMessage): boolean; ready(ms: number): Promise<void> }
export function createLink(env: { connect(): PortLike; lastError(): string | undefined; browser: BrowserName; onApp(message: AppMessage): void; onChange(): void; setTimeout(cb: () => void, ms: number): unknown; clearTimeout(timer: unknown): void }): Link
// capture.ts
/** 'b=2; a=1': longer paths first. */
export function cookieHeader(cookies: { name: string; value: string; path: string }[]): string
export interface CaptureFlow { download(item: DownloadLike, keep: () => void): void; app(message: AppMessage): void; linkChanged(): void; altClick(): void; later(link: { url: string; page: string | null }): void }
export function createCaptureFlow(env: { link: Pick<Link, 'status' | 'rules' | 'send'>; cookieFor(address: string): Promise<string>; cancel(id: number): Promise<void>; erase(id: number): Promise<void>; userAgent: string; now(): number; setTimeout(cb: () => void, ms: number): unknown; clearTimeout(timer: unknown): void }): CaptureFlow
// manifest.ts
export function manifest(version: string): Record<string, unknown>
// popup-view.ts
export interface PopupView { status: string; note: string | null; switchLabel: string | null; switchOn: boolean; switchEnabled: boolean }
export function popupView(status: LinkStatus, rules: CaptureRules | null, site: string | null): PopupView
```

- `decide`, first that applies: status not `connected` or no rules → `app-not-running`; `state` not `in_progress`, or started more than 30000 ms ago → `not-new`; `incognito` → `private-window`; `byExtensionId` set → `other-extension`; `danger` other than `safe` or `accepted` → `flagged`; `mime` `text/html`, `application/xhtml+xml` or `multipart/related` → `web-page`; an `Alt` click less than 5000 ms ago → `alt`; then `ruleAgainst(subjectOf(item), rules)`.
- `keep` means "the browser keeps this download". The flow calls it exactly once for every download, except after a cancel that worked. `linkChanged()` hands every offer that still waits back to the browser when the link is no longer `connected`.
- Link: `ensure()` opens the port when there is none. The relay's `running: true` makes it send `hello`; the app's `state` with this protocol number makes the status `connected`. A disconnect whose error names "not found" or "forbidden" gives `not-linked` and no timer; any other disconnect gives `app-not-running` and reconnects after 5000 ms, doubling to 60000 ms, and back to 5000 after the relay has spoken. The link is settled once the app's `state` has arrived, the relay has said the app is not running, or the port has gone. `ready(ms)` resolves at once when it is settled, else at whichever comes first: settling, or `ms`. A download must never wait the full time just because no link exists.
- Popup words: `Connected to Download Manager`; `Download Manager is not running. The browser downloads files itself.`; `Not linked to Download Manager. Open its Settings and click "Repair browser link".` Switch label `Capture downloads from <site>`. Note when the app's capture is off: `Capture is switched off in the app's Settings.`

- [ ] **Step 1: Write the failing tests**
  - `decide`, with an item `{ id: 7, url: 'https://page.test/get', finalUrl: 'https://cdn.test/a.zip', filename: 'a.zip', mime: 'application/zip', totalBytes: 5000000, referrer: 'https://page.test/dl', state: 'in_progress', danger: 'safe', incognito: false, startTime: one second ago }`, status `connected` and rules that allow it → `null`. One change at a time: status `app-not-running` or `not-linked`, or rules `null` → `app-not-running`; state `complete`, or started 31 s ago → `not-new`; `incognito` → `private-window`; `byExtensionId: 'abc'` → `other-extension`; danger `file` → `flagged` and `accepted` → `null`; the three page types → `web-page`; an `Alt` click 4999 ms ago → `alt`, 5001 ms ago → `null`; filename `sub\\a.PDF` with `pdf` blocked → `blocked-type`; totalBytes `-1` with a smallest size set → `null`; finalUrl `''` uses `url`; finalUrl `blob:https://x/1` → `address`.
  - link: two `ensure()` calls open one port; `running: true` → a `hello` with `protocol: 1` and the browser's name is posted; `state` → status `connected` and `rules()` set; a `state` with `protocol: 2` leaves it at `app-not-running`; `running: false` → `app-not-running` and `rules()` null. Disconnect with `Specified native messaging host not found.` or `Access to the specified native messaging host is forbidden.` → `not-linked`, no timer, and a later `ensure()` opens a port again. Disconnect with `Native host has exited.` → a new port after 5000 ms, the next after 10000, never more than 60000 apart, and 5000 again after a relay notice. `send` answers false and posts nothing when not connected. `ready(1500)`: right after `ensure()` it is still waiting after the relay's `running: true` and resolves when `state` arrives; it resolves when the relay says `running: false`; it resolves when the port goes with "not found"; with a port that stays silent it resolves after 1500 ms; asked again once settled, it resolves at once. `accepted` and `declined` are handed to `onApp`.
  - flow (fake timers): a download `decide` keeps → `keep()` once and nothing sent. An offered one → `cookieFor(finalUrl)` is asked and an `offer` is sent with `offerId`, `url`, `finalUrl`, `fileName`, `mime`, `totalBytes`, `referrer`, `cookie` and `userAgent`; `keep` not called yet. `accepted` → `cancel(id)` then `erase(id)`, and `keep` never. `declined` → `keep()` once and no cancel. 8000 ms without an answer → a `withdraw` is sent and `keep()` is called once; an `accepted` that arrives after that cancels nothing. The link goes down while waiting → `keep()` once. `cancel` rejects → a `withdraw` is sent and `keep()` is called. `cookieFor` rejects → the offer goes out with `cookie: ''`. Two downloads at once have different offer ids and are answered each on its own. `altClick()` and a download inside 5 s → kept. `later({ url, page })` sends a `later` message with the cookie for `url`, and nothing when not connected.
  - `cookieHeader([{ name: 'a', value: '1', path: '/' }, { name: 'b', value: '2', path: '/files' }])` is `b=2; a=1`; an empty list is `''`.
  - `manifest('0.2.0')`: `manifest_version` 3; name `Download Manager capture`; the version; `key` equal to `EXTENSION_KEY`; `background` `{ service_worker: 'service-worker.js', type: 'module' }`; `permissions` exactly `['contextMenus', 'cookies', 'downloads', 'nativeMessaging']`; `host_permissions` `['<all_urls>']`; one content script `{ matches: ['<all_urls>'], js: ['content.js'], run_at: 'document_start', all_frames: true, match_about_blank: true }`; `action` `{ default_popup: 'popup.html', default_icon: 'icon.png' }`; `icons` `{ '128': 'icon.png' }`; `minimum_chrome_version` `'116'`.
  - `popupView`: each status gives its sentence; with a site and status `connected` the switch is enabled, and on exactly when the site is not in `offSites`; without a site there is no switch; not connected → the switch is shown but disabled; capture off in the app → the note.
- [ ] **Step 2: Run** `npx vitest run tests/main/extension` — Expected: FAIL (modules missing).
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat: the extension's capture decision, link and offer flow`

### Task 10: The extension itself, and its build

**Files:**
- Create: `src/extension/wire.ts`, `src/extension/service-worker.ts`, `src/extension/content.ts`, `src/extension/popup.html`, `src/extension/popup.ts`, `src/extension/popup.css`, `vite.extension.config.ts`, `tsconfig.extension.json`
- Modify: `package.json` (scripts only), `tsconfig.node.json` (one more file in `include`)
- Test: `tests/main/extension/wire.test.ts`

**Interfaces:**
- Consumes: Task 9.
- Produces: `wire(api: typeof chrome, browser: BrowserName, userAgent: string): void` and `browserName(brands: { brand: string }[] | undefined): BrowserName` (`Brave` → `brave`, else `Microsoft Edge` → `edge`, else `Google Chrome` → `chrome`, else `other`) in `wire.ts`.
- `service-worker.ts` is one call, at the top of the file so that every listener is registered the moment the worker starts: `wire(chrome, browserName(navigator.userAgentData?.brands), navigator.userAgent)`.
- `wire` builds the link and the flow from the browser's calls: `connect` is `api.runtime.connectNative(HOST_NAME)`; `cookieFor` is `cookieHeader` over `api.cookies.getAll({ url })`; `cancel` and `erase` are `api.downloads.cancel(id)` and `api.downloads.erase({ id })`; the link's `onApp` goes to `flow.app` and its `onChange` to `flow.linkChanged`.
- `wire` registers: `downloads.onDeterminingFilename` — always answers `true`, calls `link.ensure()`, waits `link.ready(1500)`, then `flow.download(item, () => suggest())` (never a suggestion of its own); `runtime.onStartup` and `runtime.onInstalled` → `link.ensure()`; `onInstalled` also creates the menu entry `{ id: 'later', title: 'Download later', contexts: ['link'], enabled: false }`; every link change sets the entry's `enabled` to whether the status is `connected`; `contextMenus.onClicked` → `flow.later({ url: info.linkUrl, page: info.pageUrl ?? null })`; `runtime.onMessage`, only from this extension's own id: `{ type: 'alt-click' }` → `flow.altClick()`; `{ type: 'status' }` → `link.ensure()` and the answer `{ status, rules }`; `{ type: 'site', host, capture }` → sent on to the app.
- `content.ts` is a plain script with no imports: a capturing `click` listener that sends `{ type: 'alt-click' }` when `altKey` is set, and swallows the error of a reloaded extension.
- `popup.ts` asks the worker for `{ status, rules }`, takes the active tab's site (`siteOf(tab.url)`), draws `popupView`, sends `site` when the switch is used and asks again 300 ms later.
- Build: `vite.extension.config.ts` builds `src/extension` into `out/extension` with fixed names (`service-worker.js`, `content.js`, `popup.html`, `popup.js`, `popup.css`), writes `manifest.json` from `manifest(<version in package.json>)` and copies `resources/icon.png` in. Scripts: `"build:extension": "vite build -c vite.extension.config.ts"`; `"typecheck:extension": "tsc --noEmit -p tsconfig.extension.json --composite false"`, which `typecheck` runs after the other two; `build` becomes `npm run typecheck && electron-vite build && npm run build:extension`; `dev` becomes `npm run build:extension && electron-vite dev`. `tsconfig.extension.json` extends `./tsconfig.web.json` and includes `src/extension/**/*` and `src/shared/**/*`; `tsconfig.node.json` also includes `vite.extension.config.ts`.

- [ ] **Step 1: Write the failing tests** (a hand-made `chrome` with recorded listeners)
  - a download while the link says `not-linked`: the listener answers `true`, and `suggest` is called once, with no argument.
  - `onInstalled` creates the menu entry as above; when the link becomes `connected` the entry is updated to `enabled: true`, and back to `false` when the app goes away.
  - a click on the entry with `linkUrl` and `pageUrl` posts a `later` message on the port.
  - `{ type: 'status' }` from this extension's own id is answered with `{ status: 'not-linked', rules: null }`; the same message with another sender id gets no answer.
  - `{ type: 'alt-click' }` followed by a download keeps it with the browser.
  - `browserName`: `[{ brand: 'Chromium' }, { brand: 'Brave' }]` → `brave`; with `Microsoft Edge` → `edge`; with `Google Chrome` → `chrome`; `undefined` → `other`.
- [ ] **Step 2: Run** `npx vitest run tests/main/extension/wire.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** the files and the build.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Check the build.** Run `npm run build`, then `ls out/extension` — Expected: `content.js`, `icon.png`, `manifest.json`, `popup.css`, `popup.html`, `popup.js`, `service-worker.js`, and a `chunks` folder if the bundler made one. Run `grep -cE "^(import|export) " out/extension/content.js` — Expected: `0`. Run `node -e "const m=require('./out/extension/manifest.json');console.log(m.manifest_version,m.key.length,m.version)"` — Expected: `3 392` and the version in `package.json`.
- [ ] **Step 6: Load it once in a throwaway profile of Edge, then of Brave.** Start the browser with `--headless=new --user-data-dir=<a new empty folder outside the repository> --load-extension=<repo>\out\extension --remote-debugging-port=<free port> --no-first-run --no-default-browser-check about:blank`, read `http://127.0.0.1:<port>/json/list` until it names the extension or 10 s have passed, then end the browser process that was started and delete the folder. Expected, in both: a target of type `service_worker` whose address starts with `chrome-extension://ghojaedineiebemlgnahefejjongcfkc/`. The list also names the browser's own extensions; they do not count. This shows that the manifest loads, that the key gives the pinned ID and that the worker starts. Chrome 159 does not load an extension from the command line, with or without `--disable-features=DisableLoadExtensionCommandLineSwitch` (tried before this plan was written), so Chrome is left to the owner's hand list in Task 12.
- [ ] **Step 7: Commit** `feat: the browser extension and its build`

### Task 11: Settings: Capture and Browser link

**Files:**
- Create: `src/main/ipc-link.ts`
- Modify: `src/shared/types.ts`, `src/shared/api.ts`, `src/preload/index.ts`, `src/renderer/src/components/SettingsScreen.tsx`, `src/renderer/src/App.tsx`, `src/renderer/src/theme.css`
- Test: `tests/main/ipc-link.test.ts`, `tests/renderer/settings.test.tsx`

**Interfaces:**
- Consumes: the settings of Task 2, `BrowserLink` (Task 7), `Registration` (Task 8).
- Produces, `types.ts`: `interface BrowserLinkStatus { browsers: Record<LinkedBrowser, { registered: boolean; connected: boolean }>; extensionFolder: string }`.
- Produces, `Api`: `browserLinkStatus(): Promise<BrowserLinkStatus>`; `repairBrowserLink(): Promise<BrowserLinkStatus>` (rejects with the reason); `showExtensionFolder(): Promise<void>`; `onBrowserLinkStatus(cb: (status: BrowserLinkStatus) => void): () => void`. Channels `link:status`, `link:repair`, `link:showFolder`, `link:changed`.
- Produces, `ipc-link.ts`: `registerLinkIpc(deps: { ipcMain: Pick<IpcMain, 'handle'>; link: Pick<BrowserLink, 'peers' | 'onChange'>; registration: Pick<Registration, 'registered' | 'repair'>; extensionFolder: string; showFolder(path: string): void; send(channel: string, payload: unknown): void }): void`.
- Screen. The group "File types" becomes **Capture**: a tick "Capture downloads from the browser" (hint "When this is off, the browser downloads everything itself."); "Blocked file types" with the hint "File endings separated by commas, for example pdf, txt. The browser keeps these files."; a tick "Leave small files to the browser" with the field "Smaller than (KB)"; and "Sites where capture is off" (placeholder `example.com`, hint "Site names separated by commas. The extension's button in the browser adds the site you are on."). New group **Browser link**, lead "The browser extension hands downloads to this app. Load it once in each browser: open the browser's Extensions page, switch on Developer mode, choose Load unpacked and pick the extension folder.": one line each for Chrome, Edge and Brave reading "Connected" when connected, else "Not connected" when registered, else "Not linked"; the outlined buttons "Repair browser link" and "Show extension folder"; after a repair the line "Browser link repaired. Restart the browser if it still says Not connected.", or the reason it failed.

- [ ] **Step 1: Write the failing tests**
  - `link:status` answers `{ browsers, extensionFolder }` with `connected` true for a browser that has a peer of that name (a peer named `other` counts for none) and `registered` from the registration; `link:repair` calls `repair()` and answers the fresh status, and a failed repair rejects with its message; `link:showFolder` calls `showFolder(extensionFolder)`; a change in the link sends `link:changed` with the status.
  - screen: the four Capture controls are there; unticking capture calls `onChange({ captureOn: false })`; "Smaller than (KB)" saves `{ captureMinSizeKb: 500 }`; the sites field saves `{ captureOffSites: ['example.com', 'docs.example.com'] }`; a refused value shows its reason next to its field; the sentence "so the list has no effect yet" is gone.
  - screen: the three browser lines show the three words for the three cases; "Repair browser link" calls `api.repairBrowserLink` and then shows the "repaired" line; a rejection shows its message; "Show extension folder" calls `api.showExtensionFolder`; a status arriving through `onBrowserLinkStatus` changes a line.
- [ ] **Step 2: Run** `npx vitest run tests/main/ipc-link.test.ts tests/renderer/settings.test.tsx` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat: Capture and Browser link in Settings`

### Task 12: Putting it together, the rehearsal, and the documents

**Files:**
- Modify: `src/main/index.ts`, `README.md`, `download-manager-design.md`

**Interfaces:**
- Consumes: everything above.
- In `startApp`: folders `browser-link` and `extension` under `app.getPath('userData')`, the link file `browser-link\link.json`, the relay script `join(__dirname, 'native-host.js')`, the extension's files `join(__dirname, '../extension')`, the exe `process.execPath`. `secrets` uses `safeStorage` (sealed text starts with `dp1:`; text is stored as it is only if Windows data protection is not available). The `reg` runner is `execFile` on `%SystemRoot%\System32\reg.exe`, hidden. The capture service gets `drop: (id) => manager.remove([id], true)`, `engineUp: () => engine.status() !== 'down'`, `announce` through `announceOutside`, `refused: (message) => notify('Download not added', message)`.
- At start, after the engine is up, none of them able to stop the app: `link.start()`, `registration.writeFiles()`, `syncExtension(...)`; and `registration.repair()` only when `app.isPackaged && !app.commandLine.hasSwitch('user-data-dir')`. At quit: `capture.stop()` and `link.stop()` before the store closes.

- [ ] **Step 1: Wire it** and run `npm test`, `npm run typecheck`, `npx eslint .`, `npx prettier --check src tests scripts README.md download-manager-design.md` — Expected: all clean.
- [ ] **Step 2: Build the unpacked app** (the short-path recipe used for 0.2.0, `electron-builder --win --dir --publish never`) — Expected: exit 0. Then run `npx asar list dist/win-unpacked/resources/app.asar | grep -E "native-host.js|extension.manifest.json"` — Expected: both `out\main\native-host.js` and `out\extension\manifest.json` are listed.
- [ ] **Step 3: Rehearse on the built app, with no browser and no registry.** A script kept outside the repository starts the app with a new `--user-data-dir`, a local file server, and `cmd /d /c <profile>\browser-link\host.bat chrome-extension://ghojaedineiebemlgnahefejjongcfkc/ --parent-window=0` with its input and output piped. Expected, each one checked:
  - the profile has `browser-link\link.json`, `host.bat`, the host's manifest, and `extension\manifest.json` with the pinned key;
  - the relay's first frame is `{ type: 'app', running: true }`; after `hello` as `edge` comes `state` with `capture: true`, and `window.api.browserLinkStatus()` says Edge is connected;
  - an offer for a file the server gives only with `Cookie: sid=1` → `accepted`; the file arrives with the right SHA-256; every request the server saw carried the cookie, the referrer and the user agent once each; the row the window sees has `headers: {}` and its source page;
  - an offer the server answers with a web page of another size → `declined`, and no row;
  - an offer followed, after `accepted`, by `withdraw` → the row and its partial file are gone;
  - `pdf` added to the blocked types through the window → a new `state` arrives by itself, and an offer for `a.pdf` is `declined`;
  - the launcher started with origin `chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/` exits and writes nothing;
  - the app quits → `{ type: 'app', running: false }` within 3 s and `link.json` is gone; the app starts again → `running: true` within 5 s, on the same relay.
  - If the relay cannot be started from inside `app.asar`, add `asarUnpack` for `out/main/native-host.js` and its chunks to `electron-builder.yml`, point the launcher at `app.asar.unpacked`, and run this step again.
- [ ] **Step 4: Write the README section "Browser capture".** How to load the extension in each browser (Settings > Browser link > Show extension folder; the browser's Extensions page; Developer mode; Load unpacked); what stays with the browser (blocked types, `Alt`, the app closed, `blob:` and `data:`, private windows, web pages, flagged files, downloads other extensions start, sites switched off); that other download managers' extensions should be off; that a file the server sends compressed, or one behind a link that works only once, may stay with the browser; that files the app downloads are not checked by the browser's own download protection; that the browser takes up a changed extension the next time it starts; that removing the app leaves three small registry entries, named. Then the hand list, once per browser: plain link; a link that redirects; a file behind a login; a blocked type; `Alt` held; the app closed; the popup's switch; "Download later" from the link's menu; "Save page as" stays in the browser; Settings shows "Connected". The three video checks of the design's list wait for the video step.
- [ ] **Step 5: Bring the design up to date.** 5.1 (the further cases the browser keeps), 7.7 (the event, `http` and `https` only, the same-file check, what "same file" means for continuing a row), 7.8 (the three keys, written at each start of the installed app; the extension folder; one relay per open browser), 7.11 (the Capture group's words, the two buttons), 8 (cookies: only to their own site, sealed, not in the window), 10 (the hand list as it now stands), 12 (the items this plan settled).
- [ ] **Step 6: Commit** `feat: browser capture wired into the app` and `docs: browser capture`
