# Settings and App Updates Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Settings screen that controls downloads, speed limit, schedule, shut-down, folders by type and what the window does when a download starts, plus a tray icon and self-update from GitHub releases.

**Architecture:** Settings live in the existing `settings` table behind one checked service in the main process; everything else reads them from there and reacts to its change event. The schedule, the shut-down watch and the updater are small main-process parts with injected clocks and back ends, so they are tested without Electron. The window gets them through the typed preload API.

**Tech Stack:** Electron 44, TypeScript, React 19, `node:sqlite`, Vitest, `electron-updater` 6.8 (new, run-time dependency), electron-builder 26 (NSIS, GitHub publish settings).

**Spec:** `download-manager-design.md` (sections 5.1, 6, 7.3, 7.5, 7.9, 7.10, 7.11, 7.12)

## Global Constraints

- Windows 11 only. No new dependency other than `electron-updater`.
- Values from the window are checked in the main process before use; a refused value throws an `Error` whose message is shown next to the field.
- Limits: connections per download 1 to 16 (default 8); downloads at the same time 1 to 10 (default 3); speed limit a whole number of KB/s from 1 to 1000000 (default 1024, off); times `HH:MM` 24-hour; weekdays 0 (Sunday) to 6; file endings `[a-z0-9]{1,10}` without the dot.
- Defaults: when a download starts `tray`; schedule off, all seven days, 01:00 to 07:00; shut down when done off; start with Windows off; blocked types empty; update automatically on.
- Shut-down countdown: 60 seconds. Nothing in tests or checks may run the real shut-down command or change the real login item.
- Update checks: first one 10 seconds after start, then every 6 hours, only when "Update automatically" is on. Nothing downloads or installs without a click when it is off.
- Only `http`, `https` and `ftp` addresses are accepted, from the command line as from the window.
- One solid blue button per screen; other buttons are outlined. Plain words in every message.
- Commits carry the personal identity already set in this repository. No attribution lines.

## Review Focus

- A settings value of the wrong type or out of range arriving over IPC (a string for a number, `NaN`, a huge list): it is refused with a message, and nothing is saved.
- The schedule window crossing midnight, and the clock passing a start or stop time while the app runs: "Download later" rows start and pause exactly once.
- Shut down when done with "Download later" rows still waiting for tonight's window: no countdown.
- A new download arriving during the shut-down countdown: the countdown stops.
- An update check with no internet, and a check that fails after an update is already downloaded: the window says so in plain words and "ready" is not lost.

---

### Task 1: Settings model, checks and storage

**Files:**
- Modify: `src/shared/types.ts`, `src/main/store/store.ts`, `src/main/files/categories.ts`, `src/main/downloads/manager.ts` (category and folder lookup only), `src/main/index.ts` (defaults passed to the store), `tests/helpers/row.ts`
- Create: `src/main/settings/settings.ts`
- Test: `tests/main/settings.test.ts`, `tests/main/store.test.ts`, `tests/main/categories.test.ts`, `tests/main/manager.test.ts`

**Interfaces:**
- Produces, in `src/shared/types.ts`:
  - `type StartBehaviour = 'show' | 'minimized' | 'tray'`
  - `Settings` = `connectionsPerDownload`, `maxSimultaneous`, `baseFolder`, `whenDownloadStarts: StartBehaviour`, `speedLimitOn: boolean`, `speedLimitKbps: number`, `scheduleOn: boolean`, `scheduleDays: number[]`, `scheduleStart: string`, `scheduleStop: string`, `shutdownWhenDone: boolean`, `startWithWindows: boolean`, `blockedTypes: string[]`, `categoryRules: CategoryRules`, `categoryFolders: Record<Category, string>` (`''` means `<baseFolder>\<Label>`), `autoUpdate: boolean`
  - `DownloadRecord.later: boolean`
