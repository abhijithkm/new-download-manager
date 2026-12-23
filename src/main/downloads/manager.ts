import { win32 as path } from 'node:path'
import type { AddResult, DownloadRecord, DownloadRow, EngineStatus } from '../../shared/types'
import { controlFileFor, type Engine, type EngineEvent } from '../engine/engine'
import { categoryFor, folderFor } from '../files/categories'
import { cleanFileName, uniquePath } from '../files/names'
import type { probeUrl } from '../net/probe'
import type { Store } from '../store/store'

export type { AddResult }

export interface ManagerDeps {
  store: Store
  engine: Engine
  probe: typeof probeUrl
  files: {
    exists(p: string): boolean
    remove(p: string): Promise<void>
    mkdir(p: string): Promise<void>
  }
  now: () => Date
  /** Whether the schedule's window is open right now. Without it, never. */
  scheduleOpen?: () => boolean
}

export interface DownloadManager {
  /** Call once after launch. */
  start(): Promise<void>
  list(): DownloadRow[]
  /** later: mark it "Download later"; it then waits unless the schedule's window is open. */
  addUrl(url: string, options?: { later?: boolean }): Promise<AddResult>
  pause(ids: number[]): Promise<void>
  /** Paused rows. Started by hand, so a "Download later" mark comes off. */
  resume(ids: number[]): Promise<void>
  /**
   * Sets or takes off the "Download later" mark on unfinished rows. A newly
   * marked row waits while the window is closed and runs while it is open.
   */
  setLater(ids: number[], later: boolean): Promise<void>
  /** The schedule's start time: marked rows that wait go into the queue. */
  startLater(): Promise<void>
  /** The schedule's stop time: marked rows that run or wait in the queue are paused. */
  pauseLater(): Promise<void>
  /** Call after "downloads at the same time" changed, so waiting rows can start. */
  settingsChanged(): void
  /** Failed rows; keeps the partial file. */
  retry(ids: number[]): Promise<void>
  /** Any row; deletes the partial file and starts from zero. */
  restart(ids: number[]): Promise<void>
  remove(ids: number[], deleteFiles: boolean): Promise<void>
  clearFinished(): number
  onChanged(cb: (rows: DownloadRow[]) => void): () => void
}

const REFUSED = 'Enter a web address that starts with http, https or ftp'
const NO_RESUME_NOTE = 'Resume not available for this server'
const CHANGED_NOTE = 'File changed on server, restarted from zero'
const ACCEPTED_SCHEMES = new Set(['http:', 'https:', 'ftp:'])
const PROGRESS_SAVE_MS = 5000
const PROGRESS_NOTICE_MS = 500
const STOPPED = { speedBps: 0, connections: 0 }

type RecordPatch = Partial<Omit<DownloadRecord, 'id'>>
type LivePatch = Partial<Pick<DownloadRow, 'speedBps' | 'connections'>>

function messageOf(err: unknown): string {
  return err instanceof Error && err.message ? err.message : 'Download failed'
}

function fullPath(row: DownloadRow): string {
  return path.join(row.folder, row.fileName)
}

