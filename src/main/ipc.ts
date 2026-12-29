import type { IpcMain, Shell } from 'electron'
import { win32 as path } from 'node:path'
import { CHANNELS } from '../shared/api'
import {
  CATEGORY_LABELS,
  type AddResult,
  type Category,
  type DownloadDetails,
  type DownloadRow,
  type FolderInfo,
  type OutsideTorrent
} from '../shared/types'
import type { DownloadManager } from './downloads/manager'
import type { Engine } from './engine/engine'
import type { TorrentLook, TorrentService } from './torrent/service'
import type { VideoService } from './video/service'

export interface IpcDeps {
  ipcMain: Pick<IpcMain, 'handle'>
  manager: DownloadManager
  engine: Engine
  /** Turns a quality chosen from an offer into a video to add. */
  video: Pick<VideoService, 'resolve'>
  /** Finds a magnet link's torrent, and turns the files chosen from an offer into a download. */
  torrents: Pick<TorrentService, 'fromMagnet' | 'resolve' | 'stopLooking'>
  /** Lets the owner pick a torrent file and reads it. null when none was picked. */
  pickTorrent(): Promise<TorrentLook | null>
  /** What there is to see of one download. null: there is none with this id. */
  details(id: number): Promise<DownloadDetails | null>
  /**
   * What there is to say of a folder that a download is to go to. folder: null for the one that
   * downloads of this category go to. Never rejects.
   */
  folderInfo(folder: string | null, category: Category): Promise<FolderInfo>
  /** What is at a path. null: nothing. */
  kindOf(place: string): Promise<'file' | 'folder' | null>
  /** The torrents from outside the window that it has not shown yet. */
  outside: { first(): OutsideTorrent | null; shown(): void }
  shell: Pick<Shell, 'openPath' | 'showItemInFolder' | 'openExternal'>
  /** Sends a message to the window, if there is one. */
  send(channel: string, payload: unknown): void
}

const MAX_ADDRESS_LENGTH = 8192
const MAX_IDS = 10000
const MAX_FORMAT_LENGTH = 300
/** A torrent has at most this many files, so no file has a higher number. */
const MAX_TORRENT_FILES = 5000

// What arrives from the window is checked here, before anything acts on it.

function invalid(): never {
  throw new Error('Invalid request')
}

function asAddress(value: unknown): string {
  return typeof value === 'string' && value.length <= MAX_ADDRESS_LENGTH ? value : invalid()
}

function asId(value: unknown): number {
  return Number.isSafeInteger(value) ? (value as number) : invalid()
}

function asIds(value: unknown): number[] {
  if (!Array.isArray(value) || value.length > MAX_IDS) return invalid()
  return value.every((id) => Number.isSafeInteger(id)) ? (value as number[]) : invalid()
}

function asFlag(value: unknown): boolean {
  return typeof value === 'boolean' ? value : invalid()
}

function asFormat(value: unknown): string {
  return typeof value === 'string' && value.length >= 1 && value.length <= MAX_FORMAT_LENGTH
    ? value
    : invalid()
}

/** The numbers of files chosen from a torrent, none of them twice. */
function asFileNumbers(value: unknown): number[] {
  if (!Array.isArray(value) || value.length > MAX_TORRENT_FILES) return invalid()
  const known = value.every((n) => Number.isSafeInteger(n) && n >= 1 && n <= MAX_TORRENT_FILES)
  return known && new Set(value).size === value.length ? (value as number[]) : invalid()
}

function asCategory(value: unknown): Category {
  return typeof value === 'string' && Object.hasOwn(CATEGORY_LABELS, value)
    ? (value as Category)
    : invalid()
}

/** What was found out about a torrent, as the window gets it: its files, or why there are none. */
function answerOf(look: TorrentLook): AddResult {
  return look.ok
    ? { ok: false, message: '', torrent: look.offer }
    : { ok: false, message: look.message }
}

function fileOf(row: DownloadRow): string {
  return path.join(row.folder, row.fileName)
}

/**
 * A row as the window gets it. What a request carries, a cookie too, and which files of a
 * torrent were chosen stay in this process.
 */
function forWindow(row: DownloadRow): DownloadRow {
  return { ...row, headers: {}, torrentFiles: null }
}

/** The page a download came from, if it is one a browser can be sent to. */
function webPageOf(row: DownloadRow): string | null {
  if (row.sourcePage === null) return null
  let page: URL
  try {
    page = new URL(row.sourcePage)
  } catch {
    return null
  }
  if (page.protocol !== 'http:' && page.protocol !== 'https:') return null
  page.username = ''
  page.password = ''
  return page.href
}