- Produces, in `src/main/settings/settings.ts`:
  - `defaultSettings(downloadsFolder: string): Settings`
  - `checkSettings(patch: unknown, current: Settings): Partial<Settings>` (throws `Error` with the message for the field)
  - `interface SettingsService { get(): Settings; update(patch: unknown): Settings; onChange(cb: (now: Settings, changed: (keyof Settings)[]) => void): () => void }`
  - `createSettings(store: Store): SettingsService`
- Produces, in `src/main/files/categories.ts`: `folderFor(category: Category, settings: Pick<Settings, 'baseFolder' | 'categoryFolders'>): string`
- Store: column `later integer not null default 0`, added to an existing database when `user_version` is 1; `user_version` becomes 2.

- [ ] **Step 1: Write the failing tests**
  - `settings.test.ts`: defaults match Global Constraints; `update({ maxSimultaneous: 5 })` saves, survives a reopened store and calls `onChange` with `['maxSimultaneous']`; an unchanged value calls nobody; refused with its message and nothing saved: `connectionsPerDownload` 0, 17, 2.5, `'8'`; `maxSimultaneous` 11; `speedLimitKbps` 0 and `NaN`; `scheduleStart` `'25:00'` and `'7:00'`; start equal to stop; `scheduleOn: true` with no days; day 7; a repeated day; `baseFolder` `'downloads'` (not a full path); `whenDownloadStarts` `'hide'`; an unknown key; a patch that is not an object; `blockedTypes` over 200 entries. Cleaned, not refused: `blockedTypes: ['.PDF', ' pdf ', 'Zip']` becomes `['pdf', 'zip']`. `categoryRules` with `mp4` under both video and music is refused naming both.
  - `store.test.ts`: a database made with the version 1 schema opens, keeps its rows, and reads `later === false`; `later: true` round-trips.
  - `categories.test.ts`: `folderFor` uses the category's own folder when set, else `<base>\<Label>`.
  - `manager.test.ts`: with `categoryRules` moving `mp4` to music and `categoryFolders.music = 'D:\\Tunes'`, an added `a.mp4` gets category `music` and folder `D:\Tunes`.
- [ ] **Step 2: Run** `npx vitest run tests/main/settings.test.ts tests/main/store.test.ts tests/main/categories.test.ts` — Expected: FAIL (module missing, `later` undefined).
- [ ] **Step 3: Implement** the types, the store column and migration, `settings.ts`, `folderFor`, and the manager's lookup through `store.getSetting('categoryRules' | 'categoryFolders' | 'baseFolder')`. `tests/helpers/row.ts` gains `later: false`; tests that open a store pass `defaultSettings(dir)`.
- [ ] **Step 4: Run** `npx vitest run` and `npm run typecheck` — Expected: all pass.
- [ ] **Step 5: Commit** `feat: settings model with checks and a later mark on downloads`

### Task 2: Speed limit and "Download later" in the queue

**Files:**
- Modify: `src/main/engine/engine.ts`, `src/main/engine/aria2/engine.ts`, `src/main/downloads/manager.ts`, `tests/helpers/fake-engine.ts`
- Test: `tests/main/manager.test.ts`, `tests/integration/aria2-engine.test.ts`

**Interfaces:**
- Consumes: `Settings`, `DownloadRecord.later` (Task 1).
- Produces:
  - `Engine.setSpeedLimit(bytesPerSecond: number | null): Promise<void>` — `null` is no limit. The aria2 engine keeps the value and applies it again after every start and restart. The fake records `limit:<n>` or `limit:off` in `calls`.
  - `ManagerDeps.scheduleOpen?: () => boolean` (default: always false)
  - `DownloadManager.addUrl(url: string, options?: { later?: boolean }): Promise<AddResult>`
  - `DownloadManager.setLater(ids: number[], later: boolean): Promise<void>`
  - `DownloadManager.startLater(): Promise<void>` and `pauseLater(): Promise<void>`
  - `DownloadManager.settingsChanged(): void` — lets waiting rows start after "downloads at the same time" grew.

