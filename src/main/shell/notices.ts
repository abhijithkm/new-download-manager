import { formatBytes } from '../../shared/format'
import type { DownloadRow, DownloadStatus, Settings, UpdateStatus } from '../../shared/types'
import { NOT_ADDED } from './outside'

/** What the owner can switch on and off in Settings > Notifications. */
export type NoticeKind = 'done' | 'failed' | 'started' | 'refused' | 'update'

/** The part of the settings that says which notifications are shown. */
export type NoticeSettings = Pick<
  Settings,
  | 'notifyOn'
  | 'notifyDone'
  | 'notifyFailed'
  | 'notifyStarted'
  | 'notifyRefused'
  | 'notifyUpdate'
  | 'notifySound'
  | 'autoUpdate'
>

/** One Windows notification, before it is shown. */
export interface Note {
  title: string
  body: string
  /** True: Windows plays no sound. */
  silent: boolean
  onClick(): void
}

export interface NoticeDeps {
  settings(): NoticeSettings
  /** Shows the notification. */
  show(note: Note): void
  /** The window is on screen, not minimized, and has the keyboard: the owner sees the list. */
  windowInFront(): boolean
  showWindow(): void
  /** Shows the file of a finished download in its folder. */
  showFile(id: number): void
  /** Runs `run` once after `ms`. Returns what cancels it. */
  after(ms: number, run: () => void): () => void
}

export interface Notices {
  /** Give it every new list of downloads. */
  rowsChanged(rows: DownloadRow[]): void
  /** Give it every new status of the updater. */
  updateChanged(status: UpdateStatus): void
  /** Says something that happened outside the list: a download started, or could not be added. */
  say(kind: 'started' | 'refused', title: string, body: string): void
  /** Shows a notification whatever the switches say, to see that Windows lets the app show them. */
  test(): void
  /** Drops what waits to be told. */
  stop(): void
}

/**
 * Downloads that end within this long of each other are told in one notification: a queue of
 * small files would otherwise cover the screen.
 */
const GATHER_MS = 2000
/** A queue that goes on ending one after another is told at the latest this long after its first. */
const GATHER_MAX_MS = 10_000

/** Which of the two the notify of outside.ts means: it is told by its title. */
export function outsideKind(title: string): 'started' | 'refused' {
  return title === NOT_ADDED ? 'refused' : 'started'
}

interface Ended {
  id: number
  name: string
  bytes: number | null
  reason: string | null
}

/** "a.zip and b.zip", "a.zip, b.zip and 3 more". */
function namesOf(ended: Ended[]): string {
  if (ended.length === 2) return `${ended[0].name} and ${ended[1].name}`
  return `${ended[0].name}, ${ended[1].name} and ${ended.length - 2} more`
}

/**
 * Decides which notifications the app shows, and what they say. A download that finishes or
 * fails is told once, a moment later with the others that ended with it, and not at all while
 * the window is in front. Everything else the app tells goes through say().
 */
export function createNotices(deps: NoticeDeps): Notices {
  /** How each download stood in the list last time. */
  const known = new Map<number, DownloadStatus>()
  let finished: Ended[] = []
  let failed: Ended[] = []
  /** Waits for the next ending; every ending starts it again. */
  let cancelQuiet: (() => void) | null = null
  /** The longest wait, from the first ending. */
  let cancelLongest: (() => void) | null = null
  let stopped = false
  /** The version that was told as ready, so that it is told once. */
  let toldVersion: string | null = null

  function wanted(kind: NoticeKind): boolean {
    const settings = deps.settings()
    if (!settings.notifyOn) return false
    switch (kind) {
      case 'done':
        return settings.notifyDone
      case 'failed':
        return settings.notifyFailed
      case 'started':
        return settings.notifyStarted
      case 'refused':
        return settings.notifyRefused
      case 'update':
        return settings.notifyUpdate
    }
  }

  function show(title: string, body: string, onClick: () => void): void {
    deps.show({ title, body, silent: !deps.settings().notifySound, onClick })
  }

  function stopWaiting(): void {
    if (cancelQuiet) cancelQuiet()
    if (cancelLongest) cancelLongest()
    cancelQuiet = null
    cancelLongest = null
  }

  function flush(): void {
    stopWaiting()
    const done = finished
    const bad = failed
    finished = []
    failed = []
    // In front, the window shows it already.
    if (deps.windowInFront()) return
    if (done.length > 0 && wanted('done')) {
      const [only] = done
      if (done.length === 1) {
        const lines = [only.name, only.bytes === null ? '' : formatBytes(only.bytes)]
        show('Download finished', lines.filter(Boolean).join('\n'), () => deps.showFile(only.id))
      } else {
        show(`${done.length} downloads finished`, namesOf(done), deps.showWindow)
      }
    }
    if (bad.length > 0 && wanted('failed')) {
      const [only] = bad
      if (bad.length === 1) {
        const lines = [only.name, only.reason ?? '']
        show('Download failed', lines.filter(Boolean).join('\n'), deps.showWindow)
      } else {
        show(`${bad.length} downloads failed`, namesOf(bad), deps.showWindow)
      }
    }
  }

  return {
    rowsChanged(rows) {
      if (stopped) return
      let ending = false
      const ids = new Set<number>()
      for (const row of rows) {
        ids.add(row.id)
        const before = known.get(row.id)
        known.set(row.id, row.status)
        // Only a download that was on its way ended now. One that is first seen as done was
        // done before, and a paused one was stopped by the owner.
        if (before !== 'queued' && before !== 'running') continue
        const ended: Ended = {
          id: row.id,
          name: row.fileName,
          bytes: row.totalBytes,
          reason: row.error
        }
        if (row.status === 'done') finished.push(ended)
        else if (row.status === 'failed') failed.push(ended)
        else continue
        ending = true
      }
      for (const id of [...known.keys()]) if (!ids.has(id)) known.delete(id)
      if (!ending) return
      if (cancelQuiet) cancelQuiet()
      cancelQuiet = deps.after(GATHER_MS, flush)
      cancelLongest ??= deps.after(GATHER_MAX_MS, flush)
    },

    updateChanged(status) {
      if (status.state !== 'ready' || status.newVersion === null) return
      if (status.newVersion === toldVersion) return
      toldVersion = status.newVersion
      if (!wanted('update')) return
      show(
        `Version ${status.newVersion} is ready`,
        deps.settings().autoUpdate
          ? 'It installs when you quit the app.'
          : 'Open the app and click "Restart and update" in Settings.',
        deps.showWindow
      )
    },

    say(kind, title, body) {
      if (wanted(kind)) show(title, body, deps.showWindow)
    },

    test() {
      show('Test notification', 'If you can read this, notifications work.', deps.showWindow)
    },

    stop() {
      stopped = true
      stopWaiting()
      finished = []
      failed = []
    }
  }
}
