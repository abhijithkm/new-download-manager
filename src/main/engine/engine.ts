import type { SiteCookie } from '../../shared/capture'
import type { EngineKind, EngineStatus, PeerDetails, ServerDetails } from '../../shared/types'

/** What an engine needs to run a torrent. */
export interface TorrentJob {
  /** The kept torrent file. */
  file: string
  /** The torrent's hash as the app read it: 40 small hex characters. */
  hash: string
  /** One file: it is written as folder\fileName. Several: folder\fileName is their folder. */
  single: boolean
  /** aria2's words for the chosen files: "1-3,7". */
  select: string
  /**
   * Where every file of the torrent goes, in the torrent's order: full paths at or inside
   * folder\fileName.
   */
  places: string[]
  /** What the chosen files hold together. Progress is counted in these bytes. */
  bytes: number
}

/**
 * The job itself is at fault: started again, it would end the same way. Its message is for
 * the owner.
 */
export class JobRefused extends Error {}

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
  /** Set for a torrent. url is then not asked for. */
  torrent?: TorrentJob
}

/** The file a job writes. For a torrent of several files, their folder. */
export interface JobFile {
  folder: string
  fileName: string
  /**
   * The torrent's hash, as in TorrentJob, when it is a torrent. Only then does an engine look
   * into a folder of this name, and by the hash it knows what in there is this torrent's:
   * another download may keep something in that folder too.
   */
  torrentHash?: string | null
}

export type EngineEvent =
  | {
      type: 'progress'
      jobId: string
      doneBytes: number
      /** null while the size is not known. */
      totalBytes: number | null
      speedBps: number
      /** For a torrent the peers it is connected to. */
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

/** What an engine knows of a job at one moment. */
export interface JobDetails {
  /** Whether it still looks through what is on the disk. Until then nobody knows what is there. */
  checking: boolean
  /**
   * What is there, piece by piece: the first piece is the highest bit of the first byte. null
   * while the size is not known, and while it is checking.
   */
  pieces: { bits: Uint8Array; count: number; bytes: number } | null
  /** What went out to peers so far, and now. null: it is no torrent. */
  sent: { bytes: number; bps: number } | null
  /** null: it is no torrent. */
  peers: PeerDetails[] | null
  /** null: it is not loaded from servers. */
  servers: ServerDetails[] | null
}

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
  /**
   * Returns the jobId. Continues a partial file only if the spec says so. Rejects with a
   * JobRefused when the job itself is at fault. A torrent's start that dispose() cuts off is
   * never answered.
   */
  start(spec: EngineJobSpec): Promise<string>
  has(jobId: string): boolean
  /** Never rejects. null: the engine knows no such job, or can tell nothing about it. */
  details(jobId: string): Promise<JobDetails | null>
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
  /**
   * Removes what an unfinished job for this file keeps to carry on from, beside the file or,
   * for a torrent of several files, in their folder. Never what was downloaded, nor what
   * another download keeps in that folder.
   */
  discard(file: JobFile): Promise<void>
  on(cb: (e: EngineEvent) => void): () => void
  dispose(): Promise<void>
}

/** The file an engine keeps next to a partial download to resume it. */
export function controlFileFor(filePath: string): string {
  return filePath + '.aria2'
}