- [ ] **Step 1: Write the failing tests**
  - manager: `addUrl(url, { later: true })` with the schedule closed gives a row `later: true`, status `paused`, and the engine is not asked to start; with `scheduleOpen: () => true` it is queued and started. `setLater([id], true)` on a running row pauses it (closed) or leaves it running (open). `resume([id])` on a waiting later row starts it and sets `later: false`. `startLater()` queues only paused rows with the mark and keeps the mark. `pauseLater()` pauses running and queued rows with the mark and leaves others running. `settingsChanged()` after `maxSimultaneous` went from 1 to 2 starts the second queued row. Rows that are `done` ignore `setLater`.
  - aria2 engine (integration): after `setSpeedLimit(64 * 1024)` a 512 KB download from the range server takes at least 4 seconds, and `aria2.getGlobalOption` reports `max-overall-download-limit` `65536`; `setSpeedLimit(null)` reports `0`.
- [ ] **Step 2: Run** `npx vitest run tests/main/manager.test.ts tests/integration/aria2-engine.test.ts` — Expected: FAIL (`setLater` is not a function, `setSpeedLimit` is not a function).
- [ ] **Step 3: Implement.** aria2: `aria2.changeGlobalOption` with `max-overall-download-limit` in bytes, `'0'` for none.
- [ ] **Step 4: Run** `npx vitest run` — Expected: all pass.
- [ ] **Step 5: Commit** `feat: speed limit in the engine and download-later rows in the queue`

### Task 3: Schedule and shut down when done

**Files:**
- Create: `src/main/schedule/schedule.ts`, `src/main/schedule/shutdown.ts`
- Test: `tests/main/schedule.test.ts`

**Interfaces:**
- Consumes: `Settings`, `DownloadRow.later`.
- Produces, `schedule.ts`:
  - `isOpen(s: Pick<Settings, 'scheduleOn' | 'scheduleDays' | 'scheduleStart' | 'scheduleStop'>, now: Date): boolean` (local time)
  - `createScheduler(deps: { settings: () => Settings; now: () => Date; onOpen(): void; onClose(): void; everyMs?: number }): { isOpen(): boolean; check(): void; stop(): void }` — `check()` compares with the last answer; `onClose` is called only when the schedule is still on. `everyMs` defaults to 20000.
- Produces, `shutdown.ts`:
  - `isBusy(rows: DownloadRow[], scheduleOn: boolean): boolean` — any row running or queued, or, with the schedule on, any paused row with the later mark.
  - `createShutdownWatch(deps: { settings: () => Settings; switchOff(): void; shutDown(): void; onCountdown(secondsLeft: number | null): void; seconds?: number }): { rowsChanged(rows: DownloadRow[]): void; cancel(): void; secondsLeft(): number | null; stop(): void }`

- [ ] **Step 1: Write the failing tests** (`vi.useFakeTimers()` for the countdown)
  - `isOpen`: Mon to Fri 01:00–07:00 is open Monday 01:00 and 06:59, closed 00:59, 07:00 and Saturday 03:00; 23:00–06:00 on Friday only is open Friday 23:30 and Saturday 05:59, closed Saturday 06:00 and Saturday 23:30; schedule off is always closed.
  - scheduler: closed→open calls `onOpen` once; open→closed by the clock calls `onClose` once; open→off by the setting calls neither; open at the first `check()` calls `onOpen`.
  - shut-down: busy then idle with the option on counts 60, 59, … through `onCountdown`, then calls `switchOff` and `shutDown` once each; `cancel()` stops it, reports `null`, and `shutDown` is never called; rows becoming busy during the countdown stop it; idle from the start never counts; option switched on while idle never counts; a paused later row with the schedule on means busy; option off means no countdown.
