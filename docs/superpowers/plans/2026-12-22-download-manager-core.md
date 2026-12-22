# Download Manager Core App Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Windows desktop app that downloads files added by web address over several connections, lists them in the main window, and pauses, resumes and survives a restart.

**Architecture:** The Electron main process owns a SQLite store, an app-level queue and an `Engine` interface. The first engine drives a bundled `aria2c.exe` over JSON-RPC on `127.0.0.1`. The React window talks to the main process only through a typed preload API.

**Tech Stack:** Electron, electron-vite, TypeScript, React, Vitest, Testing Library, `node:sqlite`, `ws`, `lucide-react`, aria2 1.37.0 (Windows 64-bit).

**Spec:** `download-manager-design.md` in the repository root, with `reference-ui.png` beside it. Read both before starting any task.

This is plan 1 of 6, following spec section 11. Plan 2: browser capture. Plan 3: video. Plan 4: settings features. Plan 5: torrents. Plan 6: tray and polish. Each later plan is written once the one before it is built.

## Scope

In this plan: spec 5.3 (web addresses only), 6 (main window), 7.2, 7.3, 7.5, 7.6, 7.10 (default folders and endings), the parts of 8 about file names, address schemes and the RPC, the parts of 9 about failed rows, servers without ranges, changed files and engine crashes, and 10 (unit and integration tests).

Left for later plans:

| Item | Plan |
| --- | --- |
| Extension, native messaging host, capture handshake, "Link expired" | 2 |
| Video button, `yt-dlp`, Deno, `ffmpeg` | 3 |
| Settings screen, speed limit, schedule, "Download later", header tags, moving rows up and down, "When a download starts" | 4 |
| Magnet links, `.torrent` files | 5 |
| Tray, start with Windows, disk-full handling, packaging an installer | 6 |

Until plan 6 the app is run with `npm run dev`.

## Global Constraints

- Windows 11 only. No macOS or Linux code paths.
- The project root is the folder that holds `download-manager-design.md`.
- Node 22.13 or later for development (`node:sqlite` without a flag).
- Git: this is a personal project. Before the first commit set the repository's local identity to the owner's personal identity, exactly as their global `CLAUDE.md` describes, and confirm with `git config user.email`. No attribution lines in commit messages.
- Renderer windows: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`. The renderer loads only local files. The sandboxed preload may `require` only `electron`.
- `aria2`'s RPC listens on `127.0.0.1` only, on a free port, with a random secret generated at each start.
- Accepted addresses in this plan: `http`, `https`, `ftp`. Anything else is refused.
- Connections per download: default 8, range 1 to 16. Downloads at the same time: default 3.
- A file name that already exists gets a number added, as `name (1).ext`. Nothing is ever overwritten.
- File names from servers are untrusted. The final path must stay inside the chosen folder.
- Default folders sit under the Windows Downloads folder: `Video`, `Music`, `Documents`, `Programs`, `Archives`, `Torrents`, `Other`.
- External tools are started with an argument array, never through a shell string.
- A step that downloads a file from the internet needs the owner's OK before it runs.
- UI text is sentence case. Exact strings: buttons "Add URL", "Resume", "Pause", "Delete", "Clear finished"; status pills "Queued", "Paused", "Done", "Failed"; summary labels "Speed now", "Active", "Queued", "Done today"; categories "All", "Video", "Music", "Documents", "Programs", "Archives", "Torrents".
- One solid blue primary button per screen: "Add URL". All other buttons are white with an outline.
- Timestamps are stored as ISO 8601 UTC strings.

## Review Focus

Inputs the spec implies but does not spell out, most likely first. Each is pinned by a test in the task named.

1. An address with no usable file name (`https://host/get?id=5`, no `Content-Disposition`): the row gets a sensible name with an ending taken from the content type, never an empty name or `get?id=5`. Task 4.
2. A server that sends no size: the row shows "Unknown size", no percentage and no progress bar, and still completes. Tasks 4, 6, 9, 10.
3. The same address added twice: the second download gets `name (1).ext` and does not touch the first one's partial file. Task 7.
4. Something that is not a web address typed into Add URL (blank, plain words, `javascript:…`, `file:///…`): refused with a plain message, no row created. Task 7.
5. `aria2c.exe` missing or unable to start: the window shows "Download engine could not start" and stays usable; it does not open blank or crash. Tasks 5, 6, 10.

---

## File Structure

```
download-manager-design.md          spec (exists)
reference-ui.png                    look reference (exists)
scripts/
  fetch-tools.ps1                   downloads and verifies aria2c.exe
  tools.lock.json                   pinned tool version, address and SHA-256
  check-sqlite.cjs                  one-off check that Electron has node:sqlite
resources/bin/                      aria2c.exe lands here (git-ignored)
src/shared/
  types.ts                          row, status, category, settings types, category labels
  api.ts                            preload API contract and channel names
src/main/
  index.ts                          app start, window, wiring, shutdown
  ipc.ts                            IPC handlers, input checks
  files/names.ts                    cleanFileName, uniquePath
  files/categories.ts               default rules, categoryFor, folderFor
  store/store.ts                    SQLite store
  net/probe.ts                      first request: name, size, ranges, validator
  engine/engine.ts                  Engine interface and event types
  engine/aria2/process.ts           start, stop, watch aria2c.exe
  engine/aria2/rpc.ts               JSON-RPC over WebSocket
  engine/aria2/errors.ts            aria2 error code to plain words
  engine/aria2/engine.ts            Engine implementation
  downloads/manager.ts              queue and download lifecycle
src/preload/index.ts                exposes window.api
src/renderer/src/
  theme.css                         colours and sizes from reference-ui.png
  lib/format.ts                     bytes, speed, time left, facts line
  lib/summary.ts                    summary tiles and category counts
  App.tsx                           state, layout
  components/Header.tsx
  components/SummaryTiles.tsx
  components/CategoryNav.tsx
  components/Toolbar.tsx
  components/DownloadList.tsx
  components/DownloadRow.tsx
  components/AddUrlDialog.tsx
  components/DeleteDialog.tsx
tests/
  helpers/range-server.ts           local HTTP server with range support
  helpers/fake-engine.ts            in-memory Engine for manager tests
  helpers/sample.ts                 sample(over) builds a NewDownload for tests
  helpers/row.ts                    row(over) builds a DownloadRow for tests
  main/…  integration/…  renderer/…
```

---

### Task 1: Project skeleton

**Files:**
- Create: project files from the electron-vite `react-ts` template, `vitest.config.ts`, `scripts/fetch-tools.ps1`, `scripts/tools.lock.json`, `scripts/check-sqlite.cjs`, `tests/main/smoke.test.ts`
- Modify: `src/main/index.ts`, `src/preload/index.ts`, `package.json`, `.gitignore`

**Interfaces:**
- Produces: `npm run dev`, `npm test`, `resources/bin/aria2c.exe`, and `toolPath(name: string): string` exported from `src/main/index.ts` (dev: `<root>/resources/bin/<name>`; packaged: `<process.resourcesPath>/bin/<name>`).

- [ ] **Step 1: Create the repository**

Run `git init -b main`. Set the local identity per Global Constraints. Run `git config user.email` and confirm it shows the personal address.

- [ ] **Step 2: Scaffold**

Run `npm create @quick-start/electron@latest scaffold-tmp -- --template react-ts`, answering No to the updater plugin and the download mirror. Move everything from `scaffold-tmp` into the root, delete `scaffold-tmp`, set `"name": "download-manager"` in `package.json`, run `npm install`.

- [ ] **Step 3: Add dependencies**

Run `npm i ws lucide-react` and `npm i -D vitest jsdom @testing-library/react @testing-library/user-event @testing-library/jest-dom @types/ws`.

- [ ] **Step 4: Configure tests**

`vitest.config.ts` defines two projects: `main` (environment `node`, includes `tests/main/**/*.test.ts` and `tests/integration/**/*.test.ts`, test timeout 30000) and `renderer` (environment `jsdom`, includes `tests/renderer/**/*.test.tsx`). Add scripts `"test": "vitest run"` and `"test:watch": "vitest"`.

`tests/main/smoke.test.ts`:

```ts
import { DatabaseSync } from 'node:sqlite'
it('node:sqlite works under the test runner', () => {
  const db = new DatabaseSync(':memory:')
  db.exec('create table t (v text)')
  db.prepare('insert into t values (?)').run('ok')
  expect(db.prepare('select v from t').get()).toEqual({ v: 'ok' })
})
```

Run: `npm test`. Expected: 1 passed. If the runner cannot resolve `node:sqlite`, load it with `createRequire(import.meta.url)('node:sqlite')` here and in Task 3.

- [ ] **Step 5: Confirm Electron has `node:sqlite`**

`scripts/check-sqlite.cjs` waits for `app.whenReady()`, opens `new DatabaseSync(':memory:')`, prints `sqlite ok <version>` and quits.

Run: `npx electron scripts/check-sqlite.cjs`. Expected: a line starting `sqlite ok 3.`.

If it throws instead: use `better-sqlite3` with `@electron/rebuild` in Task 3. `openStore` keeps the same signature either way. Record which one was used in the commit message.

- [ ] **Step 6: Harden the window**

