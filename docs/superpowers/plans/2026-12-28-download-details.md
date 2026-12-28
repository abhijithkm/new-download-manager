# Download Details Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A panel with the details of a download, and an Add dialog with a folder, free space and a tree of files.

**Architecture:** The engine answers `details(jobId)` in the app's own words. `downloads/details.ts` joins that with the kept torrent file into one plain object, which the window asks for once a second while the panel is open. A folder chosen in the Add dialog is checked in the main process and goes on the new row.

**Tech Stack:** Electron 44, TypeScript 5.9, React 19, aria2 1.37.0, Vitest 5, Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-28-download-details-design.md`

## Global Constraints

- Tests first. Nothing new is downloaded, and no dependency is added.
- Tests use 127.0.0.1 and throwaway folders only. They never touch the registry or a browser profile.
- What the window sends is checked in the main process. What peers and servers send is not trusted.
- Request headers, cookies and `torrentFiles` never reach the window. Of a server only its host does.
- Prettier (single quotes, no semicolons, 100 wide) and ESLint clean. Comments say why, in short sentences.
- Words in the window: plain, sentence case, the same name for the same thing throughout.

## Review Focus

- A torrent with 5000 files, or with 800,000 pieces: the panel and the list stay quick.
- The row is removed, restarted or finished while an answer is on its way: no old numbers under a new row.
- The engine is down, or ends while it is asked: the panel stays and shows what the row knows.
- The chosen folder is on a drive that is gone, is a file, is a network share, or has a very long path.
- Two files with the same shown path, a folder and a file with the same name, names in capitals.

---

### Task 1: The engine tells details

**Files:** Modify `src/main/engine/engine.ts`, `src/main/engine/aria2/engine.ts`, `src/main/engine/ytdlp/engine.ts`, `tests/helpers/fake-engine.ts`. Create `src/main/engine/aria2/peers.ts`. Test `tests/main/aria2-peers.test.ts`, `tests/integration/aria2-details.test.ts`.

**Interfaces, produces:**

```ts
export interface JobDetails {
  /** bits: one for each piece, the first being the highest of the first byte. null: size unknown */
  pieces: { bits: Uint8Array; count: number; bytes: number } | null
  /** null: no torrent */
  sent: { bytes: number; bps: number } | null
  peers: PeerDetails[] | null
  servers: ServerDetails[] | null
}
Engine.details(jobId: string): Promise<JobDetails | null> // never rejects; null: nothing known
programOf(peerId: string): string | null
```

`PeerDetails { address, program: string | null, has: number /* 0..100 */, downBps, upBps }` and
`ServerDetails { host, connections, speedBps }` live in `src/shared/types.ts`.

- [ ] Failing unit tests for `programOf`: `-qB5110-` gives `qBittorrent 5.1.1`, `-TR2940-` `Transmission 2.94`, `-TR4060-` `Transmission 4.0.6`, `A2-1-37-0-` `aria2 1.37.0`, unknown or broken text `null`.
- [ ] Failing integration tests: three seeders give three peers with `has: 100`, a sum of speeds, pieces that match what is done; the row's `connections` is never above 3; a paused torrent keeps its pieces and has no peers; a web download has one server with its connections; an unknown job gives `null`.
- [ ] Implement. In `poll()` a torrent's connections are counted with `aria2.getPeers`, unless it has more than 50,000 pieces.
- [ ] Green, commit `feat: the engine tells the details of a download`.

### Task 2: One answer for the window

**Files:** Create `src/main/downloads/details.ts`. Modify `src/main/torrent/service.ts`, `src/shared/types.ts`, `src/shared/api.ts`, `src/preload/index.ts`, `src/main/ipc.ts`, `src/main/index.ts`. Test `tests/main/details.test.ts`, `tests/main/torrent-service.test.ts`, `tests/main/ipc.test.ts`.

**Interfaces, produces:**

```ts
export interface DownloadDetails {
  pieces: { have: number; total: number; bytes: number; map: number[] /* 0..100, at most 528 */ } | null
  sent: { bytes: number; bps: number } | null
  files: { path: string; bytes: number; doneBytes: number | null }[] | null
  peers: PeerDetails[] | null
  servers: ServerDetails[] | null
}
Api.downloadDetails(id: number): Promise<DownloadDetails | null> // null: no such row
TorrentService.contents(row): Promise<{ path: string; bytes: number; start: number }[]> // the chosen files
```

- [ ] Failing tests: per-file bytes from bits, also for files that share a piece, for an empty file, after a filler; a done row has every file whole; no job gives `doneBytes: null`; the torrent file is read once for many looks; a missing one gives `files: null`; peers come fastest first; 800,000 pieces and 5000 files in under 50 ms.
- [ ] Implement, green, commit `feat: details of a download for the window`.

### Task 3: A folder for one download, and the free space

**Files:** Create `src/main/files/folder.ts`. Modify `src/main/settings/settings.ts`, `src/main/downloads/manager.ts`, `src/main/ipc.ts`, `src/shared/api.ts`, `src/shared/types.ts`, `src/preload/index.ts`, `src/main/torrent/layout.ts`. Test `tests/main/folder.test.ts`, `tests/main/manager.test.ts`, `tests/main/ipc.test.ts`.

**Interfaces, produces:**

```ts
fullFolder(value: unknown): string // throws 'Enter a full folder path, for example C:\\Downloads'
export interface FolderInfo { folder: string; freeBytes: number | null; problem: string | null }
Api.folderInfo(folder: string | null, category: Category): Promise<FolderInfo> // null: that type's own
Api.addUrl(url, later?, folder?), addVideo(offerId, format, later?, folder?), addTorrent(offerId, files, later?, folder?)
```

- [ ] Failing tests: the folder goes on the row and to the engine; without one the type's folder as before; a refused folder answers with its reason and adds nothing; free space of a folder that is not there yet is that of the nearest one above; a missing drive gives `problem: 'This drive cannot be reached'`; a file in the way gives `'There is a file with this name'`.
- [ ] Implement, green, commit `feat: a folder for one download`.

### Task 4: The details panel

**Files:** Create `src/renderer/src/components/DetailsPanel.tsx`, `src/renderer/src/lib/useDetails.ts`. Modify `App.tsx`, `DownloadList.tsx`, `lib/format.ts`, `theme.css`. Test `tests/renderer/details.test.tsx`, `tests/renderer/format.test.tsx`.

- [ ] Failing tests for each line of the spec's "The details panel".
- [ ] Implement, look at it in both themes, at 1180x900 and 900x600, green, commit `feat: a panel with the details of a download`.

### Task 5: The Add dialog

**Files:** Create `src/renderer/src/components/SaveTo.tsx`, `src/renderer/src/components/TorrentFiles.tsx`, `src/renderer/src/lib/fileTree.ts`. Modify `AddUrlDialog.tsx`, `App.tsx`, `theme.css`. Test `tests/renderer/file-tree.test.tsx`, `tests/renderer/app.test.tsx`.

- [ ] Failing tests for each line of the spec's "The Add dialog".
- [ ] Implement, look at it, green, commit `feat: folder, free space and a tree of files in the Add dialog`.

### Task 6: README, website, review, release

- [ ] README and website say what is new. One fresh reviewer reads the whole branch. Fixes test-first.
- [ ] Whole check, walk, rehearsal, then version 0.8.0 with its installer.