- [ ] **Step 2: Run** `npx vitest run tests/main/schedule.test.ts` — Expected: FAIL (modules missing).
- [ ] **Step 3: Implement** both files.
- [ ] **Step 4: Run** `npx vitest run tests/main/schedule.test.ts` — Expected: PASS.
- [ ] **Step 5: Commit** `feat: schedule window and shut down when done`

### Task 4: Updater

**Files:**
- Create: `src/main/updates/updater.ts`
- Modify: `src/shared/types.ts`, `package.json` (dependency `electron-updater`), `electron-builder.yml` (`publish`: provider `github`, owner `abhijithkm`, repo `new-download-manager`)
- Test: `tests/main/updater.test.ts`

**Interfaces:**
- Produces, `types.ts`: `type UpdateState = 'off' | 'idle' | 'checking' | 'available' | 'downloading' | 'ready' | 'failed'`; `interface UpdateStatus { state: UpdateState; currentVersion: string; newVersion: string | null; percent: number | null; message: string | null; checkedAt: string | null }`
- Produces, `updater.ts`:
  - `interface UpdateBackend { autoDownload: boolean; autoInstallOnAppQuit: boolean; checkForUpdates(): Promise<unknown>; downloadUpdate(): Promise<unknown>; quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void; on(event: string, cb: (...args: never[]) => void): unknown }`
  - `createUpdater(deps: { backend: UpdateBackend | null; currentVersion: string; automatic: boolean; now: () => Date; beforeInstall?: () => void; firstCheckMs?: number; everyMs?: number }): Updater`
  - `interface Updater { status(): UpdateStatus; setAutomatic(on: boolean): void; check(): Promise<void>; download(): Promise<void>; install(): void; onStatus(cb: (s: UpdateStatus) => void): () => void; stop(): void }`

- [ ] **Step 1: Write the failing tests** against a fake back end that records calls and lets the test fire events
  - no back end: state `off`, message `Updates work in the installed app`; `check()` does nothing.
  - automatic on: back end gets `autoDownload` and `autoInstallOnAppQuit` true; a check runs after 10 s and again after 6 h; `update-available {version:'0.3.0'}` → `downloading`, percent 0; `download-progress {percent: 41.7}` → 41; `update-downloaded` → `ready`, `newVersion` `0.3.0`.
  - automatic off: both flags false; no timed check; `check()` then `update-available` → `available`; `download()` calls the back end once; `install()` before `ready` does nothing.
  - `update-not-available` → `idle` with `checkedAt` set.
  - `error` → `failed` with message `Could not check for updates`; with a message containing `ERR_INTERNET_DISCONNECTED` or `ENOTFOUND` → `No internet connection`; an error after `ready` leaves `ready`.
  - timed checks are skipped while `downloading` or `ready`; `setAutomatic(false)` stops them.
  - `install()` when `ready` calls `beforeInstall` and then `quitAndInstall(true, true)`.
  - a rejected `checkForUpdates()` does not reject `check()`.
- [ ] **Step 2: Run** `npx vitest run tests/main/updater.test.ts` — Expected: FAIL (module missing).
- [ ] **Step 3: Implement**, then `npm install electron-updater@6.8.11` and the `publish` block.
- [ ] **Step 4: Run** `npx vitest run` and `npm run typecheck` — Expected: all pass.
- [ ] **Step 5: Commit** `feat: updater that follows the GitHub releases`

### Task 5: IPC, tray and wiring

**Files:**
- Create: `src/main/ipc-settings.ts`, `src/main/settings/apply.ts`, `src/main/shell/outside.ts`
- Modify: `src/shared/api.ts`, `src/preload/index.ts`, `src/main/ipc.ts`, `src/main/index.ts`
- Test: `tests/main/ipc-settings.test.ts`, `tests/main/ipc.test.ts`, `tests/main/outside.test.ts`

