import type { LinkedBrowser } from './capture'

export type DownloadStatus = 'queued' | 'running' | 'paused' | 'done' | 'failed'
export type Category =
  'video' | 'music' | 'documents' | 'programs' | 'archives' | 'torrents' | 'other'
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
  /** Marked "Download later": the schedule starts and pauses it. */
  later: boolean
  /**
   * The web page a browser was on when it handed this download over. Null when added by
   * hand, and when the browser knew no page.
   */
  sourcePage: string | null
  /**
   * A browser handed this download over: it is one certain file, and stops with "Link
   * expired" when its address gives another. False when added by hand.
   */
  captured: boolean
  /** The type the server named in its first answer, in small letters. Null when it named none. */
  mimeType: string | null
  /** The video engine's own words for the quality asked for. Null for a download that is not a video. */
  videoFormat: string | null
  /** The torrent this row downloads: 40 small hex characters. Null for every other download. */
  torrentHash: string | null
  /** aria2's words for the files chosen from it, "1-3,7". It stays in the main process. */
  torrentFiles: string | null
  /**
   * Whether a job was ever started for this torrent: what stands at its place is then its
   * own. False for every other download.
   */
  torrentStarted: boolean
  /**
   * The folder of its own in the unfinished folder where this download is written while it
   * loads. Null: the file is written at its place, as a download of an earlier version was, and
   * as every finished one is.
   */
  workFolder: string | null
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

/** One of the computers a torrent is loaded from. */
export interface PeerDetails {
  address: string
  /** The program it runs, "qBittorrent 5.1.1". null when that is not known. */
  program: string | null
  /** How much of the torrent it has, 0 to 100. */
  has: number
  /** What it gives. */
  downBps: number
  /** What it gets. */
  upBps: number
}

/** A server a web download is loaded from. */
export interface ServerDetails {
  host: string
  connections: number
  speedBps: number
}

/** What the window shows of one download beside its row. */
export interface DownloadDetails {
  /** Whether the engine still looks through what is on the disk. That can take minutes. */
  checking: boolean
  /**
   * null: the engine cannot tell. The download has no job there, its size is unknown, or it is
   * being checked.
   */
  pieces: {
    have: number
    total: number
    /** The size of one. */
    bytes: number
    /** From the first piece to the last in at most 528 squares: how full each is, 0 to 100. */
    map: number[]
  } | null
  /** What went out to peers so far, and now. null: no torrent, or no job. */
  sent: { bytes: number; bps: number } | null
  /** The files chosen from a torrent. null: no torrent, or its torrent file is missing. */
  files:
    | {
        path: string
        bytes: number
        /** null while that is not known. */
        doneBytes: number | null
      }[]
    | null
  /** Who it is connected to, who gives most first. null: no torrent, or no job. */
  peers: PeerDetails[] | null
  /** null: not loaded from servers, or no job. */
  servers: ServerDetails[] | null
}

export type NewDownload = Omit<DownloadRecord, 'id' | 'queuePosition'>

/** The qualities a video can be asked for, best first. */
export type VideoQuality = 'best' | '2160p' | '1440p' | '1080p' | '720p' | '480p' | '360p'
export const VIDEO_QUALITIES: VideoQuality[] = [
  'best',
  '2160p',
  '1440p',
  '1080p',
  '720p',
  '480p',
  '360p'
]

/** One quality a video can be had in. */
export interface VideoChoice {
  /** The video engine's own words for it. Sent back unchanged to ask for it. */
  format: string
  /** "1080p", "720p60", or "Original" when the height is not known. */
  label: string
  height: number | null
  /** null when the site does not say. */
  totalBytes: number | null
  /** true when totalBytes is the site's estimate. */
  approximate: boolean
}

/** What an address offers, as the Add dialog shows it. */
export interface VideoOffer {
  id: number
  title: string
  choices: VideoChoice[]
  /** Index of the choice chosen first. */
  preferred: number
}

/** A torrent's files, as the Add dialog shows them. */
export interface TorrentOffer {
  id: number
  name: string
  /** Without the fillers. */
  files: {
    /** Its number in the torrent; 1 is the first file. */
    n: number
    /** "Season 1/e01.mkv" */
    path: string
    bytes: number
  }[]
}

/** A torrent that arrived from outside the window. Each opens the Add dialog. */
export type OutsideTorrent = { offer: TorrentOffer } | { magnet: string }

/** The folder a download is to go to, as the Add dialog shows it. */
export interface FolderInfo {
  folder: string
  /** What is free on its drive. null when Windows does not say. */
  freeBytes: number | null
  /** Why nothing can be saved there, in plain words. */
  problem: string | null
}

