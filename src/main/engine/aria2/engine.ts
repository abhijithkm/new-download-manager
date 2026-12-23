import { existsSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { win32 as path } from 'node:path'
import type { EngineStatus } from '../../../shared/types'
import {
  controlFileFor,
  type Engine,
  type EngineEvent,
  type EngineJobSpec,
  type JobFile
} from '../engine'
import { isRefusal, reasonFor } from './errors'
import { createAria2Process } from './process'
import { connectAria2Rpc, type Aria2Rpc } from './rpc'

const POLL_MS = 1000
const RESTART_TRIES = 3
const RESTART_WAIT_MS = 2000
const MAX_CONNECTIONS = 16
const STOP_WAIT_MS = 3000
const STOP_POLL_MS = 50
const NOT_RUNNING = 'Download engine is not running'

const PROGRESS_KEYS = ['gid', 'completedLength', 'totalLength', 'downloadSpeed', 'connections']
const RESULT_KEYS = [
  'gid',
  'status',
  'completedLength',
  'totalLength',
  'files',
  'errorCode',
  'errorMessage'
]

interface Job {
  filePath: string
  /** Whether aria2 ever reported a size for this job while it ran. */
  totalKnown: boolean
}

interface Aria2Status {
  gid: string
  status?: string
  completedLength: string
  totalLength: string
  downloadSpeed?: string
  connections?: string
  errorCode?: string
  errorMessage?: string
  files?: { path: string }[]
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * aria2 acknowledges a pause or a removal at once and carries it out a moment
 * later, flushing and closing the file as it does. This waits for that, so the
 * caller can rely on the file being still, and free to delete, afterwards.
 */
async function waitUntilStopped(rpc: Aria2Rpc, gid: string): Promise<void> {
  const deadline = Date.now() + STOP_WAIT_MS
  while (Date.now() < deadline) {
    try {
      const { status } = await rpc.call<{ status: string }>('aria2.tellStatus', gid, ['status'])
      if (status !== 'active' && status !== 'waiting') return
    } catch {
      return // aria2 no longer knows the job
    }
    await sleep(STOP_POLL_MS)
  }
}

/** The Engine that drives a bundled aria2c.exe over its RPC. */
export function createAria2Engine(exePath: string): Engine & { pid(): number | null } {
  const proc = createAria2Process(exePath)
  const listeners = new Set<(e: EngineEvent) => void>()
  const jobs = new Map<string, Job>()
  let rpc: Aria2Rpc | null = null
  let state: EngineStatus = 'down'
  let pollTimer: ReturnType<typeof setInterval> | null = null
  let polling = false
  let disposed = false
  /** Bytes per second for all jobs together, or null for none. */
  let speedLimit: number | null = null

  function emit(event: EngineEvent): void {
    for (const cb of listeners) cb(event)
  }

  function setStatus(status: EngineStatus): void {
    if (state === status) return
    state = status
    emit({ type: 'status', status })
  }

  function connected(): Aria2Rpc {
    if (!rpc || state !== 'ready') throw new Error(NOT_RUNNING)
    return rpc
  }

  async function poll(): Promise<void> {
    const current = rpc
    if (!current || polling) return
    polling = true
    try {
      const active = await current.call<Aria2Status[]>('aria2.tellActive', PROGRESS_KEYS)
      for (const s of active) {
        const job = jobs.get(s.gid)
        if (!job) continue
        const total = s.totalLength === '0' ? null : Number(s.totalLength)
        if (total !== null) job.totalKnown = true
        emit({
          type: 'progress',
          jobId: s.gid,
          doneBytes: Number(s.completedLength),
          totalBytes: total,
          speedBps: Number(s.downloadSpeed ?? 0),
          connections: Number(s.connections ?? 0)
        })
      }
    } catch {
      // aria2 went away mid-call; its exit is handled by recover().
    } finally {
      polling = false
    }
  }

  /** A job finished or failed: report it and forget it. */
  async function settle(gid: string): Promise<void> {
    const current = rpc
    if (!current) return
    let s: Aria2Status
    try {
      s = await current.call<Aria2Status>('aria2.tellStatus', gid, RESULT_KEYS)
    } catch {
      return
    }
    // Looked up after the call: a job can end before start() has recorded it.
    const job = jobs.get(gid)
    if (!job) return
    jobs.delete(gid)
    current.call('aria2.removeDownloadResult', gid).catch(() => {})

    if (s.status === 'complete') {
      emit({
        type: 'progress',
        jobId: gid,
        doneBytes: Number(s.completedLength),
        totalBytes: job.totalKnown ? Number(s.totalLength) : null,
        speedBps: 0,
        connections: 0
      })
      const reported = s.files?.[0]?.path
      emit({
        type: 'done',
        jobId: gid,
        filePath: reported ? path.normalize(reported) : job.filePath,
        // A small file is done before a poll has seen its size: this is the one count there is.
        doneBytes: Number(s.completedLength)
      })
    } else {
      const code = s.errorCode ?? ''
      const message = s.errorMessage ?? ''
      emit({
        type: 'failed',
        jobId: gid,
        reason: reasonFor(code, message),
        ...(isRefusal(code, message) ? { refused: true } : {})
      })
    }
  }

  function disconnect(): void {
    if (pollTimer) clearInterval(pollTimer)
    pollTimer = null
    rpc?.close()
    rpc = null
  }

  async function applySpeedLimit(target: Aria2Rpc): Promise<void> {
    await target.call('aria2.changeGlobalOption', {
      'max-overall-download-limit': speedLimit === null ? '0' : String(speedLimit)
    })
  }

  async function connect(): Promise<void> {
    const endpoint = await proc.start()
    try {
      rpc = await connectAria2Rpc(endpoint)
      // A fresh aria2 knows no limit. It gets one before any job can start.
      await applySpeedLimit(rpc)
    } catch (err) {
      rpc?.close()
      rpc = null
      await proc.stop()
      throw err
    }
    rpc.onNotification((method, gid) => {
      if (method === 'aria2.onDownloadComplete' || method === 'aria2.onDownloadError') {
        void settle(gid)
      }
    })
    pollTimer = setInterval(() => void poll(), POLL_MS)
  }

  async function recover(): Promise<void> {
    disconnect()
    jobs.clear()
    setStatus('restarting')
    for (let attempt = 1; attempt <= RESTART_TRIES; attempt++) {
      if (disposed) return
      try {
        await connect()
        setStatus('ready')
        emit({ type: 'restarted' })
        return
      } catch {
        if (attempt < RESTART_TRIES) await sleep(RESTART_WAIT_MS)
      }
    }
    setStatus('down')
  }

  proc.onExit((unexpected) => {
    if (unexpected && !disposed) void recover()
  })

  return {
    kind: 'aria2',

    async init() {
      try {
        await connect()
        setStatus('ready')
      } catch {
        state = 'down'
        emit({ type: 'status', status: 'down' })
      }
    },

    status: () => state,

    async start(spec: EngineJobSpec) {
      const connections = String(
        Math.min(MAX_CONNECTIONS, Math.max(1, Math.round(spec.connections)))
      )
      const gid = await connected().call<string>('aria2.addUri', [spec.url], {
        dir: spec.folder,
        out: spec.fileName,
        split: connections,
        'max-connection-per-server': connections,
        continue: spec.continuePartial ? 'true' : 'false',
        header: Object.entries(spec.headers).map(([name, value]) => `${name}: ${value}`)
      })
      jobs.set(gid, { filePath: path.join(spec.folder, spec.fileName), totalKnown: false })
      return gid
    },

    has: (jobId) => jobs.has(jobId),

    async pause(jobId) {
      const current = connected()
      await current.call('aria2.forcePause', jobId)
      await waitUntilStopped(current, jobId)
    },

    async resume(jobId) {
      await connected().call('aria2.unpause', jobId)
    },

    async cancel(jobId) {
      if (!jobs.delete(jobId)) return
      const current = rpc
      if (!current) return
      try {
        await current.call('aria2.forceRemove', jobId)
        await waitUntilStopped(current, jobId)
        current.call('aria2.removeDownloadResult', jobId).catch(() => {})
      } catch {
        // Already finished or gone; there is nothing left to stop.
      }
    },

    async setSpeedLimit(bytesPerSecond) {
      speedLimit = bytesPerSecond === null ? null : Math.max(1, Math.round(bytesPerSecond))
      // While aria2 is not up there is nothing to tell; connect() applies it.
      if (rpc && state === 'ready') await applySpeedLimit(rpc)
    },

    // aria2 carries on with a partial file only beside its control file.
    hasLeftovers: (file: JobFile) =>
      existsSync(controlFileFor(path.join(file.folder, file.fileName))),

    async discard(file: JobFile) {
      await rm(controlFileFor(path.join(file.folder, file.fileName)), { force: true })
    },

    on(cb) {
      listeners.add(cb)
      return () => void listeners.delete(cb)
    },

    async dispose() {
      disposed = true
      disconnect()
      await proc.stop()
      jobs.clear()
      state = 'down'
    },

    pid: () => proc.pid()
  }
}