**Interfaces:**
- Consumes: everything Tasks 1 to 4 produce.
- Produces, `Api` additions: `addUrl(url: string, later?: boolean)`, `setLater(ids: number[], later: boolean): Promise<void>`, `getSettings(): Promise<Settings>`, `updateSettings(patch: Partial<Settings>): Promise<Settings>`, `pickFolder(): Promise<string | null>`, `updateStatus(): Promise<UpdateStatus>`, `checkForUpdates(): Promise<void>`, `downloadUpdate(): Promise<void>`, `installUpdate(): Promise<void>`, `cancelShutdown(): Promise<void>`, `onSettingsChanged(cb)`, `onUpdateStatus(cb)`, `onShutdownCountdown(cb: (secondsLeft: number | null) => void)`; each `on…` returns a function that stops it.
- Produces, `ipc-settings.ts`: `registerSettingsIpc(deps: { ipcMain; settings: SettingsService; updater: Updater; shutdown: { cancel(): void }; pickFolder(): Promise<string | null>; send(channel, payload): void })`
- Produces, `apply.ts`: `applySettings(deps: { settings: SettingsService; engine: Pick<Engine, 'setSpeedLimit'>; manager: Pick<DownloadManager, 'settingsChanged'>; scheduler: { check(): void }; updater: Pick<Updater, 'setAutomatic'>; setStartWithWindows(on: boolean): void }): () => void` — applies everything once, then again for the keys that change.
- Produces, `outside.ts`: `addressFrom(argv: string[]): string | null` (first argument that is an `http`, `https` or `ftp` address); `startsHidden(argv: string[]): boolean` (`--hidden`); `windowAction(behaviour: StartBehaviour, windowVisible: boolean): 'show' | 'minimize' | 'none'`.

- [ ] **Step 1: Write the failing tests**
  - `ipc-settings`: get and update pass through; a refused update rejects with the service's message; `pickFolder` passes through; update channels call the updater; `cancelShutdown` calls `cancel`; a settings change and an updater status are sent to the window.
  - `ipc`: `add` passes `later` only when it is a boolean, anything else is `Invalid request`; `setLater` checks ids and flag.
  - `apply`: at start the limit is `512 * 1024` when on with 512 KB/s, `null` when off; a change of `speedLimitKbps` applies the new limit; `maxSimultaneous` calls `settingsChanged`; schedule keys call `check`; `autoUpdate` calls `setAutomatic`; `startWithWindows` calls `setStartWithWindows`; unrelated keys call none of them. (These tests go in `tests/main/ipc-settings.test.ts`.)
  - `outside`: `addressFrom(['app.exe', '--flag', 'https://a.example/f.zip'])` is the address; `file:///c:/x` and `javascript:1` give `null`; `windowAction('show', false)` `show`; `('minimized', false)` `minimize`; `('minimized', true)` `none`; `('tray', false)` `none`; `('show', true)` `show`.
- [ ] **Step 2: Run** `npx vitest run tests/main/ipc-settings.test.ts tests/main/outside.test.ts tests/main/ipc.test.ts` — Expected: FAIL (modules missing).
- [ ] **Step 3: Implement.** In `index.ts`: tray icon with "Open Download manager" and "Quit"; closing the window hides it; `--hidden` starts without showing; a second launch with an address adds it, applies `windowAction` and, unless the action is `show`, shows the notification "Download started" with the file name; the scheduler calls `startLater` and `pauseLater`; the shut-down watch gets every list change; the real shut-down is `%SystemRoot%\System32\shutdown.exe /s /t 0`; the login item uses `--hidden` and is set only when the app is packaged; the updater's back end is `electron-updater`'s `autoUpdater` when packaged, else `null`.
- [ ] **Step 4: Run** `npx vitest run`, `npm run typecheck`, `npx eslint .` — Expected: all pass.
- [ ] **Step 5: Commit** `feat: settings and update channels, tray, and command-line add`

### Task 6: Settings screen and window changes