In `src/main/index.ts`, `BrowserWindow` options: width 1180, height 900, minWidth 900, minHeight 600, title `Download manager`, `webPreferences: { preload, contextIsolation: true, nodeIntegration: false, sandbox: true }`. Call `app.requestSingleInstanceLock()`; a second instance quits and the first window is restored and focused. Add `toolPath`.

In `src/preload/index.ts`, remove the template's `@electron-toolkit/preload` import and its exposed `electron` object, so the preload requires nothing but `electron`.

- [ ] **Step 7: Fetch aria2**

`scripts/tools.lock.json` holds `{ "aria2": { "version": "1.37.0", "url": "https://github.com/aria2/aria2/releases/download/release-1.37.0/aria2-1.37.0-win-64bit-build1.zip", "sha256": "" } }`. Confirm the version and address on the aria2 releases page first; if a newer release exists use it and update both fields.

`scripts/fetch-tools.ps1` downloads the zip to a temporary folder and computes its SHA-256. If `sha256` in the lock file is empty it prints the hash and stops with exit code 1, so the hash can be checked against the digest shown on the release page and then written into the lock file. If the hashes match it extracts only `aria2c.exe` into `resources/bin/`. If they differ it deletes the download and fails.

Add `resources/bin/*.exe` to `.gitignore`.

Run: `pwsh scripts/fetch-tools.ps1`, then `resources/bin/aria2c.exe --version`. Expected first line: `aria2 version 1.37.0`.

- [ ] **Step 8: Run the app**

Run: `npm run dev`. Expected: one window titled "Download manager" opens. Starting it a second time focuses the first window.

- [ ] **Step 9: Commit**

```bash
git add -A
git commit -m "chore: scaffold Electron app, tests and tool fetch script"
git switch -c core-app
```

All later tasks commit on `core-app`.

---

### Task 2: Types, file names, categories

**Files:**
- Create: `src/shared/types.ts`, `src/main/files/names.ts`, `src/main/files/categories.ts`
- Test: `tests/main/names.test.ts`, `tests/main/categories.test.ts`

**Interfaces:**
- Produces, in `src/shared/types.ts`:

```ts
export type DownloadStatus = 'queued' | 'running' | 'paused' | 'done' | 'failed'
export type Category = 'video' | 'music' | 'documents' | 'programs' | 'archives' | 'torrents' | 'other'
export type EngineKind = 'aria2' | 'ytdlp'
export type EngineStatus = 'ready' | 'restarting' | 'down'

export interface DownloadRecord {
  id: number
  url: string
  fileName: string
  folder: string
  category: Category
  totalBytes: number | null
  doneBytes: number
  status: DownloadStatus
  engine: EngineKind
  engineJobId: string | null
  resumable: boolean | null
  validator: string | null        // ETag, else Last-Modified, from the first request
  note: string | null             // shown under the row, e.g. resume not available
  error: string | null
  headers: Record<string, string> // request headers needed to resume
  queuePosition: number
  addedAt: string
  finishedAt: string | null
}
export interface DownloadRow extends DownloadRecord { speedBps: number; connections: number }
export type NewDownload = Omit<DownloadRecord, 'id' | 'queuePosition'>

export interface Settings { connectionsPerDownload: number; maxSimultaneous: number; baseFolder: string }
export type CategoryRules = Record<Exclude<Category, 'other'>, string[]>
export const CATEGORY_LABELS: Record<Category, string>   // 'Video', 'Music', 'Documents', 'Programs', 'Archives', 'Torrents', 'Other'
```

`CATEGORY_LABELS` is both the label shown in the window and the folder name on disk.

- Produces, in `names.ts`: `cleanFileName(raw: string): string`, `uniquePath(folder: string, fileName: string, taken: (fullPath: string) => boolean): string`
- Produces, in `categories.ts`: `DEFAULT_CATEGORY_RULES: CategoryRules`, `categoryFor(fileName: string, rules: CategoryRules): Category`, `folderFor(category: Category, baseFolder: string): string`

Default endings: video `mp4 mkv webm avi mov wmv flv m4v mpg mpeg 3gp ts`; music `mp3 m4a aac flac wav ogg opus wma`; documents `pdf doc docx xls xlsx ppt pptx txt rtf odt ods csv epub`; programs `exe msi msix apk`; archives `zip rar 7z tar gz bz2 xz zst iso img cab`; torrents `torrent`.

- [ ] **Step 1: Write the failing tests**

```ts
// names.test.ts
it.each([
  ['report.pdf', 'report.pdf'],
  ['..\\..\\evil.exe', 'evil.exe'],
  ['a/b/c.zip', 'c.zip'],
  ['bad<>:"|?*name.txt', 'badname.txt'],
  ['trailing. . ', 'trailing'],
  ['CON.txt', '_CON.txt'],
  ['lpt1', '_lpt1'],
  ['', 'download'],
  ['...', 'download'],
])('cleanFileName(%j) is %j', (raw, want) => expect(cleanFileName(raw)).toBe(want))

it('keeps the ending when shortening to 180 characters', () => {
  const out = cleanFileName('x'.repeat(300) + '.mp4')
  expect(out).toHaveLength(180)
  expect(out.endsWith('.mp4')).toBe(true)
})

it('adds a number when the path is taken', () => {
  const taken = new Set(['C:\\dl\\a.zip', 'C:\\dl\\a (1).zip'])
  expect(uniquePath('C:\\dl', 'a.zip', p => taken.has(p))).toBe('C:\\dl\\a (2).zip')
  expect(uniquePath('C:\\dl', 'b.zip', () => false)).toBe('C:\\dl\\b.zip')
})

it('never leaves the folder', () => {
  expect(() => uniquePath('C:\\dl', '..\\x.zip', () => false)).toThrow('outside folder')
})
```

```ts
// categories.test.ts
it.each([
  ['Movie.MP4', 'video'], ['song.flac', 'music'], ['a.pdf', 'documents'],
  ['setup.exe', 'programs'], ['ubuntu.iso', 'archives'], ['x.torrent', 'torrents'],
  ['noending', 'other'], ['weird.xyz', 'other'],
])('categoryFor(%j) is %j', (n, c) => expect(categoryFor(n, DEFAULT_CATEGORY_RULES)).toBe(c))

it('maps categories to folders under the base folder', () => {
  expect(folderFor('video', 'C:\\Users\\me\\Downloads')).toBe('C:\\Users\\me\\Downloads\\Video')
  expect(folderFor('other', 'C:\\Users\\me\\Downloads')).toBe('C:\\Users\\me\\Downloads\\Other')
})
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run tests/main/names.test.ts tests/main/categories.test.ts`. Expected: FAIL, modules not found.

- [ ] **Step 3: Implement**

`cleanFileName` takes the last path segment, removes control characters and `<>:"|?*`, trims trailing dots and spaces, prefixes `_` to Windows reserved device names (`CON PRN AUX NUL COM1`–`COM9 LPT1`–`LPT9`, any case, with or without an ending), falls back to `download`, and caps the length at 180 keeping the ending. `uniquePath` joins with `path.win32`, throws `Error('outside folder')` when the resolved result does not start with the resolved folder plus a separator, and tries `name (1).ext`, `name (2).ext` … while `taken` returns true. `categoryFor` compares the lower-cased ending.

- [ ] **Step 4: Run to verify they pass**

Run the same command. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/shared/types.ts src/main/files tests/main/names.test.ts tests/main/categories.test.ts
git commit -m "feat: shared types, safe file names and category rules"
```

---

### Task 3: Store

**Files:**
- Create: `src/main/store/store.ts`, `tests/helpers/sample.ts`
- Test: `tests/main/store.test.ts`

**Interfaces:**
- Consumes: `DownloadRecord`, `NewDownload`, `Settings` from Task 2.
- Produces:

```ts
export interface Store {
  insertDownload(d: NewDownload): DownloadRecord            // queuePosition = highest + 1
  updateDownload(id: number, patch: Partial<Omit<DownloadRecord, 'id'>>): DownloadRecord
  getDownload(id: number): DownloadRecord | undefined
  listDownloads(): DownloadRecord[]                         // by queuePosition ascending
  deleteDownloads(ids: number[]): void
  deleteFinished(): number                                  // rows with status 'done'; returns how many
  getSetting<K extends keyof Settings>(key: K): Settings[K]
  setSetting<K extends keyof Settings>(key: K, value: Settings[K]): void
  close(): void
}
export function openStore(dbPath: string, defaults: Settings): Store
```

Tables: `downloads` (snake_case columns matching `DownloadRecord`; `headers` as JSON text; `resumable` as 0, 1 or null) and `settings` (`key` text primary key, `value` JSON text). `PRAGMA user_version = 1`. `PRAGMA journal_mode = WAL`.

- [ ] **Step 1: Write the failing tests**

Each test opens a store on a fresh file under `os.tmpdir()`. `sample(over?: Partial<NewDownload>): NewDownload`, exported from `tests/helpers/sample.ts`, returns a download with status `queued`, engine `aria2`, address `https://h/a.zip`, file name `a.zip`, folder `C:\dl`, category `archives`, `totalBytes` 1000 and everything else empty or zero. Task 7's tests use it too.

