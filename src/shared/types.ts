export type DownloadStatus = 'queued' | 'running' | 'paused' | 'done' | 'failed'
export type Category =
  | 'video'
  | 'music'
  | 'documents'
  | 'programs'
  | 'archives'
  | 'torrents'
  | 'other'
export type EngineKind = 'aria2' | 'ytdlp'
export type EngineStatus = 'ready' | 'restarting' | 'down'

export interface DownloadRecord {
  id: number
  url: string
  fileName: string
  folder: string
  category: Category
  totalBytes: number | null
  doneBytes: number
  status: DownloadStatus
  engine: EngineKind
  engineJobId: string | null
  resumable: boolean | null
  /** ETag, else Last-Modified, from the first request. */
  validator: string | null
  /** Shown under the row, e.g. that resume is not available. */
  note: string | null
  error: string | null
  /** Request headers needed to resume. */
  headers: Record<string, string>
  queuePosition: number
  /** ISO 8601 UTC. */
  addedAt: string
  /** ISO 8601 UTC. */
  finishedAt: string | null
}

export interface DownloadRow extends DownloadRecord {
  speedBps: number
  connections: number
}

export type NewDownload = Omit<DownloadRecord, 'id' | 'queuePosition'>

/** What adding a download answers: the new row's id, or a message to show. */
export type AddResult = { ok: true; id: number } | { ok: false; message: string }

export interface Settings {
  connectionsPerDownload: number
  maxSimultaneous: number
  baseFolder: string
}

export type CategoryRules = Record<Exclude<Category, 'other'>, string[]>

/** The label shown in the window, and also the folder name on disk. */
export const CATEGORY_LABELS: Record<Category, string> = {
  video: 'Video',
  music: 'Music',
  documents: 'Documents',
  programs: 'Programs',
  archives: 'Archives',
  torrents: 'Torrents',
  other: 'Other'
}
