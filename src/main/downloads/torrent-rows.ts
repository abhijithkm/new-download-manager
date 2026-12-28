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
  /** For this download alone. Without it the folder for torrents. */
  folder?: string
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
  /**
   * Runs work for a row once the work it already has is through. The work can ask whether
   * newer work for the row waits behind it.
   */
  enqueue(id: number, task: (newerWaits: () => boolean) => Promise<void>): void
  /** Changes the row in the list and in the store. */
  save(row: DownloadRow, patch: { fileName: string } | { torrentStarted: boolean }): void
  isTaken(candidate: string): boolean
  /** Whether the row's engine has something to carry on from. */
  hasLeftovers(row: DownloadRow): boolean
  /** Removes what the row's engine keeps to carry on. */
  discard(row: DownloadRow): Promise<void>
  /** Whether the row's download is done, whatever its status is at that moment. */
  isFinished(row: DownloadRow): boolean
}

/**
 * What is special about a row that downloads a torrent: many files, and an engine it can end.
 * A row that was never started (torrentStarted) has written nothing. What stands at its place
 * is not its own: nothing of that is marked, deleted or written over.
 *
 * A torrent may have thousands of files, and nobody waits for the marks on them: a round of
 * marks stops between two files as soon as newer work for the row waits. The next progress of
 * the row, or its next stop, makes good what was cut short.
 */
export interface TorrentRows {
  /**
   * What a new engine job for the row needs. A row that was never started takes a free name
   * first when something stands at its place. Rejects with a JobRefused.
   */
  prepare(row: DownloadRow): Promise<{ torrent: TorrentJob; continuePartial: boolean }>
  /**
   * Has the engine start a job for the row. The row is kept as started before the engine hears
   * of it. A first start that comes to nothing, and leaves nothing on the disk, was none.
   */
  start(row: DownloadRow, startJob: () => Promise<string>): Promise<string>
  progress(row: DownloadRow, doneBytes: number): void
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
   * Deletes what the row's engine keeps, the row's own files, and the folders that are empty
   * then. own: of a finished torrent only the chosen files are. all: every place the torrent has.
   * With nothing left there the row counts as never started.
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
  /** Rows whose job was lost with its engine, with the bytes each had the first time. */
  const lostAt = new Map<number, number>()
  /** Rows with a job that has shown no progress yet. */
  const awaitsProgress = new Set<number>()
  /** Rows whose last round of marks was cut short. */
  const marksOwed = new Set<number>()

  function place(row: DownloadRow): string {
    return path.join(row.folder, row.fileName)
  }

  function somethingAtPlace(row: DownloadRow): boolean {
    return host.hasLeftovers(row) || files.exists(place(row))
  }

  async function layoutOf(row: DownloadRow): Promise<TorrentLayout> {
    return host.layout({
      torrentHash: row.torrentHash ?? '',
      torrentFiles: row.torrentFiles ?? '',
      folder: row.folder,
      fileName: row.fileName
    })
  }

  /** The layout for a start. Asked again by itself, it would answer the same. */
  async function layoutToStart(row: DownloadRow): Promise<TorrentLayout> {
    try {
      return await layoutOf(row)
    } catch (err) {
      throw new JobRefused(err instanceof Error && err.message ? err.message : TORRENT_REFUSED)
    }
  }

  /** The layout for work nobody waits for: null when it cannot be had. */
  function layoutOrNull(row: DownloadRow): Promise<TorrentLayout | null> {
    return layoutOf(row).catch(() => null)
  }

  async function putMarks(
    row: DownloadRow,
    places: string[],
    newerWaits: () => boolean
  ): Promise<void> {
    for (const file of places) {
      if (newerWaits()) {
        marksOwed.add(row.id)
        return
      }
      try {
        await files.markFromInternet?.(file, { url: row.url, page: null })
      } catch {
        // A drive that cannot hold the mark is no reason to stop.
      }
    }
  }