```ts
it('assigns ids and queue positions in insert order', () => {
  const a = store.insertDownload(sample({ fileName: 'a' }))
  const b = store.insertDownload(sample({ fileName: 'b' }))
  expect([a.queuePosition, b.queuePosition]).toEqual([1, 2])
  expect(store.listDownloads().map(r => r.fileName)).toEqual(['a', 'b'])
})

it('keeps changes after closing and reopening', () => {
  const a = store.insertDownload(sample({ headers: { Referer: 'https://x/' }, resumable: true }))
  store.updateDownload(a.id, { status: 'paused', doneBytes: 500, note: 'n' })
  store.close(); store = openStore(file, defaults)
  expect(store.getDownload(a.id)).toMatchObject({
    status: 'paused', doneBytes: 500, note: 'n', resumable: true, headers: { Referer: 'https://x/' },
  })
})

it('deleteFinished removes only done rows', () => {
  store.insertDownload(sample({ status: 'done' }))
  store.insertDownload(sample({ status: 'failed' }))
  store.insertDownload(sample({ status: 'queued' }))
  expect(store.deleteFinished()).toBe(1)
  expect(store.listDownloads().map(r => r.status)).toEqual(['failed', 'queued'])
})

it('returns defaults until a setting is set, then the stored value', () => {
  expect(store.getSetting('maxSimultaneous')).toBe(3)
  store.setSetting('maxSimultaneous', 5)
  store.close(); store = openStore(file, defaults)
  expect(store.getSetting('maxSimultaneous')).toBe(5)
})

it('getDownload returns undefined for an unknown id', () => {
  expect(store.getDownload(999)).toBeUndefined()
})
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run tests/main/store.test.ts`. Expected: FAIL, module not found.

- [ ] **Step 3: Implement `openStore` in `src/main/store/store.ts`**

Use `DatabaseSync` from `node:sqlite` with prepared statements only; no string-built SQL values.

- [ ] **Step 4: Run to verify they pass**

Run the same command. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/main/store tests/main/store.test.ts
git commit -m "feat: SQLite store for downloads and settings"
```

---

### Task 4: First request (probe) and the range test server

**Files:**
- Create: `src/main/net/probe.ts`, `tests/helpers/range-server.ts`
- Test: `tests/main/probe.test.ts`

**Interfaces:**
- Consumes: `cleanFileName` from Task 2.
- Produces:

```ts
export type ProbeResult =
  | { ok: true; finalUrl: string; fileName: string; totalBytes: number | null
      resumable: boolean; mimeType: string | null; validator: string | null }
  | { ok: false; reason: string }
export function probeUrl(url: string, headers: Record<string, string>, timeoutMs?: number): Promise<ProbeResult> // default 15000
```

- Produces, for tests:

```ts
export interface RouteSpec {
  body: Buffer; ranges?: boolean /* true */; sendLength?: boolean /* true */
  disposition?: string; contentType?: string; etag?: string
  status?: number; redirectTo?: string; throttleBps?: number
}
export interface RangeServer {
  url(path: string): string
  requests(path: string): { range: string | null; headers: Record<string, string>; bytesSent: number }[]
  setRoute(path: string, spec: RouteSpec): void
  close(): Promise<void>
}
export function startRangeServer(routes: Record<string, RouteSpec>): Promise<RangeServer>
```

Probe rules: `GET` with `Range: bytes=0-0` plus the given headers, following redirects. Status 206: resumable, size from `Content-Range`. Status 200: not resumable, size from `Content-Length` or `null`. The body is never read: the request is aborted as soon as headers arrive. Any other status: `{ ok: false, reason: 'Server answered <status>' }`. No connection: `'Could not reach server'`. Timeout: `'Server did not answer'`. File name: `Content-Disposition` `filename*`, then `filename`, then the last path segment of the final address, percent-decoded; if that has no ending, add one from the content type (`video/mp4` `.mp4`, `application/pdf` `.pdf`, `application/zip` `.zip`, `audio/mpeg` `.mp3`, `image/jpeg` `.jpg`, `image/png` `.png`); if nothing usable remains, `download` plus that ending. Always passed through `cleanFileName`. Validator: `ETag`, else `Last-Modified`, else `null`.

- [ ] **Step 1: Write the range server helper**

Plain `node:http`. Honours single `bytes=a-b` ranges when `ranges` is true, omits `Content-Length` (chunked) when `sendLength` is false, records each request, and writes at `throttleBps` when set.

- [ ] **Step 2: Write the failing tests**

```ts
it('reads size, range support and validator', async () => {
  const s = await startRangeServer({ '/a.zip': { body: Buffer.alloc(5000), etag: '"v1"' } })
  expect(await probeUrl(s.url('/a.zip'), {})).toMatchObject({
    ok: true, fileName: 'a.zip', totalBytes: 5000, resumable: true, validator: '"v1"' })
})

it('reports no range support and does not read the body', async () => {
  const s = await startRangeServer({ '/big.bin': { body: Buffer.alloc(50_000_000), ranges: false, throttleBps: 100_000 } })
  const t = Date.now()
  expect(await probeUrl(s.url('/big.bin'), {})).toMatchObject({ ok: true, resumable: false, totalBytes: 50_000_000 })
  expect(Date.now() - t).toBeLessThan(2000)
})

it('prefers the Content-Disposition name', async () => {
  const s = await startRangeServer({ '/get': { body: Buffer.alloc(10), disposition: `attachment; filename*=UTF-8''r%C3%A9sum%C3%A9.pdf` } })
  expect(await probeUrl(s.url('/get'), {})).toMatchObject({ fileName: 'résumé.pdf' })
})

it('builds a name from the content type when the address has none', async () => {   // Review Focus 1
  const s = await startRangeServer({ '/get': { body: Buffer.alloc(10), contentType: 'video/mp4' } })
  expect(await probeUrl(s.url('/get') + '?id=5', {})).toMatchObject({ fileName: 'get.mp4' })
})

it('falls back to "download" when nothing usable is left', async () => {            // Review Focus 1
  const s = await startRangeServer({ '/': { body: Buffer.alloc(10), contentType: 'application/pdf' } })
  expect(await probeUrl(s.url('/'), {})).toMatchObject({ fileName: 'download.pdf' })
})

it('reports unknown size when the server sends none', async () => {                 // Review Focus 2
  const s = await startRangeServer({ '/s': { body: Buffer.alloc(10), ranges: false, sendLength: false } })
  expect(await probeUrl(s.url('/s'), {})).toMatchObject({ ok: true, totalBytes: null, resumable: false })
})

it('follows redirects and reports the final address', async () => {
  const s = await startRangeServer({ '/r': { body: Buffer.alloc(0), redirectTo: '/a.zip' }, '/a.zip': { body: Buffer.alloc(9) } })
  expect(await probeUrl(s.url('/r'), {})).toMatchObject({ ok: true, finalUrl: s.url('/a.zip'), fileName: 'a.zip' })
})

it('sends the given headers', async () => {
  const s = await startRangeServer({ '/a.zip': { body: Buffer.alloc(9) } })
  await probeUrl(s.url('/a.zip'), { Referer: 'https://page.example/' })
  expect(s.requests('/a.zip')[0].headers.referer).toBe('https://page.example/')
})

it.each([[404, 'Server answered 404'], [403, 'Server answered 403']])('fails on %i', async (status, reason) => {
  const s = await startRangeServer({ '/x': { body: Buffer.alloc(0), status } })
  expect(await probeUrl(s.url('/x'), {})).toEqual({ ok: false, reason })
})

it('fails when the server cannot be reached', async () => {
  expect(await probeUrl('http://127.0.0.1:9/x', {}, 2000)).toEqual({ ok: false, reason: 'Could not reach server' })
})
```

- [ ] **Step 3: Run to verify they fail**

Run: `npx vitest run tests/main/probe.test.ts`. Expected: FAIL, `probeUrl` not found.

- [ ] **Step 4: Implement `probeUrl`**

Global `fetch` with an `AbortController`; abort after reading headers.

- [ ] **Step 5: Run to verify they pass**

Run the same command. Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/main/net tests/helpers/range-server.ts tests/main/probe.test.ts
git commit -m "feat: first-request probe and range test server"
```

---

### Task 5: aria2 process and RPC client

**Files:**
- Create: `src/main/engine/aria2/process.ts`, `src/main/engine/aria2/rpc.ts`
- Test: `tests/integration/aria2-process.test.ts`

**Interfaces:**
- Produces:

```ts
export interface Aria2Endpoint { port: number; secret: string }
export interface Aria2Process {
  start(): Promise<Aria2Endpoint>   // resolves once aria2.getVersion answers
  stop(): Promise<void>
  pid(): number | null
  onExit(cb: (unexpected: boolean) => void): () => void
}
export function createAria2Process(exePath: string): Aria2Process

export interface Aria2Rpc {
  call<T>(method: string, ...params: unknown[]): Promise<T>   // adds `token:<secret>` as first parameter
  onNotification(cb: (method: string, gid: string) => void): () => void
  close(): void
}
export function connectAria2Rpc(endpoint: Aria2Endpoint): Promise<Aria2Rpc>
```

