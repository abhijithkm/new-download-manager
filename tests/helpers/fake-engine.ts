import { win32 as path } from 'node:path'
import type { Engine, EngineEvent, EngineJobSpec, JobDetails } from '../../src/main/engine/engine'
import type { EngineKind, EngineStatus } from '../../src/shared/types'

export type FakeEngine = Engine & {
  /** Sends an event to listeners, as a real engine would. */
  emit(e: EngineEvent): void
  /** Every spec passed to start(), in order. */
  started: EngineJobSpec[]
  /** 'start:job-1', 'pause:job-1', 'limit:65536', 'limit:off', 'discard:<path>' and so on, in order. */
  calls: string[]
  /** Full paths of files an unfinished job left something on disk for. */
  leftovers: Set<string>
  /** The jobs it knows, each with whether it runs. */
  jobs: Map<string, 'runs' | 'paused'>
  /** What it answers about a job, by the job's id. */
  told: Map<string, JobDetails>
  /** Ends by itself, as aria2 can: every job is forgotten. */
  crash(): void
  /** Is there again after a crash, and says so in the order the real engine does. */
  comeBack(): void
}

/** An in-memory Engine. Jobs are named job-1, job-2, … and never finish by themselves. */
export function createFakeEngine(kind: EngineKind = 'aria2'): FakeEngine {
  const listeners = new Set<(e: EngineEvent) => void>()
  const jobs: FakeEngine['jobs'] = new Map()
  const told: FakeEngine['told'] = new Map()
  const started: EngineJobSpec[] = []
  const calls: string[] = []
  const leftovers = new Set<string>()
  let status: EngineStatus = 'ready'
  let next = 1

  function emit(e: EngineEvent): void {
    if (e.type === 'status') status = e.status
    if (e.type === 'done' || e.type === 'failed') jobs.delete(e.jobId)
    if (e.type === 'restarted') jobs.clear()
    for (const cb of listeners) cb(e)
  }

  return {
    kind,
    started,
    calls,
    leftovers,
    jobs,
    told,
    async init() {
      // Nothing to start: the fake is ready from the first moment.
    },
    status: () => status,
    async start(spec) {
      const id = `job-${next++}`
      started.push(spec)
      jobs.set(id, 'runs')
      calls.push(`start:${id}`)
      return id
    },
    has: (jobId) => jobs.has(jobId),
    details: async (jobId) => (jobs.has(jobId) ? (told.get(jobId) ?? null) : null),
    async pause(jobId) {
      calls.push(`pause:${jobId}`)
      if (jobs.has(jobId)) jobs.set(jobId, 'paused')
    },
    async resume(jobId) {
      calls.push(`resume:${jobId}`)
      if (jobs.has(jobId)) jobs.set(jobId, 'runs')
    },
    async cancel(jobId) {
      calls.push(`cancel:${jobId}`)
      jobs.delete(jobId)
    },
    async setSpeedLimit(bytesPerSecond) {
      calls.push(bytesPerSecond === null ? 'limit:off' : `limit:${bytesPerSecond}`)
    },
    hasLeftovers: (file) => leftovers.has(path.join(file.folder, file.fileName)),
    async discard(file) {
      const full = path.join(file.folder, file.fileName)
      calls.push(`discard:${full}`)
      leftovers.delete(full)
    },
    on(cb) {
      listeners.add(cb)
      return () => void listeners.delete(cb)
    },
    async dispose() {
      // Nothing to stop.
    },
    emit,
    crash() {
      jobs.clear()
      emit({ type: 'status', status: 'restarting' })
    },
    comeBack() {
      emit({ type: 'status', status: 'ready' })
      emit({ type: 'restarted' })
    }
  }
}