/** What adding a download answers: the new row's id, or a message to show. */
export type AddResult =
  | { ok: true; id: number }
  | { ok: false; message: string; video?: VideoOffer; torrent?: TorrentOffer }

export interface VideoEngineStatus {
  state: 'ready' | 'updating' | 'down'
  version: string | null
  /** ISO time of the last finished check. */
  checkedAt: string | null
}

export interface VideoUpdateResult {
  updated: boolean
  version: string
}

/** What the window does when a download starts from outside it. */
export type StartBehaviour = 'show' | 'minimized' | 'tray'

/** The window's colours. system: what Windows is set to, also when that changes. */
export type Theme = 'system' | 'light' | 'dark'

export interface Settings {
  theme: Theme
  /** 1 to 16. */
  connectionsPerDownload: number
  /** 1 to 10. */
  maxSimultaneous: number
  baseFolder: string
  whenDownloadStarts: StartBehaviour
  speedLimitOn: boolean
  /** KB/s. All file downloads share it; each video has it to itself. */
  speedLimitKbps: number
  scheduleOn: boolean
  /** 0 is Sunday, 6 is Saturday. */
  scheduleDays: number[]
  /** HH:MM, 24-hour, local time. */
  scheduleStart: string
  scheduleStop: string
  shutdownWhenDone: boolean
  startWithWindows: boolean
  /** File endings browser capture leaves to the browser. Lower case, no dot. */
  blockedTypes: string[]
  categoryRules: CategoryRules
  /** A category's own folder. Empty means the folder named after it under baseFolder. */
  categoryFolders: Record<Category, string>
  /**
   * A file is written in a folder of its own in the unfinished folder while it loads, and moves
   * to its place when it is whole. Off: it is written at its place. Torrents and videos are
   * not moved either way.
   */
  unfinishedOn: boolean
  /** The unfinished folder. Empty means the folder "Unfinished" under baseFolder. */
  unfinishedFolder: string
  autoUpdate: boolean
  /** Browser capture as a whole. Off: the browser downloads everything itself. */
  captureOn: boolean
  captureMinSizeOn: boolean
  /** KB. While captureMinSizeOn, smaller files stay with the browser. */
  captureMinSizeKb: number
  /** Sites whose downloads stay with the browser. Host names in lower case. */
  captureOffSites: string[]
  /** The quality chosen first when an address offers several. */
  videoQuality: VideoQuality
  /** Windows opens magnet links and torrent files with the app, where no other program has them. */
  openTorrentLinks: boolean
  /** Windows notifications as a whole. Off: the app shows none. */
  notifyOn: boolean
  /** A download finished. Not told while the window is in front. */
  notifyDone: boolean
  /** A download failed, and why. Not told while the window is in front. */
  notifyFailed: boolean
  /** A download started from outside the window, which stays in the background. */
  notifyStarted: boolean
  /** A link or a torrent that could not be added. */
  notifyRefused: boolean
  /** A new version is ready. */
  notifyUpdate: boolean
  /** Windows plays its sound with a notification. */
  notifySound: boolean
}

/** Who opens magnet links, and who opens torrent files, on this PC. unknown: the registry could not be asked. */
export type LinkOwner = 'this app' | 'another program' | 'nobody' | 'unknown'
export interface TorrentLinkStatus {
  magnet: LinkOwner
  file: LinkOwner
}

/**
 * off: this copy was not installed, so it cannot update. idle: nothing newer
 * known. available: found, not downloaded. ready: downloaded, installs on
 * quit or on "Restart and update".
 */
export type UpdateState =
  'off' | 'idle' | 'checking' | 'available' | 'downloading' | 'ready' | 'failed'

export interface UpdateStatus {
  state: UpdateState
  currentVersion: string
  newVersion: string | null
  /** 0 to 100 while downloading. */
  percent: number | null
  /** Why it is off or failed, in plain words. */
  message: string | null
  /** When a check last found nothing newer. ISO 8601 UTC. */
  checkedAt: string | null
}

/** Where the link to the browsers stands, for the Settings screen. */
export interface BrowserLinkStatus {
  /**
   * registered: the browser's registry key leads to this copy of the app.
   * connected: a browser of that name is linked right now.
   */
  browsers: Record<LinkedBrowser, { registered: boolean; connected: boolean }>
  /** Where the extension's files lie: the folder to pick with "Load unpacked". */
  extensionFolder: string
}

export type CategoryRules = Record<Exclude<Category, 'other'>, string[]>

/**
 * What the note of a row begins with while its whole file is put in its place, from the folder of
 * unfinished downloads. The folder follows. The list says it in the row's own line.
 */
export const MOVING_NOTE = 'Moving to '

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
