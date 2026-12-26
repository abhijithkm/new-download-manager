import { win32 as path } from 'node:path'
import type { DownloadRow } from '../../shared/types'
import { JobRefused, type TorrentJob } from '../engine/engine'
import { uniquePath } from '../files/names'

/** The files chosen from a torrent, to be added as one download. */
export interface NewTorrent {
  hash: string
  /** topNameOf: the name of its file or folder before a taken name gets a number. */
  name: string
  /** One file. A taken name then gets its number before the ending; a folder's goes at the end. */
  single: boolean
  /** aria2's words for the chosen files. */
  select: string
  /** What the chosen files hold together. */
  bytes: number
  later?: boolean
}

/** What of a row tells where its torrent's files go. */
export interface TorrentRow {
  torrentHash: string
  torrentFiles: string
  folder: string
  fileName: string
}

export interface TorrentLayout {
  job: TorrentJob
  /** Every file the torrent can put on disk, chosen or not. */
  all: string[]
  /** The chosen ones. */
  chosen: string[]
}

export const TORRENT_REFUSED = 'This torrent cannot be downloaded'
const MAX_NUMBERED_TRIES = 100000

/** What the torrent rows need from the manager, which owns the list and the queue. */
export interface TorrentHost {
  /** Rejects with an Error whose message is for the owner. */
  layout(row: TorrentRow): Promise<TorrentLayout>
  files: {
    exists(p: string): boolean
    remove(p: string): Promise<void>
    markFromInternet?(file: string, from: { url: string; page: string | null }): Promise<void>
    prune?(folder: string): Promise<void>
  }
  /** Runs work for a row once the work it already waits for is through. */
  enqueue(id: number, task: () => Promise<void>): void
  rename(row: DownloadRow, fileName: string): void
  isTaken(candidate: string): boolean
  /** Whether the row's engine has something to carry on from. */
  hasLeftovers(row: DownloadRow): boolean
  /** Removes what the row's engine keeps to carry on. */
  discard(row: DownloadRow): Promise<void>
  /** Whether the row's download is done, whatever its status is at that moment. */
  isFinished(row: DownloadRow): boolean
  /** Whether the row runs this job, and nobody has stopped it since. */
  runs(row: DownloadRow, jobId: string): boolean
}

/** What is special about a row that downloads a torrent: many files, and an engine it can end. */
export interface TorrentRows {
  /** A torrent was just added as this row. Until its first job it has written nothing. */
  added(id: number, d: Pick<NewTorrent, 'name' | 'single'>): void
  /**
   * What a new engine job for the row needs. A row that was never started takes a free name
   * first when something stands at its place. Rejects with a JobRefused.
   */
  prepare(row: DownloadRow): Promise<{ torrent: TorrentJob; continuePartial: boolean }>
  jobStarted(id: number): void
  progress(row: DownloadRow, jobId: string, doneBytes: number): void
  /** The row's job was lost with its engine. True when the row must not be started again. */
  givesUp(row: DownloadRow): boolean
  /** The owner starts the row: whatever its torrent did to the engine before is forgotten. */
  startedByHand(id: number): void
  /** Marks what the row has on disk as files from the internet, when its turn comes. */
  mark(row: DownloadRow): void
  /** The row is done: puts its files in order, when its turn comes. */
  finish(row: DownloadRow): void
  /** The last work of a row that leaves the list without its files. */
  leaveFiles(row: DownloadRow): Promise<void>
  /**
   * Deletes the row's own files, what its engine keeps, and the folders that are empty then.
   * own: of a finished torrent only the chosen files are. all: every place the torrent has.
   */
  deleteFiles(row: DownloadRow, which: 'own' | 'all'): Promise<void>
  /** The row has left the list. */
  forget(id: number): void
}

/** A full path for a torrent's file or folder that nothing stands at. Throws when there is none. */
export function freePlace(
  folder: string,
  d: Pick<NewTorrent, 'name' | 'single'>,
  taken: (fullPath: string) => boolean
): string {
  if (d.single) return uniquePath(folder, d.name, taken)
  // What looks like an ending is a part of a folder's name: "Ubuntu 24.04".
  const first = uniquePath(folder, d.name, () => false)
  if (!taken(first)) return first
  for (let n = 1; n <= MAX_NUMBERED_TRIES; n++) {
    const candidate = `${first} (${n})`
    if (!taken(candidate)) return candidate
  }
  throw new Error('no free folder name')
}