  async function markAll(row: DownloadRow, newerWaits: () => boolean): Promise<void> {
    if (!files.markFromInternet || !row.torrentStarted) return
    // This round makes good what was owed. Were it owed until the round is through, the next
    // progress would bring another round, which cuts this one short, and so on without end.
    marksOwed.delete(row.id)
    const layout = await layoutOrNull(row)
    if (!layout) return
    await putMarks(row, host.isFinished(row) ? layout.chosen : layout.all, newerWaits)
  }

  /** An empty folder that stays, because a window shows it perhaps, does no harm. */
  async function pruneFolder(row: DownloadRow, layout: TorrentLayout): Promise<void> {
    if (!layout.job.single) await files.prune?.(place(row)).catch(() => {})
  }

  return {
    async prepare(row) {
      let { job } = await layoutToStart(row)
      while (!row.torrentStarted && somethingAtPlace(row)) {
        const taken = { name: row.fileName, single: job.single }
        const target = freePlace(row.folder, taken, host.isTaken)
        host.save(row, { fileName: path.basename(target) })
        ;({ job } = await layoutToStart(row))
      }
      const continuePartial = row.torrentStarted && (row.doneBytes > 0 || somethingAtPlace(row))
      return { torrent: job, continuePartial }
    },

    async start(row, startJob) {
      const isFirst = !row.torrentStarted
      if (isFirst) host.save(row, { torrentStarted: true })
      try {
        const jobId = await startJob()
        awaitsProgress.add(row.id)
        return jobId
      } catch (err) {
        // Nothing stood there before the start: what does now was written by the engine.
        if (isFirst && !somethingAtPlace(row)) host.save(row, { torrentStarted: false })
        throw err
      }
    },

    progress(row, doneBytes) {
      const lost = lostAt.get(row.id)
      if (lost !== undefined && doneBytes > lost) lostAt.delete(row.id)
      const isFirst = awaitsProgress.delete(row.id)
      const isOwed = marksOwed.delete(row.id)
      if (isFirst || isOwed) host.enqueue(row.id, (newerWaits) => markAll(row, newerWaits))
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
      host.enqueue(row.id, (newerWaits) => markAll(row, newerWaits))
    },

    finish(row) {
      host.enqueue(row.id, async (newerWaits) => {
        // Restarted meanwhile: what stands there now belongs to a new job.
        if (!host.isFinished(row)) return
        const layout = await layoutOrNull(row)
        if (!layout) return
        const chosen = new Set(layout.chosen)
        for (const file of layout.all) {
          // The engine has removed it. A mark written at that very moment makes it anew, empty.
          if (!chosen.has(file)) await files.remove(file).catch(() => {})
        }
        await putMarks(row, layout.chosen, newerWaits)
        await pruneFolder(row, layout)
      })
    },

    async leaveFiles(row) {
      if (!row.torrentStarted) return
      // There is no later time to make these good.
      await markAll(row, () => false)
      if (row.status !== 'done') await host.discard(row)
    },

    async deleteFiles(row, which) {
      if (!row.torrentStarted) return
      const layout = await layoutOf(row)
      // First of all: left there, it would count files that are gone as there, should the app
      // end in the middle or one of them stay. Without it the engine checks what it finds.
      await host.discard(row)
      const own = which === 'own' && host.isFinished(row) ? layout.chosen : layout.all
      const problems: unknown[] = []
      for (const file of own) {
        try {
          await files.remove(file)
        } catch (err) {
          problems.push(err)
        }
      }
      await pruneFolder(row, layout)
      if (problems.length > 0) throw problems[0]
      // The row may wait long for its new start. What comes to its place until then is not its own.
      if (which === 'all' && !somethingAtPlace(row)) host.save(row, { torrentStarted: false })
    },

    forget(id) {
      lostAt.delete(id)
      awaitsProgress.delete(id)
      marksOwed.delete(id)
    }
  }
}