Arguments passed to `aria2c.exe`, exactly:

```
--enable-rpc=true  --rpc-listen-all=false  --rpc-listen-port=<free port>
--rpc-secret=<32 hex characters from crypto.randomBytes(16)>
--stop-with-process=<this process id>
--max-concurrent-downloads=100   (the app's queue decides what runs)
--continue=true  --auto-file-renaming=false  --allow-overwrite=false
--file-allocation=none  --auto-save-interval=10
--max-tries=5  --retry-wait=5  --min-split-size=1M
--summary-interval=0  --console-log-level=warn
```

The RPC address is `ws://127.0.0.1:<port>/jsonrpc`.

- [ ] **Step 1: Write the failing tests**

All but the last test sit inside `describe.skipIf(!existsSync(ARIA2))`, with `ARIA2 = 'resources/bin/aria2c.exe'`, so a missing tool shows as skipped, not as a pass.

```ts
it('starts and answers getVersion', async () => {
  const p = createAria2Process(ARIA2); const ep = await p.start()
  const rpc = await connectAria2Rpc(ep)
  const v = await rpc.call<{ version: string }>('aria2.getVersion')
  expect(v.version).toMatch(/^1\./)
  rpc.close(); await p.stop()
})

it('uses a different secret each start and refuses a wrong one', async () => {
  const p = createAria2Process(ARIA2); const a = await p.start(); await p.stop()
  const b = await p.start()
  expect(b.secret).not.toBe(a.secret)
  const bad = await connectAria2Rpc({ port: b.port, secret: 'wrong' })
  await expect(bad.call('aria2.getVersion')).rejects.toThrow(/Unauthorized/)
  bad.close(); await p.stop()
})

it('stop ends the process and reports an expected exit', async () => {
  const p = createAria2Process(ARIA2); const seen: boolean[] = []
  p.onExit(u => seen.push(u)); await p.start(); const pid = p.pid()!
  await p.stop()
  expect(() => process.kill(pid, 0)).toThrow()
  expect(seen).toEqual([false])
})

it('reports an unexpected exit when the process is killed', async () => {
  const p = createAria2Process(ARIA2); const seen: boolean[] = []
  p.onExit(u => seen.push(u)); await p.start()
  process.kill(p.pid()!); await vi.waitFor(() => expect(seen).toEqual([true]))
})
```

Outside the `skipIf` block:

```ts
it('rejects clearly when the program is missing', async () => {                    // Review Focus 5
  await expect(createAria2Process('C:\\nope\\aria2c.exe').start()).rejects.toThrow('aria2c.exe not found')
})
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run tests/integration/aria2-process.test.ts`. Expected: FAIL, modules not found.

- [ ] **Step 3: Implement both modules**

`start` checks the file exists, finds a free port by listening on port 0 and closing, spawns with `child_process.spawn(exePath, args, { windowsHide: true })`, then retries `aria2.getVersion` every 100 ms for up to 5 s. `stop` calls `aria2.shutdown`, waits 3 s, then kills.

- [ ] **Step 4: Run to verify they pass**

Run the same command. Expected: PASS, none skipped.

- [ ] **Step 5: Commit**

```bash
git add src/main/engine/aria2/process.ts src/main/engine/aria2/rpc.ts tests/integration/aria2-process.test.ts
git commit -m "feat: aria2 process control and RPC client"
```

---

### Task 6: Engine interface and the aria2 engine

**Files:**
- Create: `src/main/engine/engine.ts`, `src/main/engine/aria2/errors.ts`, `src/main/engine/aria2/engine.ts`
- Test: `tests/main/aria2-errors.test.ts`, `tests/integration/aria2-engine.test.ts`

**Interfaces:**
- Consumes: Task 5's `createAria2Process`, `connectAria2Rpc`; Task 4's `startRangeServer`.
- Produces, in `engine.ts`:

```ts
export interface EngineJobSpec {
  url: string; folder: string; fileName: string
  connections: number; headers: Record<string, string>
}
export type EngineEvent =
  | { type: 'progress'; jobId: string; doneBytes: number; totalBytes: number | null; speedBps: number; connections: number }
  | { type: 'done'; jobId: string; filePath: string }
  | { type: 'failed'; jobId: string; reason: string }
  | { type: 'status'; status: EngineStatus }
  | { type: 'restarted' }                       // every earlier jobId is now dead
export interface Engine {
  readonly kind: EngineKind
  init(): Promise<void>                         // never rejects; reports through 'status'
  status(): EngineStatus                        // 'down' until init succeeds
  start(spec: EngineJobSpec): Promise<string>   // returns jobId; continues a partial file if one is there
  has(jobId: string): boolean
  pause(jobId: string): Promise<void>
  resume(jobId: string): Promise<void>
  cancel(jobId: string): Promise<void>          // stops the job; leaves files on disk
  on(cb: (e: EngineEvent) => void): () => void
  dispose(): Promise<void>
}
export function controlFileFor(filePath: string): string   // filePath + '.aria2'
```

- Produces: `reasonFor(errorCode: string, errorMessage: string): string` in `errors.ts`, and `createAria2Engine(exePath: string): Engine & { pid(): number | null }` in `aria2/engine.ts`.

Mapping in `start`: `aria2.addUri([url], { dir: folder, out: fileName, split: connections, 'max-connection-per-server': connections, header: [...'Name: value'] })`. Progress: `aria2.tellActive` every 1000 ms with keys `gid, completedLength, totalLength, downloadSpeed, connections`; `totalLength` of `"0"` means unknown (`null`). Completion and failure come from the notifications `aria2.onDownloadComplete` and `aria2.onDownloadError`, followed by `aria2.tellStatus`. `pause` uses `aria2.forcePause`, `resume` uses `aria2.unpause`, `cancel` uses `aria2.forceRemove`.

Reasons: code `3` "File not found on server"; `2`, `6` "Network problem"; `9` "Disk full"; `19` "Server name could not be found"; `24` "Login required"; `8` "Server does not allow resuming"; `22`, `23` "Server gave an unexpected answer"; `29` "Server is busy, try later"; anything else, aria2's own message, or "Download failed" when that is empty.

Crash handling: on an unexpected exit, emit status `restarting`, forget all jobs, try `start()` up to 3 times 2 s apart; on success emit status `ready` then `restarted`; otherwise emit status `down`. `init` on a missing program emits status `down`.

- [ ] **Step 1: Write the failing tests**

```ts
// aria2-errors.test.ts
it.each([
  ['3', '', 'File not found on server'], ['6', '', 'Network problem'], ['9', '', 'Disk full'],
  ['19', '', 'Server name could not be found'], ['24', '', 'Login required'],
  ['1', 'something odd', 'something odd'], ['1', '', 'Download failed'],
])('reasonFor(%s) is %s', (c, m, want) => expect(reasonFor(c, m)).toBe(want))
```

Integration tests, inside `describe.skipIf(!existsSync(ARIA2))`. Each uses a fresh temporary `folder`, an initialised `engine`, and `events = collect(engine)`, a small helper in the test file with `waitFor(type, jobId)`, `waitForStatus(status)` and `all(type)`. `spec(url, name)` returns `{ url, folder, fileName: name, connections: 4, headers: {} }`.