export function createTorrentRows(host: TorrentHost): TorrentRows {
  const { files } = host
  /**
   * Rows that were added since the app started and have had no job yet, with the name each was
   * added under. What stands at the place of such a row is not its own.
   */
  const untouched = new Map<number, Pick<NewTorrent, 'name' | 'single'>>()
  /** Rows whose job was lost with its engine, with the bytes each had the first time. */
  const lostAt = new Map<number, number>()
  /** Rows with a job that has shown no progress yet. */
  const awaitsProgress = new Set<number>()

  function place(row: DownloadRow): string {
    return path.join(row.folder, row.fileName)
  }

  async function layoutOf(row: DownloadRow): Promise<TorrentLayout> {
    return host.layout({
      torrentHash: row.torrentHash ?? '',
      torrentFiles: row.torrentFiles ?? '',
      folder: row.folder,
      fileName: row.fileName
    })
  }

  /** The layout for work nobody waits for: null when it cannot be had. */
  function layoutOrNull(row: DownloadRow): Promise<TorrentLayout | null> {
    return layoutOf(row).catch(() => null)
  }

  async function putMarks(
    row: DownloadRow,
    places: string[],
    goOn: () => boolean = () => true
  ): Promise<void> {
    for (const file of places) {
      if (!goOn()) return
      try {
        await files.markFromInternet?.(file, { url: row.url, page: null })
      } catch {
        // A drive that cannot hold the mark is no reason to stop.
      }
    }
  }

  async function markAll(row: DownloadRow, goOn?: () => boolean): Promise<void> {
    if (!files.markFromInternet || untouched.has(row.id)) return
    const layout = await layoutOrNull(row)
    if (layout) await putMarks(row, host.isFinished(row) ? layout.chosen : layout.all, goOn)
  }

  /** An empty folder that stays, because a window shows it perhaps, does no harm. */
  async function pruneFolder(row: DownloadRow, layout: TorrentLayout): Promise<void> {
    if (!layout.job.single) await files.prune?.(place(row)).catch(() => {})
  }

  return {
    added(id, { name, single }) {
      untouched.set(id, { name, single })
    },

    async prepare(row) {
      const added = untouched.get(row.id)
      const somethingThere = host.hasLeftovers(row) || files.exists(place(row))
      if (added && somethingThere) {
        host.rename(row, path.basename(freePlace(row.folder, added, host.isTaken)))
      }
      try {
        const { job } = await layoutOf(row)
        return { torrent: job, continuePartial: !added && (row.doneBytes > 0 || somethingThere) }
      } catch (err) {
        // Asked again by itself, it would answer the same.
        throw new JobRefused(err instanceof Error && err.message ? err.message : TORRENT_REFUSED)
      }
    },

    jobStarted(id) {
      untouched.delete(id)
      awaitsProgress.add(id)
    },

    progress(row, jobId, doneBytes) {
      const lost = lostAt.get(row.id)
      if (lost !== undefined && doneBytes > lost) lostAt.delete(row.id)
      if (!awaitsProgress.delete(row.id)) return
      // Whatever stops the job puts marks on itself, and must not wait behind thousands of files.
      host.enqueue(row.id, () => markAll(row, () => host.runs(row, jobId)))
    },

    givesUp(row) {
      if (lostAt.has(row.id)) return true
      lostAt.set(row.id, row.doneBytes)
      return false
    },

    startedByHand(id) {
      lostAt.delete(id)
    },

    mark(row) {
      host.enqueue(row.id, () => markAll(row))
    },

    finish(row) {
      host.enqueue(row.id, async () => {
        // Restarted meanwhile: what stands there now belongs to a new job.
        if (!host.isFinished(row)) return
        const layout = await layoutOrNull(row)
        if (!layout) return
        const chosen = new Set(layout.chosen)
        for (const file of layout.all) {
          // The engine has removed it. A mark written at that very moment makes it anew, empty.
          if (!chosen.has(file)) await files.remove(file).catch(() => {})
        }
        await putMarks(row, layout.chosen)
        await pruneFolder(row, layout)
      })
    },

    async leaveFiles(row) {
      if (untouched.has(row.id)) return
      await markAll(row)
      if (row.status !== 'done') await host.discard(row)
    },

    async deleteFiles(row, which) {
      if (untouched.has(row.id)) return
      const layout = await layoutOf(row)
      const own = which === 'own' && host.isFinished(row) ? layout.chosen : layout.all
      const problems: unknown[] = []
      for (const file of own) {
        try {
          await files.remove(file)
        } catch (err) {
          problems.push(err)
        }
      }
      // Also when a file stayed: what the engine keeps counts the files that are gone as there.
      await host.discard(row)
      await pruneFolder(row, layout)
      if (problems.length > 0) throw problems[0]
    },

    forget(id) {
      untouched.delete(id)
      lostAt.delete(id)
      awaitsProgress.delete(id)
    }
  }
}
