import type { SiteCookie } from '../../shared/capture'
import type { EngineKind, EngineStatus } from '../../shared/types'

export interface EngineJobSpec {
  url: string
  folder: string
  fileName: string
  connections: number
  headers: Record<string, string>
  /**
   * true: the file under this name is this download's own partial file,
   * carry on with it. false: start from zero, and fail rather than touch a
   * file that is already there.
   */
  continuePartial: boolean
  /** The chosen quality of a video, in the engine's own words; null for a plain file. */
  videoFormat: string | null
  /** A browser's login, for the video engine. Other engines take no notice of it. */
  cookies?: SiteCookie[]
}

/** The file a job writes. */
export interface JobFile {
  folder: string
  fileName: string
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
  /**
   * doneBytes: how many bytes the finished file holds, when the engine can tell.
   * totalBytes: the finished file's size, when it is not what was counted on the way.
   */
  | { type: 'done'; jobId: string; filePath: string; doneBytes?: number; totalBytes?: number }
  /** refused: the server answered, but not with the file. */
  | { type: 'failed'; jobId: string; reason: string; refused?: boolean }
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
  /** Returns the jobId. Continues a partial file only if the spec says so. */
  start(spec: EngineJobSpec): Promise<string>
  has(jobId: string): boolean
  pause(jobId: string): Promise<void>
  resume(jobId: string): Promise<void>
  /** Stops the job. Leaves its files on disk. */
  cancel(jobId: string): Promise<void>
  /**
   * Bytes per second for all jobs together; null for no limit. Holds from
   * now on, also across a restart of the engine.
   */
  setSpeedLimit(bytesPerSecond: number | null): Promise<void>
  /** Whether an unfinished job for this file left something on disk to carry on from. */
  hasLeftovers(file: JobFile): boolean
  /** Removes what an unfinished job for this file keeps beside the file itself. Never the file. */
  discard(file: JobFile): Promise<void>
  on(cb: (e: EngineEvent) => void): () => void
  dispose(): Promise<void>
}

/** The file an engine keeps next to a partial download to resume it. */
export function controlFileFor(filePath: string): string {
  return filePath + '.aria2'
}
