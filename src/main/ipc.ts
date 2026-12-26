import type { IpcMain, Shell } from 'electron'
import { win32 as path } from 'node:path'
import { CHANNELS } from '../shared/api'
import type { DownloadRow } from '../shared/types'
import type { DownloadManager } from './downloads/manager'
import type { Engine } from './engine/engine'
import type { VideoService } from './video/service'

export interface IpcDeps {
  ipcMain: Pick<IpcMain, 'handle'>
  manager: DownloadManager
  engine: Engine
  /** Turns a quality chosen from an offer into a video to add. */
  video: Pick<VideoService, 'resolve'>
  shell: Pick<Shell, 'openPath' | 'showItemInFolder' | 'openExternal'>
  /** Sends a message to the window, if there is one. */
  send(channel: string, payload: unknown): void
}

const MAX_ADDRESS_LENGTH = 8192
const MAX_IDS = 10000
const MAX_FORMAT_LENGTH = 300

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
  const { ipcMain, manager, engine, video, shell, send } = deps

  function handle(channel: string, answer: (...args: unknown[]) => unknown): void {
    ipcMain.handle(channel, async (_event, ...args: unknown[]) => answer(...args))
  }

  function find(id: number): DownloadRow | undefined {
    return manager.list().find((row) => row.id === id)
  }

  handle(CHANNELS.list, () => manager.list().map(forWindow))
  handle(CHANNELS.add, (url, later) =>
    manager.addUrl(asAddress(url), { later: later === undefined ? false : asFlag(later) })
  )
  handle(CHANNELS.addVideo, (offerId, format, later) => {
    const id = asId(offerId)
    const chosen = asFormat(format)
    const keepForLater = later === undefined ? false : asFlag(later)
    const found = video.resolve(id, chosen)
    if (!found.ok) return { ok: false, message: found.message }
    return manager.addVideo({ ...found.video, later: keepForLater })
  })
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

  handle(CHANNELS.showInFolder, (id) => {
    const row = find(asId(id))
    if (row) shell.showItemInFolder(fileOf(row))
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