```ts
it('downloads over several connections and the bytes match', async () => {
  const body = randomBytes(8 * 1024 * 1024)
  const s = await startRangeServer({ '/f.bin': { body, throttleBps: 4_000_000 } })
  const id = await engine.start(spec(s.url('/f.bin'), 'f.bin'))
  const done = await events.waitFor('done', id)
  expect(readFileSync(done.filePath).equals(body)).toBe(true)
  expect(new Set(s.requests('/f.bin').map(r => r.range)).size).toBeGreaterThan(1)
  expect(events.all('progress').some(p => p.connections > 1)).toBe(true)
})

it('pause stops progress and resume finishes the file', async () => {
  const body = randomBytes(6 * 1024 * 1024)
  const s = await startRangeServer({ '/p.bin': { body, throttleBps: 1_000_000 } })
  const id = await engine.start(spec(s.url('/p.bin'), 'p.bin'))
  await events.waitFor('progress', id); await engine.pause(id)
  const before = statSync(join(folder, 'p.bin')).size
  await sleep(1500)
  expect(statSync(join(folder, 'p.bin')).size).toBe(before)
  await engine.resume(id)
  expect(readFileSync((await events.waitFor('done', id)).filePath).equals(body)).toBe(true)
})

it('continues a partial file after the engine is replaced', async () => {
  const body = randomBytes(6 * 1024 * 1024)
  const s = await startRangeServer({ '/c.bin': { body, throttleBps: 1_000_000 } })
  await engine.start(spec(s.url('/c.bin'), 'c.bin'))
  await vi.waitFor(() => expect(events.all('progress').at(-1)!.doneBytes).toBeGreaterThan(1024 * 1024))
  await engine.dispose()
  engine = createAria2Engine(ARIA2); await engine.init(); events = collect(engine)
  const id = await engine.start(spec(s.url('/c.bin'), 'c.bin'))
  expect(readFileSync((await events.waitFor('done', id)).filePath).equals(body)).toBe(true)
  const sent = s.requests('/c.bin').reduce((n, r) => n + r.bytesSent, 0)
  expect(sent).toBeLessThan(body.length * 1.5)
})

it('completes on one connection when the server has no ranges', async () => {
  const body = randomBytes(2 * 1024 * 1024)
  const s = await startRangeServer({ '/n.bin': { body, ranges: false } })
  const id = await engine.start(spec(s.url('/n.bin'), 'n.bin'))
  expect(readFileSync((await events.waitFor('done', id)).filePath).equals(body)).toBe(true)
  expect(events.all('progress').every(p => p.connections <= 1)).toBe(true)
})

it('completes when the server sends no size', async () => {                        // Review Focus 2
  const body = randomBytes(2 * 1024 * 1024)
  const s = await startRangeServer({ '/u.bin': { body, ranges: false, sendLength: false, throttleBps: 1_000_000 } })
  const id = await engine.start(spec(s.url('/u.bin'), 'u.bin'))
  expect(readFileSync((await events.waitFor('done', id)).filePath).equals(body)).toBe(true)
  expect(events.all('progress').every(p => p.totalBytes === null)).toBe(true)
})

it('fails with a plain reason on 404', async () => {
  const s = await startRangeServer({ '/missing': { body: Buffer.alloc(0), status: 404 } })
  const id = await engine.start(spec(s.url('/missing'), 'm.bin'))
  expect((await events.waitFor('failed', id)).reason).toBe('File not found on server')
})

it('cancel forgets the job and leaves the partial file', async () => {
  const s = await startRangeServer({ '/k.bin': { body: randomBytes(6 * 1024 * 1024), throttleBps: 1_000_000 } })
  const id = await engine.start(spec(s.url('/k.bin'), 'k.bin'))
  await events.waitFor('progress', id); await engine.cancel(id)
  expect(engine.has(id)).toBe(false)
  expect(existsSync(join(folder, 'k.bin'))).toBe(true)
})

it('restarts after a crash and announces it', async () => {
  process.kill(engine.pid()!)
  await events.waitForStatus('restarting'); await events.waitForStatus('ready'); await events.waitFor('restarted')
  expect(engine.status()).toBe('ready')
})
```

Outside the `skipIf` block:

```ts
it('reports down, without throwing, when the program is missing', async () => {    // Review Focus 5
  const e = createAria2Engine('C:\\nope\\aria2c.exe'); await e.init()
  expect(e.status()).toBe('down')
})
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run tests/main/aria2-errors.test.ts tests/integration/aria2-engine.test.ts`. Expected: FAIL, modules not found.

- [ ] **Step 3: Implement `engine.ts`, `errors.ts` and `aria2/engine.ts`**

- [ ] **Step 4: Run to verify they pass**

Run the same command. Expected: PASS, none skipped.

- [ ] **Step 5: Commit**

```bash
git add src/main/engine tests/main/aria2-errors.test.ts tests/integration/aria2-engine.test.ts
git commit -m "feat: engine interface and aria2 engine"
```

---

### Task 7: Download manager (queue and lifecycle)

**Files:**
- Create: `src/main/downloads/manager.ts`, `tests/helpers/fake-engine.ts`
- Test: `tests/main/manager.test.ts`

**Interfaces:**
- Consumes: `Store` (Task 3), `probeUrl` and `ProbeResult` (Task 4), `Engine`, `EngineEvent`, `EngineJobSpec`, `controlFileFor` (Task 6), `uniquePath`, `categoryFor`, `folderFor`, `DEFAULT_CATEGORY_RULES` (Task 2).
- Produces:

```ts
export type AddResult = { ok: true; id: number } | { ok: false; message: string }
export interface ManagerDeps {
  store: Store
  engine: Engine
  probe: typeof probeUrl
  files: { exists(p: string): boolean; remove(p: string): Promise<void>; mkdir(p: string): Promise<void> }
  now: () => Date
}
export interface DownloadManager {
  start(): Promise<void>                       // call once after launch
  list(): DownloadRow[]
  addUrl(url: string): Promise<AddResult>
  pause(ids: number[]): Promise<void>
  resume(ids: number[]): Promise<void>
  retry(ids: number[]): Promise<void>          // failed rows; keeps the partial file
  restart(ids: number[]): Promise<void>        // any row; deletes the partial file and starts from zero
  remove(ids: number[], deleteFiles: boolean): Promise<void>
  clearFinished(): number
  onChanged(cb: (rows: DownloadRow[]) => void): () => void
}
export function createDownloadManager(deps: ManagerDeps): DownloadManager
```

- Produces, for tests: `createFakeEngine(): Engine & { emit(e: EngineEvent): void; started: EngineJobSpec[]; calls: string[] }`. Its `start` returns `job-1`, `job-2`, …; `has` is true for jobs it started and has not cancelled; its status starts as `ready`; `calls` records `start:job-1`, `pause:job-1` and so on.

Rules:

1. `addUrl` trims the text and parses it with `new URL`. Unparseable text, or a scheme other than `http:`, `https:`, `ftp:`, returns `{ ok: false, message: 'Enter a web address that starts with http, https or ftp' }`.
2. `http` and `https` are probed with no extra headers. A failed probe returns `{ ok: false, message: reason }` and creates no row. `ftp` is not probed: name from the path, size and range support unknown.
3. Category from the file name, folder from `baseFolder`, final name from `uniquePath`, where a path counts as taken if it exists on disk or belongs to any row that is not `done`.
4. The new row is `queued`. If the probe says `resumable: false` its note is `Resume not available for this server`.
5. The pump runs after every change: while fewer than `maxSimultaneous` rows are `running` and the engine status is `ready`, the `queued` row with the lowest `queuePosition` is started. The folder is created first. If `engine.has(row.engineJobId)` the row is resumed, otherwise started with `connectionsPerDownload`.
6. Before starting or resuming a row that has `doneBytes > 0` and a validator, probe again. If the validator or the size differs: cancel the job if the engine still holds it, delete the partial file and its control file, set `doneBytes` to 0, set the note to `File changed on server, restarted from zero`, and start it fresh.
7. `pause`: a `running` row is paused in the engine and becomes `paused`; a `queued` row becomes `paused`. `resume`: a `paused` row becomes `queued`. Other rows are left alone.
8. Engine `progress` updates the row in memory; `doneBytes` is written to the store at most every 5 s per row. `done` sets status `done`, `finishedAt`, `doneBytes = totalBytes ?? doneBytes`. `failed` sets status `failed` and `error`.
9. Engine `restarted`: every `running` row becomes `queued` with `engineJobId` null; the pump runs. Engine status `down` or `restarting`: nothing new starts.
10. `start()`: rows stored as `running` become `queued`; every row's `engineJobId` is cleared; the pump runs.
11. `remove` cancels a live job. With `deleteFiles` it deletes the finished file, or the partial file and control file. It always deletes the row.
12. `clearFinished` removes `done` rows and leaves files.
13. `onChanged` fires at once on any status change and at most every 500 ms for progress.

- [ ] **Step 1: Write the fake engine**

- [ ] **Step 2: Write the failing tests**

`setup(over?)` returns `{ m, engine, store, files, probe }`: a manager on a temporary store with `maxSimultaneous: 3` and `baseFolder: base`; a fake engine; a `probe` mock returning `{ ok: true, finalUrl: url, fileName: <last path segment>, totalBytes: 1000, resumable: true, mimeType: null, validator: '"v1"' }`; `files` with `exists` backed by a `Set` and `remove`, `mkdir` as `vi.fn`; a fixed `now`. `over` replaces any of these. `await m.start()` has been called.

```ts
it.each(['', '   ', 'hello world', 'javascript:alert(1)', 'file:///C:/x.txt', 'magnet:?xt=urn:btih:abc'])(
  'refuses %j and creates no row', async text => {                                 // Review Focus 4
    expect(await m.addUrl(text)).toEqual({ ok: false, message: 'Enter a web address that starts with http, https or ftp' })
    expect(m.list()).toHaveLength(0)
  })

it('adds a row in the right folder and starts it', async () => {
  expect((await m.addUrl('https://h/movie.mp4')).ok).toBe(true)
  expect(m.list()[0]).toMatchObject({ fileName: 'movie.mp4', category: 'video', status: 'running', folder: `${base}\\Video` })
  expect(engine.started[0]).toMatchObject({ fileName: 'movie.mp4', connections: 8 })
})

it('gives the second copy of the same address a numbered name', async () => {      // Review Focus 3
  await m.addUrl('https://h/a.zip'); await m.addUrl('https://h/a.zip')
  expect(m.list().map(r => r.fileName)).toEqual(['a.zip', 'a (1).zip'])
})

it('reports the probe reason and creates no row', async () => {
  const { m } = setup({ probe: vi.fn(async () => ({ ok: false, reason: 'Server answered 404' })) })
  expect(await m.addUrl('https://h/x')).toEqual({ ok: false, message: 'Server answered 404' })
  expect(m.list()).toHaveLength(0)
})

it('runs three at a time and starts the next when one finishes', async () => {
  for (const n of [1, 2, 3, 4, 5]) await m.addUrl(`https://h/${n}.zip`)
  expect(m.list().map(r => r.status)).toEqual(['running', 'running', 'running', 'queued', 'queued'])
  engine.emit({ type: 'done', jobId: 'job-1', filePath: 'x' })
  expect(m.list().map(r => r.status)).toEqual(['done', 'running', 'running', 'running', 'queued'])
})