export function registerIpc(deps: IpcDeps): void {
  const { ipcMain, manager, engine, video, torrents, outside, shell, send } = deps

  function handle(channel: string, answer: (...args: unknown[]) => unknown): void {
    ipcMain.handle(channel, async (_event, ...args: unknown[]) => answer(...args))
  }

  function find(id: number): DownloadRow | undefined {
    return manager.list().find((row) => row.id === id)
  }

  /**
   * Answers an add. The folder chosen for that download alone is looked at first: one where
   * nothing can be saved is the answer, and nothing is added.
   */
  async function addTo(
    folder: unknown,
    add: (folder: string | undefined) => Promise<AddResult>
  ): Promise<AddResult> {
    if (folder === undefined) return add(undefined)
    // The category does not matter for a folder that is given.
    const info = await deps.folderInfo(asAddress(folder), 'other')
    return info.problem === null ? add(info.folder) : { ok: false, message: info.problem }
  }

  handle(CHANNELS.list, () => manager.list().map(forWindow))
  handle(CHANNELS.details, (id) => deps.details(asId(id)))
  handle(CHANNELS.folderInfo, (folder, category) =>
    deps.folderInfo(folder === null ? null : asAddress(folder), asCategory(category))
  )
  handle(CHANNELS.add, async (url, later, folder) => {
    const keepForLater = later === undefined ? false : asFlag(later)
    const link = typeof url === 'string' ? url.trim() : invalid()
    if (/^magnet:/i.test(link)) {
      // Anybody can paste one that is too long, so it gets a reason, as every unusable one does.
      if (link.length > MAX_ADDRESS_LENGTH) {
        return { ok: false, message: 'This magnet link cannot be used' }
      }
      // The files of its torrent are chosen first: the rest comes again with the choice.
      return addTo(folder, async () => answerOf(await torrents.fromMagnet(link)))
    }
    const address = asAddress(url)
    return addTo(folder, (to) => manager.addUrl(address, { later: keepForLater, folder: to }))
  })
  handle(CHANNELS.addVideo, (offerId, format, later, folder) => {
    const id = asId(offerId)
    const chosen = asFormat(format)
    const keepForLater = later === undefined ? false : asFlag(later)
    return addTo(folder, async (to) => {
      const found = video.resolve(id, chosen)
      if (!found.ok) return { ok: false, message: found.message }
      return manager.addVideo({ ...found.video, later: keepForLater, folder: to })
    })
  })
  handle(CHANNELS.addTorrent, (offerId, files, later, folder) => {
    const id = asId(offerId)
    const chosen = asFileNumbers(files)
    const keepForLater = later === undefined ? false : asFlag(later)
    return addTo(folder, async (to) => {
      const found = torrents.resolve(id, chosen)
      if (!found.ok) return { ok: false, message: found.message }
      return manager.addTorrent({ ...found.torrent, later: keepForLater, folder: to })
    })
  })
  handle(CHANNELS.pickTorrent, async () => {
    const look = await deps.pickTorrent()
    return look === null ? null : answerOf(look)
  })
  handle(CHANNELS.stopTorrentLook, () => torrents.stopLooking())
  handle(CHANNELS.outsideTorrent, () => outside.first())
  handle(CHANNELS.outsideTorrentShown, () => outside.shown())
  handle(CHANNELS.pause, (ids) => manager.pause(asIds(ids)))
  handle(CHANNELS.resume, (ids) => manager.resume(asIds(ids)))
  handle(CHANNELS.setLater, (ids, later) => manager.setLater(asIds(ids), asFlag(later)))
  handle(CHANNELS.retry, (ids) => manager.retry(asIds(ids)))
  handle(CHANNELS.restart, (ids) => manager.restart(asIds(ids)))
  handle(CHANNELS.remove, (ids, deleteFiles) => manager.remove(asIds(ids), asFlag(deleteFiles)))
  handle(CHANNELS.clearFinished, () => manager.clearFinished())
  handle(CHANNELS.engineStatus, () => engine.status())

  handle(CHANNELS.openFile, async (id) => {
    const row = find(asId(id))
    if (!row || row.status !== 'done') return
    // openPath answers with a message when it fails, and nothing when it works.
    const problem = await shell.openPath(fileOf(row))
    if (problem) throw new Error('Could not open the file')
  })

  handle(CHANNELS.showInFolder, async (id) => {
    const row = find(asId(id))
    if (!row) return
    // Windows shows no file that is not there, and says nothing of it: one that waits, or a video
    // before it is whole. Then there is its folder to see.
    // A file that is still loading stands in its folder of the unfinished folder.
    const folder = row.workFolder ?? row.folder
    const file = path.join(folder, row.fileName)
    if ((await deps.kindOf(file)) !== null) {
      shell.showItemInFolder(file)
      return
    }
    // Only a folder: a file would be run.
    const isThere = (await deps.kindOf(folder)) === 'folder'
    if (!isThere || (await shell.openPath(folder))) throw new Error('This folder is not there')
  })

  handle(CHANNELS.openSourcePage, async (id) => {
    const row = find(asId(id))
    const page = row ? webPageOf(row) : null
    if (page === null) return
    try {
      await shell.openExternal(page)
    } catch {
      throw new Error('Could not open the page')
    }
  })

  manager.onChanged((rows) => send(CHANNELS.changed, rows.map(forWindow)))
  engine.on((event) => {
    if (event.type === 'status') send(CHANNELS.engineChanged, event.status)
  })
}