function nameFromAddress(url: URL): string {
  const segment = url.pathname.split('/').pop() ?? ''
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

/**
 * Owns the list of downloads and the queue. Status changes are applied at
 * once; the engine and file work behind them runs one step at a time per
 * row, in the order it was asked for.
 */
export function createDownloadManager(deps: ManagerDeps): DownloadManager {
  const { store, engine, probe, files, now } = deps
  const scheduleOpen = deps.scheduleOpen ?? ((): boolean => false)
  const rows = new Map<number, DownloadRow>()
  const removing = new Set<number>()
  const work = new Map<number, Promise<void>>()
  const progressSavedAt = new Map<number, number>()
  /** Rows with a launch waiting its turn. A row never has two. */
  const launching = new Set<number>()
  const listeners = new Set<(rows: DownloadRow[]) => void>()
  let engineStatus: EngineStatus = engine.status()
  /** Nothing is started before start() has put the stored rows in order. */
  let started = false
  let changed = false
  let progressTimer: ReturnType<typeof setTimeout> | null = null

  for (const record of store.listDownloads()) rows.set(record.id, { ...record, ...STOPPED })

  // ---- state ---------------------------------------------------------------

  function visible(): DownloadRow[] {
    return [...rows.values()]
      .filter((row) => !removing.has(row.id))
      .sort((a, b) => a.queuePosition - b.queuePosition)
  }

  function list(): DownloadRow[] {
    return visible().map((row) => ({ ...row, headers: { ...row.headers } }))
  }

  /** Changes a row in memory and in the store without telling listeners. */
  function saveQuietly(row: DownloadRow, patch: RecordPatch, live: LivePatch = {}): void {
    Object.assign(row, patch, live)
    store.updateDownload(row.id, patch)
  }

  function save(row: DownloadRow, patch: RecordPatch, live: LivePatch = {}): void {
    saveQuietly(row, patch, live)
    changed = true
  }

  function tellListeners(): void {
    if (progressTimer) clearTimeout(progressTimer)
    progressTimer = null
    changed = false
    const snapshot = list()
    for (const cb of listeners) cb(snapshot)
  }

  /** Tells listeners now, if anything they can see has changed. */
  function announce(): void {
    if (changed) tellListeners()
  }

  function announceProgressSoon(): void {
    if (progressTimer) return
    progressTimer = setTimeout(tellListeners, PROGRESS_NOTICE_MS)
    progressTimer.unref?.()
  }

  // ---- one step at a time per row -------------------------------------------

  function enqueue(id: number, task: () => Promise<void>): void {
    const next = (work.get(id) ?? Promise.resolve()).then(task).catch(() => {})
    work.set(id, next)
  }

  /** Resolves once the named rows have no work left, including work added meanwhile. */
  async function idle(ids: number[]): Promise<void> {
    for (;;) {
      const pending = ids.map((id) => work.get(id))
      await Promise.all(pending)
      if (ids.every((id, i) => work.get(id) === pending[i])) return
    }
  }

  // ---- starting ---------------------------------------------------------------

  function pump(): void {
    if (!started || engineStatus !== 'ready') return
    const max = store.getSetting('maxSimultaneous')
    const ordered = visible()
    let running = ordered.filter((row) => row.status === 'running').length
    for (const row of ordered) {
      if (running >= max) break
      if (row.status !== 'queued') continue
      save(row, { status: 'running' })
      running++
      const id = row.id
      if (launching.has(id)) continue
      launching.add(id)
      enqueue(id, () => launch(id))
    }
  }

  async function discardPartial(row: DownloadRow): Promise<void> {
    if (row.engineJobId && engine.has(row.engineJobId)) await engine.cancel(row.engineJobId)
    const full = fullPath(row)
    await files.remove(full)
    await files.remove(controlFileFor(full))
    saveQuietly(row, { engineJobId: null })
  }

  /** A partial file is only worth continuing if the server still has the same file. */
  async function startOverIfChanged(row: DownloadRow): Promise<void> {
    const again = await probe(row.url, row.headers)
    if (!again.ok) return
    const sizeDiffers =
      again.totalBytes !== null && row.totalBytes !== null && again.totalBytes !== row.totalBytes
    if (again.validator === row.validator && !sizeDiffers) return
    await discardPartial(row)
    save(row, {
      doneBytes: 0,
      totalBytes: again.totalBytes,
      validator: again.validator,
      resumable: again.resumable,
      note: CHANGED_NOTE
    })
  }

  async function launch(id: number): Promise<void> {
    launching.delete(id)
    const row = rows.get(id)
    if (!row || removing.has(id) || row.status !== 'running') return
    try {
      if (row.resumable === false && row.doneBytes > 0) {
        // This server cannot carry on with a file: what is there is no use.
        await discardPartial(row)
        save(row, { doneBytes: 0 })
        if (removing.has(id) || row.status !== 'running') return
      } else if (row.doneBytes > 0 && row.validator) {
        await startOverIfChanged(row)
        if (removing.has(id) || row.status !== 'running') return
      }
      if (row.engineJobId && engine.has(row.engineJobId)) {
        await engine.resume(row.engineJobId)
      } else {
        const continuePartial = row.doneBytes > 0 || files.exists(controlFileFor(fullPath(row)))
        if (!continuePartial && files.exists(fullPath(row))) {
          // A file that is not this download's own is under its name now. It stays as it is.
          save(row, { fileName: path.basename(uniquePath(row.folder, row.fileName, isTaken)) })
        }
        await files.mkdir(row.folder)
        const jobId = await engine.start({
          url: row.url,
          folder: row.folder,
          fileName: row.fileName,
          connections: store.getSetting('connectionsPerDownload'),
          headers: row.headers,
          continuePartial
        })
        saveQuietly(row, { engineJobId: jobId })
      }
    } catch (err) {
      if (row.status === 'running') {
        if (engineStatus === 'ready') {
          save(row, { status: 'failed', error: messageOf(err), engineJobId: null }, STOPPED)
          pump()
        } else {
          // The engine went away, not the download: wait for it to come back.
          save(row, { status: 'queued', engineJobId: null }, STOPPED)
        }
      }
    } finally {
      announce()
    }
  }

  // ---- engine events ----------------------------------------------------------

  function rowForJob(jobId: string): DownloadRow | undefined {
    for (const row of rows.values()) {
      if (row.engineJobId === jobId && !removing.has(row.id)) return row
    }
    return undefined
  }

  function onEngineEvent(e: EngineEvent): void {
    switch (e.type) {
      case 'progress': {
        const row = rowForJob(e.jobId)
        if (!row || row.status !== 'running') return
        Object.assign(row, {
          doneBytes: e.doneBytes,
          totalBytes: e.totalBytes ?? row.totalBytes,
          speedBps: e.speedBps,
          connections: e.connections
        })
        const at = now().getTime()
        if (at - (progressSavedAt.get(row.id) ?? -Infinity) >= PROGRESS_SAVE_MS) {
          progressSavedAt.set(row.id, at)
          store.updateDownload(row.id, { doneBytes: row.doneBytes, totalBytes: row.totalBytes })
        }
        announceProgressSoon()
        return
      }
      case 'done': {
        const row = rowForJob(e.jobId)
        if (!row) return
        save(
          row,
          {
            status: 'done',
            doneBytes: row.totalBytes ?? row.doneBytes,
            totalBytes: row.totalBytes,
            finishedAt: now().toISOString(),
            error: null,
            engineJobId: null
          },
          STOPPED
        )
        break
      }
      case 'failed': {
        const row = rowForJob(e.jobId)
        if (!row) return
        save(
          row,
          { status: 'failed', error: e.reason, doneBytes: row.doneBytes, engineJobId: null },
          STOPPED
        )
        break
      }
      case 'restarted': {
        // The engine has forgotten its jobs. Rows being started right now have no job yet.
        for (const row of rows.values()) {
          if (!row.engineJobId || engine.has(row.engineJobId)) continue
          if (row.status === 'running') save(row, { status: 'queued', engineJobId: null }, STOPPED)
          else saveQuietly(row, { engineJobId: null })
        }
        break
      }
      case 'status': {
        engineStatus = e.status
        if (e.status !== 'ready') {
          for (const row of rows.values()) {
            if (row.status !== 'running') continue
            if (e.status === 'down') save(row, { status: 'queued', engineJobId: null }, STOPPED)
            else if (row.speedBps !== 0 || row.connections !== 0) {
              Object.assign(row, STOPPED)
              changed = true
            }
          }
        }
        break
      }
    }
    pump()
    announce()
  }

  engine.on(onEngineEvent)

  // ---- what the window asks for -------------------------------------------------

  function selected(ids: number[]): DownloadRow[] {
    return ids
      .map((id) => rows.get(id))
      .filter((row): row is DownloadRow => row !== undefined && !removing.has(row.id))
  }

  async function finish(ids: number[]): Promise<void> {
    pump()
    announce()
    await idle(ids)
    announce()
  }

  /** Stops a row that runs or waits in the queue. The engine work behind it takes its turn. */
  function pauseRow(row: DownloadRow): void {
    if (row.status === 'queued') {
      save(row, { status: 'paused' })
    } else if (row.status === 'running') {
      save(row, { status: 'paused', doneBytes: row.doneBytes }, STOPPED)
      enqueue(row.id, async () => {
        if (!row.engineJobId || !engine.has(row.engineJobId)) return
        await engine.pause(row.engineJobId)
      })
    }
  }

  function isTaken(candidate: string): boolean {
    if (files.exists(candidate)) return true
    const wanted = candidate.toLowerCase()
    for (const row of rows.values()) {
      if (fullPath(row).toLowerCase() === wanted) return true
    }
    return false
  }

  return {
    async start() {
      engineStatus = engine.status()
      // Nothing is running in a freshly started engine, whatever the store says.
      const open = scheduleOpen()
      for (const row of rows.values()) {
        const wasActive = row.status === 'running' || row.status === 'queued'
        if (row.later && wasActive && !open) {
          // Its window closed while the app was not running.
          save(row, { status: 'paused', engineJobId: null })
        } else if (row.status === 'running') {
          save(row, { status: 'queued', engineJobId: null })
        } else if (row.engineJobId) {
          saveQuietly(row, { engineJobId: null })
        }
      }
      started = true
      await finish([...rows.keys()])
    },

    list,

    async addUrl(text, options = {}) {
      const later = options.later === true
      let url: URL
      try {
        url = new URL(text.trim())
      } catch {
        return { ok: false, message: REFUSED }
      }
      if (!ACCEPTED_SCHEMES.has(url.protocol)) return { ok: false, message: REFUSED }

      let fileName: string
      let totalBytes: number | null = null
      let resumable: boolean | null = null
      let validator: string | null = null
      if (url.protocol === 'ftp:') {
        fileName = cleanFileName(nameFromAddress(url))
      } else {
        const first = await probe(url.href, {})
        if (!first.ok) return { ok: false, message: first.reason }
        ;({ fileName, totalBytes, resumable, validator } = first)
      }

      const category = categoryFor(fileName, store.getSetting('categoryRules'))
      const folder = folderFor(category, {
        baseFolder: store.getSetting('baseFolder'),
        categoryFolders: store.getSetting('categoryFolders')
      })
      let target: string
      try {
        target = uniquePath(folder, fileName, isTaken)
      } catch {
        return { ok: false, message: 'That file name cannot be used' }
      }

      const record = store.insertDownload({
        url: url.href,
        fileName: path.basename(target),
        folder,
        category,
        totalBytes,
        doneBytes: 0,
        status: later && !scheduleOpen() ? 'paused' : 'queued',
        engine: 'aria2',
        engineJobId: null,
        resumable,
        validator,
        note: resumable === false ? NO_RESUME_NOTE : null,
        error: null,
        headers: {},
        later,
        addedAt: now().toISOString(),
        finishedAt: null
      })
      rows.set(record.id, { ...record, ...STOPPED })
      changed = true
      await finish([record.id])
      return { ok: true, id: record.id }
    },

    async pause(ids) {
      for (const row of selected(ids)) pauseRow(row)
      await finish(ids)
    },

    async resume(ids) {
      for (const row of selected(ids)) {
        if (row.status === 'paused') save(row, { status: 'queued', later: false })
      }
      await finish(ids)
    },

    async setLater(ids, later) {
      for (const row of selected(ids)) {
        if (row.status === 'done' || row.later === later) continue
        save(row, { later })
        if (!later) continue
        if (scheduleOpen()) {
          // The window is open: a marked row that stands still starts now.
          if (row.status === 'paused') save(row, { status: 'queued' })
          else if (row.status === 'failed') save(row, { status: 'queued', error: null })
        } else if (row.status === 'failed') {
          save(row, { status: 'paused', error: null })
        } else {
          pauseRow(row)
        }
      }
      await finish(ids)
    },

    async startLater() {
      const ids: number[] = []
      for (const row of visible()) {
        if (!row.later || row.status !== 'paused') continue
        save(row, { status: 'queued' })
        ids.push(row.id)
      }
      await finish(ids)
    },

    async pauseLater() {
      const ids: number[] = []
      for (const row of visible()) {
        if (!row.later || (row.status !== 'running' && row.status !== 'queued')) continue
        pauseRow(row)
        ids.push(row.id)
      }
      await finish(ids)
    },

    settingsChanged() {
      pump()
      announce()
    },

    async retry(ids) {
      for (const row of selected(ids)) {
        // Started by hand, like a resume: the "Download later" mark comes off.
        if (row.status === 'failed') save(row, { status: 'queued', error: null, later: false })
      }
      await finish(ids)
    },

    async restart(ids) {
      for (const row of selected(ids)) {
        save(
          row,
          {
            status: 'queued',
            error: null,
            finishedAt: null,
            note: row.resumable === false ? NO_RESUME_NOTE : null
          },
          STOPPED
        )
        enqueue(row.id, async () => {
          if (removing.has(row.id)) return
          try {
            await discardPartial(row)
            save(row, { doneBytes: 0 })
            // The download may have ended while this waited its turn. Its file is gone now.
            if (row.status === 'done' || row.status === 'failed') {
              save(row, { status: 'queued', error: null, finishedAt: null })
            }
          } catch (err) {
            save(row, { status: 'failed', error: messageOf(err) })
          } finally {
            pump()
            announce()
          }
        })
      }
      await finish(ids)
    },

    async remove(ids, deleteFiles) {
      const failures: string[] = []
      for (const row of selected(ids)) {
        const id = row.id
        removing.add(id)
        changed = true
        enqueue(id, async () => {
          try {
            if (row.engineJobId && engine.has(row.engineJobId)) await engine.cancel(row.engineJobId)
            if (deleteFiles) {
              const full = fullPath(row)
              await files.remove(full)
              await files.remove(controlFileFor(full))
            }
          } catch {
            failures.push(row.fileName)
          } finally {
            // The row goes even if its file could not be deleted.
            store.deleteDownloads([id])
            rows.delete(id)
            removing.delete(id)
            progressSavedAt.delete(id)
          }
        })
      }
      await finish(ids)
      for (const id of ids) if (!rows.has(id)) work.delete(id)
      if (failures.length > 0) throw new Error(`Could not delete ${failures.join(', ')}`)
    },

    clearFinished() {
      const cleared = store.deleteFinished()
      for (const row of [...rows.values()]) {
        if (row.status === 'done' && !removing.has(row.id)) {
          rows.delete(row.id)
          work.delete(row.id)
          changed = true
        }
      }
      announce()
      return cleared
    },

    onChanged(cb) {
      listeners.add(cb)
      return () => void listeners.delete(cb)
    }
  }
}