it('pause frees a slot, and resume waits for one', async () => {
  for (const n of [1, 2, 3, 4]) await m.addUrl(`https://h/${n}.zip`)
  const first = m.list()[0].id
  await m.pause([first])
  expect(m.list().map(r => r.status)).toEqual(['paused', 'running', 'running', 'running'])
  await m.resume([first])
  expect(m.list()[0].status).toBe('queued')
  engine.emit({ type: 'done', jobId: 'job-2', filePath: 'x' })
  expect(m.list()[0].status).toBe('running')
  expect(engine.calls).toContain('resume:job-1')
})

it('marks a failed row with the reason, and retry runs it again', async () => {
  await m.addUrl('https://h/a.zip')
  engine.emit({ type: 'failed', jobId: 'job-1', reason: 'Network problem' })
  expect(m.list()[0]).toMatchObject({ status: 'failed', error: 'Network problem' })
  await m.retry([m.list()[0].id])
  expect(m.list()[0]).toMatchObject({ status: 'running', error: null })
})

it('notes when the server cannot resume', async () => {
  const { m } = setup({ probe: vi.fn(async url => ({ ok: true, finalUrl: url, fileName: 'a.zip', totalBytes: 9, resumable: false, mimeType: null, validator: null })) })
  await m.addUrl('https://h/a.zip')
  expect(m.list()[0].note).toBe('Resume not available for this server')
})

it('restarts from zero when the file changed on the server', async () => {
  await m.addUrl('https://h/a.zip'); const row = m.list()[0]
  engine.emit({ type: 'progress', jobId: 'job-1', doneBytes: 400, totalBytes: 1000, speedBps: 1, connections: 1 })
  await m.pause([row.id])
  probe.mockResolvedValue({ ok: true, finalUrl: row.url, fileName: 'a.zip', totalBytes: 1000, resumable: true, mimeType: null, validator: '"v2"' })
  await m.resume([row.id])
  const full = `${row.folder}\\a.zip`
  expect(engine.calls).toContain('cancel:job-1'); expect(engine.started).toHaveLength(2)
  expect(files.remove).toHaveBeenCalledWith(full); expect(files.remove).toHaveBeenCalledWith(controlFileFor(full))
  expect(m.list()[0]).toMatchObject({ doneBytes: 0, status: 'running', note: 'File changed on server, restarted from zero' })
})

it('after a relaunch, running rows queue up and start again', async () => {
  const { store } = setup()
  store.insertDownload(sample({ status: 'running', engineJobId: 'old-1' }))
  store.insertDownload(sample({ status: 'paused', engineJobId: 'old-2' }))
  store.insertDownload(sample({ status: 'done' }))
  const again = setup({ store }); 
  expect(again.m.list().map(r => r.status)).toEqual(['running', 'paused', 'done'])
  expect(again.m.list().map(r => r.engineJobId)).toEqual(['job-1', null, null])
  expect(again.engine.started).toHaveLength(1)
})

it('requeues running rows when the engine restarts', async () => {
  await m.addUrl('https://h/a.zip'); engine.emit({ type: 'restarted' })
  expect(engine.started).toHaveLength(2)
  expect(m.list()[0].status).toBe('running')
})

it('starts nothing while the engine is down', async () => {
  engine.emit({ type: 'status', status: 'down' }); await m.addUrl('https://h/a.zip')
  expect(m.list()[0].status).toBe('queued'); expect(engine.started).toHaveLength(0)
})

it('remove deletes files only when asked', async () => {
  await m.addUrl('https://h/a.zip'); await m.addUrl('https://h/b.zip')
  const [a, b] = m.list()
  await m.remove([a.id], false)
  expect(files.remove).not.toHaveBeenCalled(); expect(engine.calls).toContain('cancel:job-1')
  await m.remove([b.id], true)
  expect(files.remove).toHaveBeenCalledWith(`${b.folder}\\b.zip`)
  expect(files.remove).toHaveBeenCalledWith(controlFileFor(`${b.folder}\\b.zip`))
  expect(m.list()).toHaveLength(0)
})

it('clearFinished removes done rows and no files', async () => {
  await m.addUrl('https://h/a.zip'); await m.addUrl('https://h/b.zip')
  engine.emit({ type: 'done', jobId: 'job-1', filePath: 'x' })
  expect(m.clearFinished()).toBe(1)
  expect(m.list().map(r => r.fileName)).toEqual(['b.zip']); expect(files.remove).not.toHaveBeenCalled()
})

it('restart deletes the partial file and begins from zero', async () => {
  await m.addUrl('https://h/a.zip'); const row = m.list()[0]
  engine.emit({ type: 'progress', jobId: 'job-1', doneBytes: 400, totalBytes: 1000, speedBps: 1, connections: 1 })
  await m.restart([row.id])
  expect(files.remove).toHaveBeenCalledWith(`${row.folder}\\a.zip`)
  expect(m.list()[0]).toMatchObject({ doneBytes: 0, status: 'running' }); expect(engine.started).toHaveLength(2)
})

it('tells listeners at once on a status change', async () => {
  await m.addUrl('https://h/a.zip'); const seen = vi.fn(); m.onChanged(seen)
  await m.pause([m.list()[0].id])
  expect(seen).toHaveBeenCalledTimes(1); expect(seen.mock.calls[0][0][0].status).toBe('paused')
})
```

- [ ] **Step 3: Run to verify they fail**

Run: `npx vitest run tests/main/manager.test.ts`. Expected: FAIL, module not found.

- [ ] **Step 4: Implement `createDownloadManager`**

- [ ] **Step 5: Run to verify they pass**

Run the same command. Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/main/downloads tests/helpers/fake-engine.ts tests/main/manager.test.ts
git commit -m "feat: download manager with queue, resume and restart handling"
```

---

### Task 8: Preload API, IPC and wiring

**Files:**
- Create: `src/shared/api.ts`, `src/main/ipc.ts`, `tests/helpers/row.ts`
- Modify: `src/preload/index.ts`, `src/main/index.ts`
- Test: `tests/main/ipc.test.ts`

**Interfaces:**
- Consumes: `DownloadManager`, `AddResult` (Task 7), `Engine` (Task 6), `openStore` (Task 3), `toolPath` (Task 1).
- Produces, in `src/shared/api.ts`:

```ts
export interface Api {
  listDownloads(): Promise<DownloadRow[]>
  addUrl(url: string): Promise<AddResult>
  pause(ids: number[]): Promise<void>
  resume(ids: number[]): Promise<void>
  retry(ids: number[]): Promise<void>
  restart(ids: number[]): Promise<void>
  remove(ids: number[], deleteFiles: boolean): Promise<void>
  clearFinished(): Promise<number>
  openFile(id: number): Promise<void>
  showInFolder(id: number): Promise<void>
  engineStatus(): Promise<EngineStatus>
  onDownloadsChanged(cb: (rows: DownloadRow[]) => void): () => void
  onEngineStatus(cb: (s: EngineStatus) => void): () => void
}
export const CHANNELS = {
  list: 'downloads:list', add: 'downloads:add', pause: 'downloads:pause', resume: 'downloads:resume',
  retry: 'downloads:retry', restart: 'downloads:restart', remove: 'downloads:remove',
  clearFinished: 'downloads:clearFinished', openFile: 'downloads:openFile', showInFolder: 'downloads:showInFolder',
  engineStatus: 'engine:status', changed: 'downloads:changed', engineChanged: 'engine:changed',
} as const
```

`AddResult` moves to `src/shared/types.ts` so the renderer can import it; `manager.ts` re-exports it.

- Produces: `registerIpc(deps: { ipcMain: Pick<IpcMain, 'handle'>; manager: DownloadManager; engine: Engine; shell: Pick<Shell, 'openPath' | 'showItemInFolder'>; send(channel: string, payload: unknown): void }): void` in `src/main/ipc.ts`; `window.api: Api` in the renderer; `row(over?: Partial<DownloadRow>): DownloadRow` in `tests/helpers/row.ts` (defaults: id 1, status `queued`, category `other`, `totalBytes` 1000, everything else empty or zero).

Input checks at the boundary: `addUrl` needs a string of at most 8192 characters; id lists need an array of at most 10000 integers; single ids need an integer; `deleteFiles` needs a boolean. Anything else rejects with `Error('Invalid request')`. `openFile` acts only on a `done` row and opens `folder\fileName` with `shell.openPath`. `showInFolder` uses `shell.showItemInFolder`.

Wiring in `src/main/index.ts`: store at `path.join(app.getPath('userData'), 'downloads.db')` with defaults `{ connectionsPerDownload: 8, maxSimultaneous: 3, baseFolder: app.getPath('downloads') }`; engine from `toolPath('aria2c.exe')`; `await engine.init()` then `await manager.start()` before the window is created; on `before-quit`, `engine.dispose()` then `store.close()`.

- [ ] **Step 1: Write the failing tests**

