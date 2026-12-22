import type { Engine, EngineEvent, EngineJobSpec } from '../../src/main/engine/engine'
import type { EngineStatus } from '../../src/shared/types'

export type FakeEngine = Engine & {
  /** Sends an event to listeners, as a real engine would. */
  emit(e: EngineEvent): void
  /** Every spec passed to start(), in order. */
  started: EngineJobSpec[]
  /** 'start:job-1', 'pause:job-1', 'limit:65536', 'limit:off' and so on, in order. */
  calls: string[]
}

/** An in-memory Engine. Jobs are named job-1, job-2, … and never finish by themselves. */
export function createFakeEngine(): FakeEngine {
  const listeners = new Set<(e: EngineEvent) => void>()
  const live = new Set<string>()
  const started: EngineJobSpec[] = []
  const calls: string[] = []
  let status: EngineStatus = 'ready'
  let next = 1

  return {
    kind: 'aria2',
    started,
    calls,
    async init() {
      // Nothing to start: the fake is ready from the first moment.
    },
    status: () => status,
    async start(spec) {
      const id = `job-${next++}`
      started.push(spec)
      live.add(id)
      calls.push(`start:${id}`)
      return id
    },
    has: (jobId) => live.has(jobId),
    async pause(jobId) {
      calls.push(`pause:${jobId}`)
    },
    async resume(jobId) {
      calls.push(`resume:${jobId}`)
    },
    async cancel(jobId) {
      calls.push(`cancel:${jobId}`)
      live.delete(jobId)
    },
    async setSpeedLimit(bytesPerSecond) {
      calls.push(bytesPerSecond === null ? 'limit:off' : `limit:${bytesPerSecond}`)
    },
    on(cb) {
      listeners.add(cb)
      return () => void listeners.delete(cb)
    },
    async dispose() {
      // Nothing to stop.
    },
    emit(e) {
      if (e.type === 'status') status = e.status
      if (e.type === 'done' || e.type === 'failed') live.delete(e.jobId)
      if (e.type === 'restarted') live.clear()
      for (const cb of listeners) cb(e)
    }
  }
}