**Files:**
- Create: `src/renderer/src/components/SettingsScreen.tsx`, `src/renderer/src/components/ShutdownDialog.tsx`
- Modify: `src/renderer/src/App.tsx`, `components/Header.tsx`, `components/AddUrlDialog.tsx`, `components/DownloadRow.tsx`, `components/DownloadList.tsx`, `theme.css`
- Test: `tests/renderer/settings.test.tsx`, `tests/renderer/app.test.tsx`

**Interfaces:**
- Consumes: the `Api` of Task 5.
- Produces: `SettingsScreen` props `{ settings: Settings; update: UpdateStatus; onChange(patch: Partial<Settings>): Promise<void>; onBack(): void }`; row actions `later` and `now`.

- [ ] **Step 1: Write the failing tests**
  - app: the header has a `Settings` button that opens the screen and `Back to downloads` returns; tags `limit on`, `schedule on`, `update ready` show only when true; Add URL with `Download later` ticked calls `addUrl(url, true)`; a waiting later row shows the pill `Later`, with the schedule on the line `waits for the schedule`, with it off `waits until you resume it`; its menu has `Download now` (calls `resume`), other unfinished rows have `Download later` (calls `setLater([id], true)`); a countdown of 42 shows `Windows shuts down in 42 seconds` and `Cancel` calls `cancelShutdown`.
  - settings: each group heading is there (Downloads, Speed limit, Schedule, File types, Folders by type, Updates); changing "Downloads at the same time" to 5 and leaving the field calls `updateSettings({ maxSimultaneous: 5 })`; a rejected change shows its message next to the field and the field goes back to the saved value; ticking a weekday sends the new day list; `Browse` puts the picked folder in; endings typed as `PDF, zip` are sent as `['pdf', 'zip']`; update states read: `Version 0.2.0 is installed. No newer version found.`, `Version 0.3.0 is available` with `Download`, `Downloading version 0.3.0: 41%`, `Version 0.3.0 is ready` with `Restart and update`, and the `off` message; `Check now` calls `checkForUpdates`; with running downloads `Restart and update` first asks, saying downloads pause and continue after the restart.
- [ ] **Step 2: Run** `npx vitest run tests/renderer` — Expected: FAIL (no Settings button, component missing).
- [ ] **Step 3: Implement.** Number, time and text fields save when the field is left or Enter is pressed; tick boxes and the select save at once.
- [ ] **Step 4: Run** `npx vitest run`, `npm run typecheck`, `npx eslint .`, `npx prettier --check src tests` — Expected: all pass.
- [ ] **Step 5: Commit** `feat: settings screen, download later and update notices in the window`

### Task 7: Version 0.2.0, documents and the packaged check

**Files:**
- Modify: `package.json` (version `0.2.0`), `README.md`

- [ ] **Step 1:** README: Settings, "Download later", tray, command-line add, updates (what "Update automatically" does, the unsigned-installer note, that 0.1.0 is replaced by hand), and the release steps (installer, its `.blockmap` and `latest.yml` go into the release).
- [ ] **Step 2: Build** the installer the way the README says — Expected: `dist/download-manager-0.2.0-setup.exe`, its `.blockmap`, `dist/latest.yml`, and `dist/win-unpacked/resources/app-update.yml` naming owner `abhijithkm` and repo `new-download-manager`.
- [ ] **Step 3: Check the packaged app** with a scratch data folder and the local test server: the nine checks of the first plan still pass; Settings opens; a 64 KB/s limit slows a download; "Download later" waits and "Download now" starts it; closing the window leaves the app running and a second launch with an address adds the download without showing the window; Quit ends the app and `aria2c.exe`. The shut-down option and "Start with Windows" are not switched on in this check.
- [ ] **Step 4: Run** `npx vitest run` — Expected: all pass.
- [ ] **Step 5: Commit** `chore: version 0.2.0 and documents for settings and updates`
