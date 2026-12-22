import type { EngineKind, EngineStatus } from '../../shared/types'

export interface EngineJobSpec {
  url: string
  folder: string
  fileName: string
  connections: number
  headers: Record<string, string>
}

export type EngineEvent =
  | {
      type: 'progress'
      jobId: string
      doneBytes: number
      /** null while the size is not known. */
      totalBytes: number | null
      speedBps: number
      connections: number
    }
  | { type: 'done'; jobId: string; filePath: string }
  | { type: 'failed'; jobId: string; reason: string }
  | { type: 'status'; status: EngineStatus }
  /** The engine came back after a crash. Every earlier jobId is now dead. */
  | { type: 'restarted' }

/**
 * What the app needs from a download engine. Nothing above this interface
 * knows which engine runs a job.
 */
export interface Engine {
  readonly kind: EngineKind
  /** Never rejects; reports through a 'status' event. */
  init(): Promise<void>
  /** 'down' until init succeeds. */
  status(): EngineStatus
  /** Returns the jobId. Continues a partial file if one is there. */
  start(spec: EngineJobSpec): Promise<string>
  has(jobId: string): boolean
  pause(jobId: string): Promise<void>
  resume(jobId: string): Promise<void>
  /** Stops the job. Leaves its files on disk. */
  cancel(jobId: string): Promise<void>
  on(cb: (e: EngineEvent) => void): () => void
  dispose(): Promise<void>
}

/** The file an engine keeps next to a partial download to resume it. */
export function controlFileFor(filePath: string): string {
  return filePath + '.aria2'
}