`manager` is an object of `vi.fn` methods whose `onChanged` stores its listener, with `emitChanged(rows)` calling it. `engine` is `createFakeEngine()`. `invoke(channel, ...args)` calls the handler that `registerIpc` passed to the fake `ipcMain.handle`.

```ts
it('routes each channel to the manager', async () => {
  manager.addUrl.mockResolvedValue({ ok: true, id: 1 })
  await invoke(CHANNELS.pause, [1, 2]); expect(manager.pause).toHaveBeenCalledWith([1, 2])
  await invoke(CHANNELS.remove, [3], true); expect(manager.remove).toHaveBeenCalledWith([3], true)
  expect(await invoke(CHANNELS.add, 'https://h/a')).toEqual({ ok: true, id: 1 })
})

it.each([
  [CHANNELS.add, [42]], [CHANNELS.add, ['x'.repeat(9000)]],
  [CHANNELS.pause, ['1']], [CHANNELS.pause, [[1.5]]], [CHANNELS.remove, [[1], 'yes']], [CHANNELS.openFile, ['1']],
])('rejects bad input on %s', async (ch, args) => {
  await expect(invoke(ch, ...args)).rejects.toThrow('Invalid request')
})

it('opens a finished file and ignores unfinished rows', async () => {
  manager.list.mockReturnValue([row({ id: 1, status: 'running' }), row({ id: 2, status: 'done', folder: 'C:\\dl', fileName: 'a.zip' })])
  await invoke(CHANNELS.openFile, 1); expect(shell.openPath).not.toHaveBeenCalled()
  await invoke(CHANNELS.openFile, 2); expect(shell.openPath).toHaveBeenCalledWith('C:\\dl\\a.zip')
})

it('forwards manager changes and engine status to the window', () => {
  manager.emitChanged([row({ id: 1 })])
  expect(send).toHaveBeenCalledWith(CHANNELS.changed, [expect.objectContaining({ id: 1 })])
  engine.emit({ type: 'status', status: 'down' })
  expect(send).toHaveBeenCalledWith(CHANNELS.engineChanged, 'down')
})
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run tests/main/ipc.test.ts`. Expected: FAIL, module not found.

- [ ] **Step 3: Implement `api.ts`, `ipc.ts`, the preload bridge and the wiring**

The preload exposes exactly `Api` through `contextBridge.exposeInMainWorld('api', …)` and nothing else.

- [ ] **Step 4: Run to verify they pass**

Run: `npm test`. Expected: all PASS.

- [ ] **Step 5: Check in the running app**

In one terminal serve a 10 MB test file locally:

```
node -e "require('http').createServer((q,s)=>{s.setHeader('Content-Length',10485760);s.end(Buffer.alloc(10485760))}).listen(8123)"
```

Run `npm run dev`. In the window's developer tools console run `await window.api.addUrl('http://127.0.0.1:8123/test.bin')`, then `await window.api.listDownloads()`. Expected: `{ ok: true, id: 1 }`, then one row that reaches status `done`, and a 10 MB `test.bin` in `Downloads\Other`. Delete that file afterwards.

- [ ] **Step 6: Commit**

```bash
git add src/shared src/main/ipc.ts src/main/index.ts src/main/downloads/manager.ts src/preload/index.ts tests/helpers/row.ts tests/main/ipc.test.ts
git commit -m "feat: preload API, IPC handlers and app wiring"
```

---

### Task 9: Formatting, summary and theme

**Files:**
- Create: `src/renderer/src/lib/format.ts`, `src/renderer/src/lib/summary.ts`, `src/renderer/src/theme.css`
- Test: `tests/renderer/format.test.tsx`, `tests/renderer/summary.test.tsx`

**Interfaces:**
- Consumes: `DownloadRow`, `Category`, `CATEGORY_LABELS` (Task 2); `row` (Task 8).
- Produces:

```ts
export function formatBytes(n: number | null): string
export function formatSpeed(bps: number): string
export function formatEta(doneBytes: number, totalBytes: number | null, speedBps: number): string | null
export function percent(row: DownloadRow): number | null          // whole number, null when size unknown
export function factsLine(row: DownloadRow): string
export function summarize(rows: DownloadRow[], now: Date): { speedBps: number; active: number; queued: number; doneToday: number }
export function countByCategory(rows: DownloadRow[]): Record<Category | 'all', number>
```

Number rules: units are 1024-based and labelled B, KB, MB, GB. KB whole numbers; MB whole numbers from 10 up and one decimal below; GB one decimal. Speed: MB/s one decimal, KB/s whole. Time left: seconds rounded up; under 60 s `N s left`; under 60 min `N min left`; otherwise `H h M min left`. "1 connection" is singular. `doneToday` counts rows whose `finishedAt` falls on today's local date.

`theme.css` declares, on `:root`, `--page-bg`, `--card-bg`, `--card-border`, `--card-radius`, `--primary`, `--primary-text`, `--text`, `--text-muted`, `--track`, and a `--tile-<category>-bg` / `--tile-<category>-fg` pair for each of the seven categories. Sample the values from `reference-ui.png`; spec section 6 gives approximate starting points (`#EEF1FB` page, `#2F6BF0` primary, 12 to 14 px radius). Font: Segoe UI.

- [ ] **Step 1: Write the failing tests**

```ts
it.each([
  [null, 'Unknown size'], [0, '0 B'], [900, '900 B'], [2048, '2 KB'],
  [5 * 1048576, '5.0 MB'], [85 * 1048576, '85 MB'], [780140544, '744 MB'], [1288490189, '1.2 GB'],
])('formatBytes(%j) is %j', (n, s) => expect(formatBytes(n)).toBe(s))

it.each([[0, '0 KB/s'], [512000, '500 KB/s'], [8808038, '8.4 MB/s']])(
  'formatSpeed(%i) is %s', (n, s) => expect(formatSpeed(n)).toBe(s))

it.each([
  [0, 8808038 * 52, 8808038, '52 s left'],
  [0, 1048576 * 1680, 1048576, '28 min left'],
  [0, 1048576 * 4320, 1048576, '1 h 12 min left'],
  [0, 1000, 0, null], [0, null, 500, null],
])('formatEta', (d, t, s, want) => expect(formatEta(d, t, s)).toBe(want))

it('writes the facts line for each state', () => {
  const base = { doneBytes: 780140544, totalBytes: 1288490189, speedBps: 8808038, connections: 8 }
  expect(factsLine(row({ ...base, status: 'running' }))).toBe('744 MB of 1.2 GB · 8.4 MB/s · 58 s left · 8 connections')
  expect(factsLine(row({ ...base, status: 'paused', speedBps: 0 }))).toBe('744 MB of 1.2 GB · paused')
  expect(factsLine(row({ totalBytes: 85 * 1048576, doneBytes: 0, status: 'queued' }))).toBe('85 MB · waiting in queue')
  expect(factsLine(row({ totalBytes: 64 * 1048576, status: 'done', category: 'music' }))).toBe('64 MB · saved to Music')
  expect(factsLine(row({ status: 'failed', error: 'Network problem' }))).toBe('Network problem')
})

it('handles unknown size while running', () => {                                    // Review Focus 2
  const r = row({ status: 'running', totalBytes: null, doneBytes: 12 * 1048576, speedBps: 2202010, connections: 1 })
  expect(factsLine(r)).toBe('12 MB · 2.1 MB/s · 1 connection')
  expect(percent(r)).toBeNull()
})

it('summarizes', () => {
  const now = new Date(2026, 11, 22, 15, 0)
  const rows = [
    row({ status: 'running', speedBps: 100 }), row({ status: 'running', speedBps: 50 }), row({ status: 'queued' }),
    row({ status: 'done', finishedAt: new Date(2026, 11, 22, 9, 0).toISOString() }),
    row({ status: 'done', finishedAt: new Date(2026, 11, 21, 23, 0).toISOString() }),
  ]
  expect(summarize(rows, now)).toEqual({ speedBps: 150, active: 2, queued: 1, doneToday: 1 })
})

it('counts by category', () => {
  expect(countByCategory([row({ category: 'video' }), row({ category: 'video' }), row({ category: 'other' })]))
    .toMatchObject({ all: 3, video: 2, music: 0, other: 1 })
})
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run tests/renderer/format.test.tsx tests/renderer/summary.test.tsx`. Expected: FAIL, modules not found.

- [ ] **Step 3: Implement `format.ts`, `summary.ts` and write `theme.css`**

- [ ] **Step 4: Run to verify they pass**

Run the same command. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/renderer/src/lib src/renderer/src/theme.css tests/renderer/format.test.tsx tests/renderer/summary.test.tsx
git commit -m "feat: formatting helpers, summary and theme"
```

---

### Task 10: Main window

**Files:**
- Create: the eight components under `src/renderer/src/components/` listed in File Structure
- Modify: `src/renderer/src/App.tsx`, `src/renderer/src/main.tsx` (import `theme.css`), `src/renderer/index.html` (title `Download manager`; content security policy `default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:`)
- Test: `tests/renderer/app.test.tsx`

**Interfaces:**
- Consumes: `window.api: Api` (Task 8); `factsLine`, `percent`, `summarize`, `countByCategory` (Task 9); `CATEGORY_LABELS` (Task 2).
- Produces: the window described in spec section 6. Components receive rows and callbacks as props; only `App` touches `window.api`.

Behaviour to build, beyond the spec's layout:

- `App` loads rows with `listDownloads` and the status with `engineStatus`, then follows `onDownloadsChanged` and `onEngineStatus`.
- Summary tiles carry the test ids `tile-speed`, `tile-active`, `tile-queued`, `tile-done`.
- Category entries are buttons whose text is the label followed by the count. "All" is selected at start. "Torrents" shows with a count of 0 in this plan. "Other" files appear only under "All".
- Rows are selected by click; Ctrl-click and Shift-click extend the selection. "Resume", "Pause" and "Delete" are disabled when nothing is selected. "Clear finished" is disabled when no row is `done`.
- Row pill: `<n>%` while running with a known size, `Running` while running with an unknown size, otherwise "Queued", "Paused", "Done", "Failed". The progress bar (role `progressbar`) shows only while running or paused with a known size.
- A row's note, when it has one, shows as a second grey line.
- "Add URL" opens a dialog (role `dialog`) with one address field (placeholder `https://example.com/file.zip`) and buttons "Add" and "Cancel". On `{ ok: false }` the message shows under the field and the dialog stays open. On success it closes.
- "Delete" opens a dialog: title `Delete 1 download?` or `Delete <n> downloads?`, a tick box "Also delete the file from disk" (unticked), buttons "Delete" and "Cancel".
- Double-click on a `done` row calls `openFile`. A row menu (right-click, and a button named "More" on the row) offers "Show in folder", "Copy address", "Restart", and "Retry" on a failed row.
- Engine status `down`: a banner above the list reads "Download engine could not start". Status `restarting` shows nothing: per spec section 9 a banner appears only when restarting fails.
- With no rows at all, the list area reads "No downloads yet" with the line "Add a web address to start one."
- Header status line: `<n> active` when anything is running, otherwise `Idle`.

- [ ] **Step 1: Write the failing tests**

`renderApp(rows, over?)` installs a fake `window.api` (all methods `vi.fn`, `listDownloads` resolving `rows`, `engineStatus` resolving `over?.engineStatus ?? 'ready'`), renders `<App />`, and returns `{ api }`. `user` is `userEvent.setup()`.

```tsx
it('shows rows, summary tiles and category counts', async () => {
  renderApp([row({ id: 1, fileName: 'movie.mp4', category: 'video', status: 'running', speedBps: 8808038 }),
             row({ id: 2, fileName: 'a.zip', category: 'archives', status: 'queued' })])
  expect(await screen.findByText('movie.mp4')).toBeVisible()
  expect(within(screen.getByTestId('tile-speed')).getByText('8.4 MB/s')).toBeVisible()
  expect(within(screen.getByTestId('tile-active')).getByText('1')).toBeVisible()
  expect(within(screen.getByRole('button', { name: /^Video/ })).getByText('1')).toBeVisible()
})

it('filters by category', async () => {
  renderApp([row({ id: 1, fileName: 'movie.mp4', category: 'video' }), row({ id: 2, fileName: 'a.zip', category: 'archives' })])
  await user.click(await screen.findByRole('button', { name: /^Archives/ }))
  expect(screen.queryByText('movie.mp4')).toBeNull(); expect(screen.getByText('a.zip')).toBeVisible()
})

it('disables row actions until a row is selected, then acts on the selection', async () => {
  const { api } = renderApp([row({ id: 7, fileName: 'a.zip', status: 'running' })])
  expect(await screen.findByRole('button', { name: 'Pause' })).toBeDisabled()
  await user.click(screen.getByText('a.zip')); await user.click(screen.getByRole('button', { name: 'Pause' }))
  expect(api.pause).toHaveBeenCalledWith([7])
})

it('adds an address and closes the dialog', async () => {
  const { api } = renderApp([]); api.addUrl.mockResolvedValue({ ok: true, id: 1 })
  await user.click(await screen.findByRole('button', { name: 'Add URL' }))
  await user.type(screen.getByRole('textbox'), 'https://h/a.zip'); await user.click(screen.getByRole('button', { name: 'Add' }))
  expect(api.addUrl).toHaveBeenCalledWith('https://h/a.zip')
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
})

it('keeps the dialog open and shows the reason when adding fails', async () => {
  const { api } = renderApp([]); api.addUrl.mockResolvedValue({ ok: false, message: 'Server answered 404' })
  await user.click(await screen.findByRole('button', { name: 'Add URL' }))
  await user.type(screen.getByRole('textbox'), 'https://h/x'); await user.click(screen.getByRole('button', { name: 'Add' }))
  expect(await screen.findByText('Server answered 404')).toBeVisible(); expect(screen.getByRole('dialog')).toBeVisible()
})

it('asks before deleting and passes the tick box', async () => {
  const { api } = renderApp([row({ id: 3, fileName: 'a.zip', status: 'done' })])
  await user.click(await screen.findByText('a.zip')); await user.click(screen.getByRole('button', { name: 'Delete' }))
  expect(screen.getByText('Delete 1 download?')).toBeVisible()
  await user.click(screen.getByRole('checkbox', { name: 'Also delete the file from disk' }))
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }))
  expect(api.remove).toHaveBeenCalledWith([3], true)
})

it('clears finished rows', async () => {
  const { api } = renderApp([row({ status: 'done' })])
  await user.click(await screen.findByRole('button', { name: 'Clear finished' })); expect(api.clearFinished).toHaveBeenCalled()
})

it('shows no percentage or bar when the size is unknown', async () => {             // Review Focus 2
  renderApp([row({ fileName: 's.bin', status: 'running', totalBytes: null, doneBytes: 5000 })])
  await screen.findByText('s.bin')
  expect(screen.getByText('Running')).toBeVisible(); expect(screen.queryByRole('progressbar')).toBeNull()
})

it('shows a banner and stays usable when the engine is down', async () => {         // Review Focus 5
  renderApp([], { engineStatus: 'down' })
  expect(await screen.findByText('Download engine could not start')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Add URL' })).toBeEnabled()
})

it('opens a finished file on double-click', async () => {
  const { api } = renderApp([row({ id: 9, fileName: 'a.zip', status: 'done' })])
  await user.dblClick(await screen.findByText('a.zip')); expect(api.openFile).toHaveBeenCalledWith(9)
})

it('offers Retry on a failed row from its menu', async () => {
  const { api } = renderApp([row({ id: 4, fileName: 'a.zip', status: 'failed', error: 'Network problem' })])
  await user.click(await screen.findByRole('button', { name: 'More' })); await user.click(screen.getByRole('menuitem', { name: 'Retry' }))
  expect(api.retry).toHaveBeenCalledWith([4])
})

it('shows the empty state', async () => {
  renderApp([]); expect(await screen.findByText('No downloads yet')).toBeVisible()
})
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run tests/renderer/app.test.tsx`. Expected: FAIL.

- [ ] **Step 3: Build the components and `App`**

Icons from `lucide-react`. Layout with CSS grid; colours and sizes only through the variables in `theme.css`. Long file names truncate with an ellipsis and show in full as the row's `title`.

- [ ] **Step 4: Run to verify they pass**

Run: `npm test`. Expected: all PASS, none skipped.

- [ ] **Step 5: Compare with the reference**

Run: `npm run dev`. Put the window next to `reference-ui.png` and the sketch in spec section 6. Check: page tint, white cards, corner radius, one blue button, pastel tiles, text weights, spacing. Adjust `theme.css` until they match.

- [ ] **Step 6: Commit**

```bash
git add src/renderer tests/renderer/app.test.tsx
git commit -m "feat: main window with list, categories, toolbar and dialogs"
```

---

### Task 11: Whole-app check

**Files:**
- Create: `README.md`

**Interfaces:**
- Consumes: everything above.
- Produces: a short `README.md` (what the app is, `pwsh scripts/fetch-tools.ps1`, `npm install`, `npm run dev`, `npm test`, where downloads and the database live).

- [ ] **Step 1: Run every test**

Run: `npm test`. Expected: all PASS, none skipped.

- [ ] **Step 2: Walk through the app by hand**

These steps download real files, so the owner does them or approves each address. Run `npm run dev` and check each line. Write the result of each into the commit message body.

1. Add a file of at least 500 MB from a server that supports ranges. The row shows more than one connection and lands in the right folder.
2. Pause it. Speed drops to nothing and the pill reads "Paused". Resume it. It continues from where it was, not from zero.
3. While it runs, close the app and start it again. The row is there and continues from where it was.
4. Add four more addresses. Three run, the rest show "Queued", and the next starts when one finishes.
5. Add an address that returns 404. The dialog shows the reason and no row appears.
6. Add the same address twice. The second file is named `name (1).ext`.
7. End `aria2c.exe` in Task Manager while a download runs. No banner appears and the download continues by itself within a few seconds.
8. Delete a finished row without the tick box: the file stays. Delete another with it: the file goes.
9. "Clear finished" empties the finished rows and leaves the files.

- [ ] **Step 3: Write `README.md`**

- [ ] **Step 4: Commit**

```bash
git add README.md
git commit -m "docs: add README with run and test steps"
```
