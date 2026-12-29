import { randomBytes } from 'node:crypto'
import { win32 as path } from 'node:path'
import { CAPTURE_PROBE_MS, type SiteCookie } from '../../shared/capture'
import {
  MOVING_NOTE,
  type AddResult,
  type Category,
  type DownloadRecord,
  type DownloadRow,
  type EngineKind,
  type EngineStatus,
  type NewDownload
} from '../../shared/types'
import {
  JobRefused,
  type Engine,
  type EngineEvent,
  type EngineJobSpec,
  type JobFile,
  type TorrentJob
} from '../engine/engine'
import { categoryFor } from '../../shared/categories'
import { folderFor } from '../files/categories'
import { cleanFileName, uniquePath, videoFileName } from '../files/names'
import { whyNotMoved, workFolderIn } from '../files/unfinished'
import type { ProbeResult, probeUrl } from '../net/probe'
import type { Store } from '../store/store'
import { magnetFor } from '../torrent/meta'
import {
  createTorrentRows,
  freePlace,
  TORRENT_REFUSED,
  type NewTorrent,
  type TorrentLayout,
  type TorrentRow
} from './torrent-rows'

export type { AddResult, NewTorrent, TorrentLayout, TorrentRow }

/** A download a browser hands over in place of saving it itself. */
export interface CapturedDownload {
  /** The address the browser ended up at, after redirects. */
  url: string
  sourcePage: string | null
  /** What asked for the file, when that is not the source page. It decides the Referer. */
  referrer?: string | null
  /** For url's site only. '' when there is none. */
  cookie: string
  userAgent: string
  /** What the browser was told about the file. The app's own first answer must fit it. */
  expect?: { totalBytes: number | null; mime: string | null; fileName: string }
  later?: boolean
}

/** continued: a row that showed "Link expired" took this download over. No new row was made. */
export type CapturedResult = AddResult & { continued?: true }

/** A video chosen from an offer, to be added as a download. */
export interface NewVideo {
  /** The video's page, or the stream's own address. */
  url: string
  title: string
  /** The video engine's words for the chosen quality. */
  format: string
  totalBytes: number | null
  later?: boolean
  /** For this download alone. Without it the folder for its type. */
  folder?: string
  /** The page the video was found on. */
  sourcePage?: string | null
  /** Sent with every request for it. Only Referer and User-Agent are taken. */
  headers?: Record<string, string>
  /** A browser's login for the site. Held in memory, never saved. */
  cookies?: SiteCookie[]
}

export interface ManagerDeps {
  store: Store
  /** One engine per kind. A row runs on the engine of its own kind only. */
  engines: Engine[]
  probe: typeof probeUrl
  files: {
    exists(p: string): boolean
    remove(p: string): Promise<void>
    mkdir(p: string): Promise<void>
    /**
     * Marks a finished file as one that came from the internet, as a browser does for
     * every file it saves. Without it no file is marked.
     */
    markFromInternet?(file: string, from: { url: string; page: string | null }): Promise<void>
    /**
     * Removes the empty folders inside a folder, and the folder itself when it is empty
     * then. Never a file.
     */
    prune?(folder: string): Promise<void>
    /** The size of a file in bytes. null: it is not there. */
    size?(p: string): number | null
    /** Moves a finished file to its place. It never goes over a file that is there. */
    move?(from: string, to: string): Promise<void>
    /** Removes the folder made for one download, with what stands in it. */
    removeFolder?(p: string): Promise<void>
  }
  /**
   * The folder where unfinished downloads are written, asked as each download starts: null when
   * the owner switched it off. A file is then written at its place. Without it, and without
   * files that can size, move and remove a folder, the same.
   */
  unfinishedFolder?: () => string | null
  /** Without it no torrent is added. */
  torrents?: {
    /** Rejects with an Error whose message is for the owner. */
    layout(row: TorrentRow): Promise<TorrentLayout>
  }
  now: () => Date
  /** Whether the schedule's window is open right now. Without it, never. */
  scheduleOpen?: () => boolean
  /**
   * Keeps a cookie unreadable while it is stored. open answers null for text it cannot
   * read. Without it the text is stored as it is.
   */
  secrets?: { seal(plain: string): string; open(sealed: string): string | null }
  /** Resolves this many milliseconds later. Without it, a timer. */
  wait?: (ms: number) => Promise<void>
  /**
   * Asked about a web address before it becomes a plain download. A non-null answer is
   * the answer to the add.
   */
  offerFor?: (url: string, first: ProbeResult) => Promise<AddResult | null>
}

export interface DownloadManager {
  /** Call once after launch. */
  start(): Promise<void>
  list(): DownloadRow[]
  /**
   * later: mark it "Download later"; it then waits unless the schedule's window is open.
   * folder: for this download alone; without it the folder for its type.
   */
  addUrl(url: string, options?: { later?: boolean; folder?: string }): Promise<AddResult>
  /** A video chosen from an offer: a download on the video engine. */
  addVideo(d: NewVideo): Promise<AddResult>
  /** The files chosen from a torrent: one row in Torrents, whatever their number. */
  addTorrent(d: NewTorrent): Promise<AddResult>
  /**
   * A download from a browser. The server is asked first, as the browser asked it, and
   * the download is taken only if the answer is the file the browser was told about. It
   * is not taken either when it cannot be started at once although its turn has come:
   * the browser gives its own download up for one that is taken.
   */
  addCaptured(d: CapturedDownload): Promise<CapturedResult>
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

/**
 * What a download from a browser shows when its address no longer gives the file. The
 * page it came from can hand it over again.
 */
export const LINK_EXPIRED = 'Link expired'

const REFUSED = 'Enter a web address that starts with http, https or ftp, or a magnet link'
const VIDEO_REFUSED = 'Enter a web address that starts with http or https'
const TORRENT_LISTED = 'This torrent is already in the list'
const TORRENT_RUNS = 'This torrent is already downloading'
const FILE_KEPT = 'Could not delete the old file. Close it and try again.'
const FILES_KEPT = 'Could not delete the old files. Close them and try again.'
const NO_QUALITY = 'Choose a quality'
const UNUSABLE = 'The browser sent an address this app cannot use'
const DIFFERENT_FILE = 'Server answered with a different file'
const BAD_NAME = 'That file name cannot be used'
const NO_RESUME_NOTE = 'Resume not available for this server'
const CHANGED_NOTE = 'File changed on server, restarted from zero'
const ACCEPTED_SCHEMES = new Set(['http:', 'https:', 'ftp:'])
/** Of what a browser sends with a video, the headers that go on the row. */
const VIDEO_HEADERS = ['Referer', 'User-Agent']
/** What a server sends for a page or a message, and seldom for a file somebody asked for. */
const TEXT_ANSWER = /^(text\/.*|application\/(json|xml))$/
/**
 * How often, and how far apart, a server that cannot be reached is asked before a
 * download from a browser starts again. The engine is as patient with a download it runs.
 */
const ASK_TRIES = 5
const ASK_WAIT_MS = 5000
const PROGRESS_SAVE_MS = 5000
const PROGRESS_NOTICE_MS = 500
/** How often a whole file is put under another name, when files turn up under the one chosen. */
const PLACING_TRIES = 3
const STOPPED = { speedBps: 0, connections: 0 }

type RecordPatch = Partial<Omit<DownloadRecord, 'id'>>
type LivePatch = Partial<Pick<DownloadRow, 'speedBps' | 'connections'>>

function messageOf(err: unknown): string {
  return err instanceof Error && err.message ? err.message : 'Download failed'
}

function fullPath(row: DownloadRow): string {
  return path.join(row.folder, row.fileName)
}

/** Where the engine writes the row's file: its folder in the unfinished folder, or its place. */
function workPath(row: DownloadRow): string {
  return path.join(row.workFolder ?? row.folder, row.fileName)
}

function jobFile(row: DownloadRow): JobFile {
  return {
    folder: row.workFolder ?? row.folder,
    fileName: row.fileName,
    torrentHash: row.torrentHash
  }
}

function isTorrent(row: DownloadRow): boolean {
  return row.torrentHash !== null
}

/** The last part of an address's path, decoded when it can be. */
export function nameFromAddress(url: URL): string {
  const segment = url.pathname.split('/').pop() ?? ''
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

function webAddress(text: string | null): URL | null {
  if (text === null) return null
  try {
    const url = new URL(text)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : null
  } catch {
    return null
  }
}

/** A page's address as it is kept: a web address, without a name and password. */
export function pageAddress(text: string | null): URL | null {
  const page = webAddress(text)
  if (page === null) return null
  page.username = ''
  page.password = ''
  return page
}

/**
 * The page a request names to the server, by the rule browsers follow unless a page
 * asks for another: the whole address inside one site, the site alone to another site,
 * and nothing from https to plain http. A page's path can hold what only its own site
 * should see.
 */
export function refererFor(page: URL | null, target: URL): string | null {
  if (page === null) return null
  if (page.origin !== target.origin) {
    return page.protocol === 'https:' && target.protocol === 'http:' ? null : `${page.origin}/`
  }
  const whole = new URL(page.href)
  whole.username = ''
  whole.password = ''
  whole.hash = ''
  return whole.href
}

/** A finished download asks its server nothing more: the cookie it carried is not kept. */
function withoutCookie(headers: Record<string, string>): Record<string, string> {
  const rest = { ...headers }
  delete rest.Cookie
  return rest
}

/** A file name without the number a taken name is given, as in "a (2).zip". Small letters. */
function withoutCounter(fileName: string): string {
  const ending = path.extname(fileName)
  const stem = fileName.slice(0, fileName.length - ending.length)
  return (stem.replace(/( \(\d+\))+$/, '') + ending).toLowerCase()
}

type Answer = Extract<ProbeResult, { ok: true }>
type Told = NonNullable<CapturedDownload['expect']>

/** Whether the server's answer is something else than the file the browser was told about. */
function isAnotherFile(answer: Answer, told: Told): boolean {
  if (
    told.totalBytes !== null &&
    answer.totalBytes !== null &&
    told.totalBytes !== answer.totalBytes
  ) {
    return true
  }
  // A page that says "sign in" or "link expired" comes with status 200 too.
  if (answer.mimeType === null || !TEXT_ANSWER.test(answer.mimeType)) return false
  const toldType = told.mime?.split(';')[0].trim().toLowerCase() || null
  return toldType !== answer.mimeType
}

/**
 * Owns the list of downloads and the queue. Status changes are applied at
 * once; the engine and file work behind them runs one step at a time per
 * row, in the order it was asked for.
 */
export function createDownloadManager(deps: ManagerDeps): DownloadManager {
  const { store, probe, files, now, secrets } = deps
  const engines = new Map<EngineKind, Engine>(deps.engines.map((e) => [e.kind, e]))
  const scheduleOpen = deps.scheduleOpen ?? ((): boolean => false)
  const wait =
    deps.wait ?? ((ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms)))
  const rows = new Map<number, DownloadRow>()
  const removing = new Set<number>()
  const work = new Map<number, Promise<void>>()
  const progressSavedAt = new Map<number, number>()
  /**
   * Rows with a launch waiting its turn, and which one counts: the newest. A pause or a
   * restart may wait between two, and would stop what the older one starts.
   */
  const launching = new Map<number, symbol>()
  /**
   * Rows whose engine job began with nothing on disk under their name. What is there
   * now is that job's alone, and goes with it if the job turns out to bring another file.
   */
  const fromZero = new Set<number>()
  /**
   * Where the finished file of a row stands, until it is deleted. The status does not tell: a
   * finished row that is restarted is not "done" any more when its file is deleted.
   */
  const finishedFiles = new Map<number, string>()
  /**
   * Rows whose whole file is being put in its place, from the folder of the unfinished folder.
   * They run, with no job, until it is there.
   */
  const moving = new Set<number>()
  /**
   * The name, in lower case, that the whole file of a row is being put under at its place, until
   * it is there. A row still carries the name it had, so no other download would know.
   */
  const placing = new Map<number, string>()
  /**
   * Rows for which the engine was given a job in this run: what stands at their place under their
   * name was written by them. Of the rows that have no such job, only a count that was kept, a
   * file that is done, or the notes of the engine say that they wrote anything.
   */
  const begun = new Set<number>()
  /**
   * Downloads from a browser whose address answered with their file a moment ago. The
   * start that follows at once asks nothing more; every later start asks again.
   */
  const justAsked = new Set<number>()
  /**
   * A browser's login for a video, by the row's id. It stands here and nowhere on the row, which
   * goes to the store and to the window. Gone when the row is done or removed.
   */
  const logins = new Map<number, SiteCookie[]>()
  const listeners = new Set<(rows: DownloadRow[]) => void>()
  /** Each engine's own status. A kind without an engine has none. */
  const engineStatus = new Map<EngineKind, EngineStatus>()
  for (const [kind, engine] of engines) engineStatus.set(kind, engine.status())
  /** Nothing is started before start() has put the stored rows in order. */
  let started = false
  let changed = false
  let progressTimer: ReturnType<typeof setTimeout> | null = null

  for (const record of store.listDownloads()) {
    const row = { ...record, ...STOPPED }
    rows.set(row.id, row)
    if (row.status === 'done') finishedFiles.set(row.id, fullPath(row))
  }

  const torrentRows = createTorrentRows({
    layout: async (row) => {
      if (!deps.torrents) throw new Error(TORRENT_REFUSED)
      return deps.torrents.layout(row)
    },
    files,
    enqueue,
    save: (row, patch) => save(row, patch),
    isTaken,
    hasLeftovers: (row) => engines.get(row.engine)?.hasLeftovers(jobFile(row)) === true,
    discard: (row) => discardLeftovers(row),
    // A done row that is cleared from the list has only its status to tell.
    isFinished: (row) => finishedFiles.has(row.id) || row.status === 'done'
  })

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

  /**
   * Runs the task once the work the row already has is through. The task can ask whether newer
   * work waits behind it. None does for a row that was cleared from the list meanwhile.
   */
  function enqueue(id: number, task: (newerWaits: () => boolean) => Promise<void>): void {
    const newerWaits = (): boolean => work.has(id) && work.get(id) !== next
    const next: Promise<void> = (work.get(id) ?? Promise.resolve())
      .then(() => task(newerWaits))
      .catch(() => {})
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

  function isReady(kind: EngineKind): boolean {
    return engineStatus.get(kind) === 'ready'
  }

  /** Stops the row's job, if its engine still knows it. */
  async function cancelJob(row: DownloadRow, jobId = row.engineJobId): Promise<void> {
    const engine = engines.get(row.engine)
    if (jobId && engine?.has(jobId)) await engine.cancel(jobId)
  }

  /** Removes what the row's engine keeps to carry on with its file. Never the file. */
  async function discardLeftovers(row: DownloadRow, file = jobFile(row)): Promise<void> {
    await engines.get(row.engine)?.discard(file)
  }

  /** A row whose engine is not ready waits, and the rows behind it may start. */
  function pump(): void {
    if (!started) return
    const max = store.getSetting('maxSimultaneous')
    const ordered = visible()
    let running = ordered.filter((row) => row.status === 'running').length
    for (const row of ordered) {
      if (running >= max) break
      if (row.status !== 'queued' || !isReady(row.engine)) continue
      save(row, { status: 'running' })
      running++
      const id = row.id
      const turn = Symbol('launch')
      launching.set(id, turn)
      enqueue(id, () => launch(id, turn))
    }
  }

  /**
   * Deletes the row's own file. The file engine writes an unfinished download under its final
   * name. The video engine moves a video there only once it is whole: what stands there before
   * that is a file of the owner's, and stays.
   */
  function wroteAtPlace(row: DownloadRow, file: string): boolean {
    return (
      row.status === 'done' ||
      // A job that has begun writes there, before the first count is kept.
      begun.has(row.id) ||
      row.doneBytes > 0 ||
      finishedFiles.get(row.id) === file ||
      engines.get(row.engine)?.hasLeftovers(jobFile(row)) === true
    )
  }

  async function deleteOwnFile(row: DownloadRow): Promise<void> {
    if (row.workFolder !== null) {
      // The file is in a folder of its own, with what the engine keeps beside it: all go.
      if (files.removeFolder) await files.removeFolder(row.workFolder)
      // Both at once: a count with no folder would be taken for a part at the place of the file.
      saveQuietly(row, { workFolder: null, doneBytes: 0 })
      finishedFiles.delete(row.id)
      return
    }
    const file = fullPath(row)
    if (row.engine === 'ytdlp' && finishedFiles.get(row.id) !== file) return
    // A download that wrote nothing owns nothing at its place: what stands under its name is the
    // owner's, saved there by hand or by another program.
    if (row.engine === 'aria2' && !wroteAtPlace(row, file)) return
    await files.remove(file)
    finishedFiles.delete(row.id)
    // What stands there later is not this download's.
    begun.delete(row.id)
  }

  async function discardPartial(row: DownloadRow): Promise<void> {
    await cancelJob(row)
    try {
      if (isTorrent(row)) {
        await torrentRows.deleteFiles(row, 'all')
        finishedFiles.delete(row.id)
      } else {
        // Where the engine's notes are is where the file was, and not where it will be.
        const file = jobFile(row)
        await deleteOwnFile(row)
        await discardLeftovers(row, file)
      }
    } catch (err) {
      // Only what Windows says of a file has such a code. The rest is in words for the owner.
      if (typeof (err as NodeJS.ErrnoException).code !== 'string') throw err
      throw new Error(isTorrent(row) ? FILES_KEPT : FILE_KEPT, { cause: err })
    }
    saveQuietly(row, { engineJobId: null })
  }

  /** Marks the files of a torrent that has just stopped. A row on its way out sees to its own. */
  function markStopped(row: DownloadRow): void {
    if (isTorrent(row) && !removing.has(row.id)) torrentRows.mark(row)
  }

  /** What a request for this row carries: the stored headers, with the cookie readable again. */
  function headersToSend(row: DownloadRow): Record<string, string> {
    const { Cookie: stored, ...rest } = row.headers
    if (stored === undefined) return rest
    const cookie = secrets ? secrets.open(stored) : stored
    return cookie === null ? rest : { ...rest, Cookie: cookie }
  }

  /**
   * Whether a size the engine reports shows that the address of a download from a
   * browser gives another file now. A download added by hand follows its address
   * wherever it leads; one from a browser is one certain file.
   */
  function bringsAnotherFile(row: DownloadRow, bytes: number | null | undefined): boolean {
    return row.captured && row.totalBytes !== null && bytes != null && bytes !== row.totalBytes
  }

  /**
   * The engine job of a download from a browser brings another file than the row's.
   * The row stops and says "Link expired". What the job wrote goes, unless the row had
   * a part of its file before that job began: that part stays.
   */
  function expire(row: DownloadRow): void {
    const jobId = row.engineJobId
    const wroteItAll = fromZero.delete(row.id)
    const file = jobFile(row)
    const work = row.workFolder
    // Without its job id, nothing more that job reports reaches the row.
    save(
      row,
      {
        status: 'failed',
        error: LINK_EXPIRED,
        doneBytes: wroteItAll ? 0 : row.doneBytes,
        engineJobId: null
      },
      STOPPED
    )
    enqueue(row.id, async () => {
      await cancelJob(row, jobId)
      if (!wroteItAll) return
      // What the engine keeps first: a file left without it is never taken for a part of this download.
      await discardLeftovers(row, file)
      await files.remove(path.join(file.folder, file.fileName))
      // What stands under the name later is not this download's.
      begun.delete(row.id)
      // Nothing of it is left to carry on with: its folder goes too, and the next start makes one.
      if (work !== null && files.removeFolder) {
        await files.removeFolder(work)
        saveQuietly(row, { workFolder: null })
      }
    })
  }

  /**
   * What the server says about a download from a browser now. A server that cannot be
   * reached, or is in trouble itself, is asked a few times: at sign-in the app is there
   * before the network is.
   */
  async function askPatiently(row: DownloadRow): Promise<ProbeResult> {
    for (let tries = 1; ; tries++) {
      const again = await probe(row.url, headersToSend(row))
      if (again.ok || again.refused || tries === ASK_TRIES) return again
      await wait(ASK_WAIT_MS)
      if (removing.has(row.id) || row.status !== 'running') return again
    }
  }

  /**
   * Why a download from a browser must not start with this answer, or null when it may.
   * It is one certain file from one site. An address that leads to another site now
   * would be sent the cookie by the engine; a page, a file of another size, or a
   * changed file that a part on disk belongs to, is not that file.
   */
  function whyNot(row: DownloadRow, again: ProbeResult): string | null {
    if (!again.ok) return again.refused ? LINK_EXPIRED : again.reason
    // The engine sends the cookie wherever a redirect takes it, also to a site on the way.
    const elsewhere =
      again.viaOtherSite === true ||
      webAddress(again.finalUrl)?.origin !== webAddress(row.url)?.origin
    if (row.headers.Cookie !== undefined && elsewhere) return LINK_EXPIRED
    const sizeDiffers =
      again.totalBytes !== null && row.totalBytes !== null && again.totalBytes !== row.totalBytes
    const partOfAnother =
      row.doneBytes > 0 && row.validator !== null && again.validator !== row.validator
    const pageForFile =
      again.mimeType !== null && TEXT_ANSWER.test(again.mimeType) && again.mimeType !== row.mimeType
    return sizeDiffers || partOfAnother || pageForFile ? LINK_EXPIRED : null
  }

  /**
   * Before a download from a browser starts again, the server is asked whether its
   * address still gives that file. If not, the row stops and keeps what it has: with
   * "Link expired" the page it came from can hand the file over again, and with any
   * other reason it can be tried again.
   */
  async function askAgain(row: DownloadRow): Promise<void> {
    const again = await askPatiently(row)
    // Paused or removed while the server was asked: the next start asks again.
    if (removing.has(row.id) || row.status !== 'running') return
    const reason = whyNot(row, again)
    if (reason === null) {
      // With nothing on disk yet, the file the server has now is the one this download gets.
      if (again.ok && row.doneBytes === 0 && again.validator !== row.validator) {
        saveQuietly(row, { validator: again.validator })
      }
      return
    }
    const jobId = row.engineJobId
    save(row, { status: 'failed', error: reason, engineJobId: null }, STOPPED)
    pump()
    await cancelJob(row, jobId)
  }

  /**
   * A partial file is only worth continuing if the server still has the same file. A
   * download added by hand follows its address, and starts over with the new file.
   */
  async function startOverIfChanged(row: DownloadRow): Promise<void> {
    const again = await probe(row.url, headersToSend(row))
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

  /** Where unfinished downloads are written now, or null: a file is written at its place. */
  function unfinishedRoot(): string | null {
    if (!deps.unfinishedFolder || !files.size || !files.move || !files.removeFolder) return null
    return deps.unfinishedFolder()
  }

  /**
   * A download of the file engine that begins from nothing gets a folder of its own in the
   * unfinished folder, and keeps it until its file is whole and in its place. One that has a part
   * of its file at its place carries on there, and so does one that has a folder already, whatever
   * the owner has set since. A folder that cannot be made is no reason to fail the download: it
   * is written at its place, as it was before.
   */
  async function giveWorkFolder(row: DownloadRow): Promise<void> {
    const root = unfinishedRoot()
    if (root === null || row.engine !== 'aria2' || isTorrent(row)) return
    const folder = workFolderIn(root, row.id, randomBytes(4).toString('hex'))
    try {
      await files.mkdir(folder)
    } catch {
      return
    }
    saveQuietly(row, { workFolder: folder })
  }

  /**
   * Whether the row's file stands whole in its folder of the unfinished folder: a move to its
   * place that failed or was cut off. The count that was kept when the engine said the file was
   * whole must be its size, and so must the length of the file. A file as long as the download is
   * not enough: an engine that writes the pieces where they belong has a long file with holes in
   * it for a while. Notes of the engine beside the file are no matter: it counts a piece only
   * when it is written, so a count as big as the download leaves no hole, and notes that a
   * program held back from removal must not cost the owner the file.
   */
  function wholeFileWaits(row: DownloadRow): boolean {
    if (row.workFolder === null || row.totalBytes === null || !files.size) return false
    if (row.doneBytes !== row.totalBytes) return false
    return files.size(workPath(row)) === row.totalBytes
  }

  /** The name the whole file takes at its place: its own, unless another file is there now. */
  function nameInPlace(row: DownloadRow): string {
    const taken = (candidate: string): boolean => {
      if (files.exists(candidate)) return true
      const wanted = candidate.toLowerCase()
      for (const other of rows.values()) {
        if (other.id !== row.id && fullPath(other).toLowerCase() === wanted) return true
      }
      return false
    }
    return path.basename(uniquePath(row.folder, row.fileName, taken))
  }

  /**
   * Moves the whole file to its place. Returns the name it has there. The name is kept for it
   * while it moves, so that no other download is given it in the meantime, and a file that turns
   * up under it meanwhile is no reason to put the file over it: the name is another then.
   */
  async function placeFile(row: DownloadRow, work: string): Promise<string> {
    if (!files.move) throw new Error('No move')
    await files.mkdir(row.folder)
    try {
      for (let tries = 1; ; tries++) {
        const name = nameInPlace(row)
        placing.set(row.id, path.join(row.folder, name).toLowerCase())
        try {
          await files.move(path.join(work, row.fileName), path.join(row.folder, name))
          return name
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code !== 'EEXIST' || tries === PLACING_TRIES) throw err
        }
      }
    } finally {
      placing.delete(row.id)
    }
  }

  /**
   * The whole file of a row goes from its folder of the unfinished folder to its place, and the
   * row is done. Until then it shows where the file goes. If the move fails the row fails with
   * the reason, the file stays where it is, and a retry moves it again.
   */
  async function putInPlace(row: DownloadRow, work: string): Promise<void> {
    moving.add(row.id)
    const note = row.note
    try {
      // The folder the file was whole in. A row that was started again since has another one,
      // and the file of its new job is not whole: it is no concern of this move.
      if (removing.has(row.id) || row.workFolder !== work) return
      Object.assign(row, { note: `${MOVING_NOTE}${row.folder}` })
      changed = true
      announce()
      const name = await placeFile(row, work)
      finishedFiles.set(row.id, path.join(row.folder, name))
      const done = {
        fileName: name,
        workFolder: null,
        note,
        status: 'done',
        doneBytes: row.totalBytes ?? row.doneBytes,
        finishedAt: now().toISOString(),
        error: null,
        engineJobId: null,
        headers: withoutCookie(row.headers)
      } as const
      let written = true
      try {
        save(row, done, STOPPED)
      } catch {
        // The file is in its place, whatever the list could not write: the row says so. It is no
        // failure of the move, and the list is written again below.
        changed = true
        written = false
      }
      if (row.captured) markFromInternet(row)
      // The row is done and kept before its folder goes: a program closed in between has the
      // file in its place and a list that says so. What cannot be removed now is only an empty
      // folder, or a file that stands in it.
      await files.removeFolder?.(work).catch(() => {})
      if (!written) {
        // Space may be there again. If not, the next start loads the file once more, and the
        // name of the copy tells the owner.
        try {
          store.updateDownload(row.id, done)
        } catch {
          // Nothing more can be done for the list now.
        }
      }
    } catch (err) {
      // The row may stay, if the removal cannot put the file in its place either: it must not go
      // on saying that it is moving.
      if (row.workFolder === work && row.note?.startsWith(MOVING_NOTE)) Object.assign(row, { note })
      if (removing.has(row.id) || row.workFolder !== work) return
      const reason = whyNotMoved(err)
      save(
        row,
        {
          status: 'failed',
          error: `Could not move the file to ${row.folder}: ${reason}`,
          note,
          engineJobId: null
        },
        STOPPED
      )
    } finally {
      moving.delete(row.id)
      pump()
      announce()
    }
  }

  async function launch(id: number, turn: symbol): Promise<void> {
    if (launching.get(id) !== turn) return
    launching.delete(id)
    const row = rows.get(id)
    if (!row || removing.has(id) || row.status !== 'running') return
    try {
      const engine = engines.get(row.engine)
      if (!engine) throw new Error('No engine for this download')
      // A file that is whole in its folder and waits for its move needs no server and no job. This
      // comes first: what the server says now is no concern of a file that is there already, and
      // a server that cannot carry on, or a link that has expired, must not cost the owner the file.
      const hasJob = row.engineJobId !== null && engine.has(row.engineJobId)
      if (!isTorrent(row) && !hasJob && row.workFolder !== null && wholeFileWaits(row)) {
        await putInPlace(row, row.workFolder)
        return
      }
      if (row.captured && !justAsked.delete(id)) {
        await askAgain(row)
        if (removing.has(id) || row.status !== 'running') return
      }
      if (row.resumable === false && row.doneBytes > 0) {
        // This server cannot carry on with a file: what is there is no use.
        await discardPartial(row)
        save(row, { doneBytes: 0 })
        if (removing.has(id) || row.status !== 'running') return
      } else if (!row.captured && row.doneBytes > 0 && row.validator) {
        await startOverIfChanged(row)
        if (removing.has(id) || row.status !== 'running') return
      }
      if (row.engineJobId && engine.has(row.engineJobId)) {
        await engine.resume(row.engineJobId)
      } else {
        let continuePartial: boolean
        let torrent: TorrentJob | undefined
        if (isTorrent(row)) {
          ;({ torrent, continuePartial } = await torrentRows.prepare(row))
          if (removing.has(id) || row.status !== 'running') return
        } else {
          const notes = engine.hasLeftovers(jobFile(row))
          if (
            row.workFolder !== null &&
            row.doneBytes > 0 &&
            !notes &&
            files.exists(workPath(row))
          ) {
            // A file in a folder of its own that the engine kept no notes of is not carried on:
            // the pieces are written where they belong, so the file can be as long as the
            // download and have holes, and without its notes the engine takes the length of a
            // file for what is there. It is loaded again, in a folder of its own. A file that
            // cannot be seen is another matter: its drive may not be there yet, and nothing is
            // forgotten for that.
            await discardPartial(row)
            save(row, { doneBytes: 0 })
            if (removing.has(id) || row.status !== 'running') return
          }
          continuePartial = row.doneBytes > 0 || notes
          // A new start is written in a folder of its own, if the owner keeps unfinished ones apart.
          if (row.workFolder === null && !continuePartial) {
            await giveWorkFolder(row)
            if (removing.has(id) || row.status !== 'running') return
          }
          if (row.workFolder !== null) {
            // The engine writes over no file, and a file that nothing says is whole is of no use:
            // the program was cut off before a count of it was kept, and the engine kept no notes.
            if (!continuePartial && files.exists(workPath(row))) {
              await files.remove(workPath(row))
              if (removing.has(id) || row.status !== 'running') return
            }
          } else if (!continuePartial && files.exists(fullPath(row))) {
            // A file that is not this download's own is under its name now. It stays as it is.
            save(row, { fileName: path.basename(uniquePath(row.folder, row.fileName, isTaken)) })
          }
        }
        const where = row.workFolder ?? row.folder
        await files.mkdir(where)
        const cookies = logins.get(id)
        const spec: EngineJobSpec = {
          url: row.url,
          folder: where,
          fileName: row.fileName,
          connections: store.getSetting('connectionsPerDownload'),
          headers: headersToSend(row),
          continuePartial,
          videoFormat: row.videoFormat,
          ...(cookies && { cookies }),
          ...(torrent && { torrent })
        }
        const startJob = (): Promise<string> => engine.start(spec)
        const jobId = await (torrent ? torrentRows.start(row, startJob) : startJob())
        if (continuePartial) fromZero.delete(id)
        else fromZero.add(id)
        // A torrent's new job writes at every place of it, also where a restart left a file.
        if (torrent) finishedFiles.delete(id)
        // Only a job that writes at the place of the file can have written the owner's file there.
        if (row.workFolder === null) begun.add(id)
        saveQuietly(row, { engineJobId: jobId })
      }
    } catch (err) {
      // A job at fault itself would end the same way each time: its row never waits for the
      // engine, not even when the engine's end has just put the row back in the queue.
      const refused = err instanceof JobRefused
      if (row.status === 'running' || (refused && row.status === 'queued')) {
        if (refused || isReady(row.engine)) {
          save(row, { status: 'failed', error: messageOf(err), engineJobId: null }, STOPPED)
          markStopped(row)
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

  /**
   * A browser marks every file it saves as one from the internet, so that Windows asks
   * before running it. A file a browser handed over gets the same mark. It waits its
   * turn among the row's file work, so that it is never written to a file just deleted.
   */
  function markFromInternet(row: DownloadRow): void {
    const mark = files.markFromInternet
    if (!mark) return
    const file = fullPath(row)
    const from = { url: row.url, page: row.sourcePage }
    // A drive that cannot hold the mark is no reason for a download to fail.
    enqueue(row.id, () => mark(file, from))
  }

  /**
   * Two engines may give their jobs the same id: a job is known by its id and its engine.
   * The row may be on its way out (see "removing").
   */
  function rowForJob(kind: EngineKind, jobId: string): DownloadRow | undefined {
    for (const row of rows.values()) {
      if (row.engine === kind && row.engineJobId === jobId) return row
    }
    return undefined
  }

  /** An event of one engine. It reaches only that engine's rows. */
  function onEngineEvent(engine: Engine, e: EngineEvent): void {
    const kind = engine.kind
    switch (e.type) {
      case 'progress': {
        const row = rowForJob(kind, e.jobId)
        if (!row || removing.has(row.id) || row.status !== 'running') return
        if (bringsAnotherFile(row, e.totalBytes)) {
          expire(row)
          break
        }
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
        if (isTorrent(row)) torrentRows.progress(row, e.doneBytes)
        announceProgressSoon()
        return
      }
      case 'done': {
        const row = rowForJob(kind, e.jobId)
        if (!row) return
        // Also of a row that is being removed: its file may have to go with it.
        finishedFiles.set(row.id, workPath(row))
        if (removing.has(row.id)) {
          // The file may be whole by now, and a removal that keeps the files knows it by this count.
          if (row.workFolder !== null) {
            const written = e.doneBytes ?? e.totalBytes ?? row.totalBytes ?? row.doneBytes
            saveQuietly(row, { doneBytes: written, totalBytes: written })
          }
          return
        }
        // A small file is whole before the engine has told its size: the count at the end tells.
        if (bringsAnotherFile(row, e.doneBytes)) {
          expire(row)
          break
        }
        fromZero.delete(row.id)
        logins.delete(row.id)
        // The engine names the finished file's size when it is not what was counted on the way.
        const totalBytes = e.totalBytes ?? row.totalBytes
        if (row.workFolder !== null) {
          // Whole, but in its folder of the unfinished folder: it is done once it is in its place.
          // Its size is what the engine wrote, whatever the server told, or told not: a later start
          // knows the file to be whole by that count, and by no other.
          const written = e.doneBytes ?? totalBytes ?? row.doneBytes
          moving.add(row.id)
          const work = row.workFolder
          try {
            save(row, { doneBytes: written, totalBytes: written, engineJobId: null }, STOPPED)
          } catch {
            // The list cannot be written now: the row has the counts, and the move goes on.
            changed = true
          }
          enqueue(row.id, () => putInPlace(row, work))
          break
        }
        save(
          row,
          {
            status: 'done',
            doneBytes: totalBytes ?? row.doneBytes,
            totalBytes,
            finishedAt: now().toISOString(),
            error: null,
            engineJobId: null,
            headers: withoutCookie(row.headers)
          },
          STOPPED
        )
        if (row.captured) markFromInternet(row)
        if (isTorrent(row)) torrentRows.finish(row)
        break
      }
      case 'failed': {
        const row = rowForJob(kind, e.jobId)
        if (!row || removing.has(row.id)) return
        fromZero.delete(row.id)
        // A download from a browser is one certain file: an address that keeps it back has expired.
        const error = e.refused === true && row.captured ? LINK_EXPIRED : e.reason
        // A job that ended with nothing written has put no file at the place: what stands there
        // later is the owner's.
        if (row.doneBytes === 0 && !engine.hasLeftovers(jobFile(row))) begun.delete(row.id)
        save(row, { status: 'failed', error, doneBytes: row.doneBytes, engineJobId: null }, STOPPED)
        markStopped(row)
        break
      }
      case 'restarted': {
        // The engine has forgotten its jobs. Rows being started right now have no job yet. One
        // whose launch still waits was stopped and started again since: that job's end is no
        // longer held against it.
        for (const row of rows.values()) {
          if (row.engine !== kind || !row.engineJobId || engine.has(row.engineJobId)) continue
          if (row.status !== 'running') {
            saveQuietly(row, { engineJobId: null })
          } else if (isTorrent(row) && !launching.has(row.id) && torrentRows.givesUp(row)) {
            // It may be what ended the engine, and would cut off every other download again.
            const { doneBytes } = row
            save(
              row,
              { status: 'failed', error: TORRENT_REFUSED, doneBytes, engineJobId: null },
              STOPPED
            )
            markStopped(row)
          } else {
            save(row, { status: 'queued', engineJobId: null }, STOPPED)
          }
        }
        break
      }
      case 'status': {
        engineStatus.set(kind, e.status)
        if (e.status !== 'ready') {
          for (const row of rows.values()) {
            if (row.engine !== kind || row.status !== 'running') continue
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

  for (const engine of engines.values()) engine.on((e) => onEngineEvent(engine, e))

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
    // Its file is whole and on its way to its place: there is nothing left to stop.
    if (moving.has(row.id)) return
    if (row.status === 'queued') {
      save(row, { status: 'paused' })
      markStopped(row)
    } else if (row.status === 'running') {
      save(row, { status: 'paused', doneBytes: row.doneBytes }, STOPPED)
      enqueue(row.id, async () => {
        const engine = engines.get(row.engine)
        if (!row.engineJobId || !engine?.has(row.engineJobId)) return
        await engine.pause(row.engineJobId)
      })
      markStopped(row)
    }
  }

  /** A name is taken by a file, by a row, or by what an engine keeps to carry on with a file. */
  function isTaken(candidate: string): boolean {
    if (files.exists(candidate)) return true
    const wanted = candidate.toLowerCase()
    for (const row of rows.values()) {
      if (fullPath(row).toLowerCase() === wanted) return true
    }
    for (const target of placing.values()) {
      if (target === wanted) return true
    }
    const file = { folder: path.dirname(candidate), fileName: path.basename(candidate) }
    for (const engine of engines.values()) {
      if (engine.hasLeftovers(file)) return true
    }
    return false
  }

  /**
   * The row that waits for this very file: it shows "Link expired", came from the same
   * page, and has the size, the validator and the name the server gives now. A size or
   * a validator that is not known proves nothing, so then there is no such row.
   */
  function expiredRowFor(
    page: string | null,
    answer: Answer,
    fileName: string
  ): DownloadRow | undefined {
    if (page === null || answer.totalBytes === null || answer.validator === null) return undefined
    const name = withoutCounter(fileName)
    return visible().find(
      (row) =>
        row.status === 'failed' &&
        row.error === LINK_EXPIRED &&
        row.sourcePage === page &&
        row.totalBytes === answer.totalBytes &&
        row.validator === answer.validator &&
        withoutCounter(row.fileName) === name
    )
  }

  /** Puts a new download in the list. One for later waits unless the schedule's window is open. */
  function insertRow(
    d: Omit<
      NewDownload,
      'doneBytes' | 'status' | 'engineJobId' | 'error' | 'addedAt' | 'finishedAt' | 'workFolder'
    >
  ): number {
    const record = store.insertDownload({
      ...d,
      workFolder: null,
      doneBytes: 0,
      status: d.later && !scheduleOpen() ? 'paused' : 'queued',
      engineJobId: null,
      error: null,
      addedAt: now().toISOString(),
      finishedAt: null
    })
    rows.set(record.id, { ...record, ...STOPPED })
    changed = true
    return record.id
  }

  function folderOf(category: Category): string {
    return folderFor(category, {
      baseFolder: store.getSetting('baseFolder'),
      categoryFolders: store.getSetting('categoryFolders')
    })
  }

  /** Files a new download in its folder under a free name, and puts it in the list. */
  async function addRow(d: {
    url: string
    fileName: string
    totalBytes: number | null
    resumable: boolean | null
    validator: string | null
    headers: Record<string, string>
    sourcePage: string | null
    captured: boolean
    mimeType: string | null
    later: boolean
    /** Without it the folder for its type. */
    folder?: string
    /** Without these, the file engine's download. */
    video?: { format: string; cookies?: SiteCookie[] }
  }): Promise<AddResult> {
    const category = categoryFor(d.fileName, store.getSetting('categoryRules'))
    const folder = d.folder ?? folderOf(category)
    let target: string
    try {
      target = uniquePath(folder, d.fileName, isTaken)
    } catch {
      return { ok: false, message: BAD_NAME }
    }

    const id = insertRow({
      url: d.url,
      fileName: path.basename(target),
      folder,
      category,
      totalBytes: d.totalBytes,
      engine: d.video ? 'ytdlp' : 'aria2',
      resumable: d.resumable,
      validator: d.validator,
      note: d.resumable === false ? NO_RESUME_NOTE : null,
      headers: d.headers,
      later: d.later,
      sourcePage: d.sourcePage,
      captured: d.captured,
      mimeType: d.mimeType,
      videoFormat: d.video?.format ?? null,
      torrentHash: null,
      torrentFiles: null,
      torrentStarted: false
    })
    if (d.video?.cookies?.length) logins.set(id, d.video.cookies)
    // The address of a download from a browser has answered with its file a moment ago.
    await (d.captured ? startJustAsked(id) : finish([id]))
    return { ok: true, id }
  }

  /**
   * Whether a torrent is in the list and not done, other than as this row. One that is on its
   * way out does not count.
   */
  function isListed(hash: string, besides?: number): boolean {
    return visible().some(
      (row) => row.torrentHash === hash && row.status !== 'done' && row.id !== besides
    )
  }

  /** Starts a download from a browser whose address has just answered with its file. */
  async function startJustAsked(id: number): Promise<void> {
    justAsked.add(id)
    try {
      await finish([id])
    } finally {
      // Not started, because it waits its turn or for the schedule: that start asks again.
      justAsked.delete(id)
    }
  }

  /** Why a row that was to start at once did not, or null when nothing went wrong. */
  function startFailure(id: number): string | null {
    const row = rows.get(id)
    return row !== undefined && row.status === 'failed' ? (row.error ?? 'Download failed') : null
  }

  /**
   * A row is removed and its files stay, but its file is in a folder of the unfinished folder.
   * A whole file goes to its place, where the owner will look for it. A part of one is of no use
   * without the engine's notes, which go too: it goes with its folder.
   */
  async function keepOrDropWork(row: DownloadRow): Promise<string | null> {
    const work = row.workFolder
    if (work === null) return null
    // A job that ended just as the row was removed has no last count, and its file is whole:
    // the engine's notes are gone and the file is as long as the download. A part has its notes,
    // and is of no use alone. What is kept in doubt is a file, and not a loss.
    const asLongAsTheDownload =
      row.totalBytes !== null &&
      files.size?.(workPath(row)) === row.totalBytes &&
      !engines.get(row.engine)?.hasLeftovers(jobFile(row))
    if (!wholeFileWaits(row) && !asLongAsTheDownload) {
      await deleteOwnFile(row)
      return null
    }
    try {
      await placeFile(row, work)
    } catch (err) {
      // The file is where it was, and nothing says so unless the row does: it stays.
      return whyNotMoved(err)
    }
    await files.removeFolder?.(work).catch(() => {})
    return null
  }

  async function removeRows(ids: number[], deleteFiles: boolean): Promise<void> {
    const failures: string[] = []
    const stranded: string[] = []
    for (const row of selected(ids)) {
      const id = row.id
      removing.add(id)
      logins.delete(id)
      changed = true
      enqueue(id, async () => {
        // Why a whole file could not be put in its place, when the files stay.
        let notMoved: string | null = null
        try {
          await cancelJob(row)
          if (isTorrent(row)) {
            await (deleteFiles ? torrentRows.deleteFiles(row, 'own') : torrentRows.leaveFiles(row))
          } else {
            // Where the engine's notes are is where the file was, and not where it will be.
            const file = jobFile(row)
            if (deleteFiles) await deleteOwnFile(row)
            else if (row.workFolder !== null) notMoved = await keepOrDropWork(row)
            // What the engine keeps to carry on goes with an unfinished row, also when its file
            // stays.
            if (notMoved === null && (deleteFiles || row.status !== 'done')) {
              await discardLeftovers(row, file)
            }
          }
        } catch {
          failures.push(row.fileName)
        } finally {
          if (notMoved !== null) {
            // The file is still in its folder of the unfinished folder, and a row that goes would
            // leave it there with nobody to say so: the row stays, with the reason, and Retry
            // moves the file again.
            removing.delete(id)
            save(
              row,
              {
                status: 'failed',
                error: `Could not move the file to ${row.folder}: ${notMoved}`,
                engineJobId: null
              },
              STOPPED
            )
            stranded.push(row.fileName)
            pump()
          } else {
            // The row goes even if its file could not be deleted.
            store.deleteDownloads([id])
            rows.delete(id)
            removing.delete(id)
            progressSavedAt.delete(id)
            fromZero.delete(id)
            finishedFiles.delete(id)
            begun.delete(id)
            torrentRows.forget(id)
          }
        }
      })
    }
    await finish(ids)
    for (const id of ids) if (!rows.has(id)) work.delete(id)
    if (stranded.length > 0) {
      throw new Error(
        `Could not move ${stranded.join(', ')} to the download folder, so the list keeps ` +
          `${stranded.length === 1 ? 'it' : 'them'}`
      )
    }
    if (failures.length > 0) throw new Error(`Could not delete ${failures.join(', ')}`)
  }

  return {
    async start() {
      for (const [kind, engine] of engines) engineStatus.set(kind, engine.status())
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
        // The app may have ended before the marks of what is there were on. A row that is to run
        // again gets them with its first progress, and its start does not wait for them.
        if (row.status === 'paused' || row.status === 'failed') markStopped(row)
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
      let mimeType: string | null = null
      if (url.protocol === 'ftp:') {
        fileName = cleanFileName(nameFromAddress(url))
      } else {
        const first = await probe(url.href, {})
        if (deps.offerFor) {
          try {
            const offered = await deps.offerFor(url.href, first)
            if (offered !== null) return offered
          } catch {
            // A hook that fails leaves the add as a plain download.
          }
        }
        if (!first.ok) return { ok: false, message: first.reason }
        ;({ fileName, totalBytes, resumable, validator, mimeType } = first)
      }
      return addRow({
        url: url.href,
        fileName,
        totalBytes,
        resumable,
        validator,
        headers: {},
        sourcePage: null,
        captured: false,
        mimeType,
        later,
        folder: options.folder
      })
    },

    async addVideo(d) {
      if (webAddress(d.url) === null) return { ok: false, message: VIDEO_REFUSED }
      if (d.format.trim() === '') return { ok: false, message: NO_QUALITY }
      const headers: Record<string, string> = {}
      for (const name of VIDEO_HEADERS) {
        const value = d.headers?.[name]
        if (value) headers[name] = value
      }
      return addRow({
        url: d.url,
        fileName: videoFileName(d.title),
        totalBytes: d.totalBytes,
        resumable: null,
        validator: null,
        headers,
        sourcePage: pageAddress(d.sourcePage ?? null)?.href ?? null,
        captured: false,
        mimeType: 'video/mp4',
        later: d.later === true,
        folder: d.folder,
        video: { format: d.format, cookies: d.cookies }
      })
    },

    async addTorrent(d) {
      const { torrents } = deps
      if (!torrents) return { ok: false, message: TORRENT_REFUSED }
      const folder = d.folder ?? folderOf('torrents')
      let target: string | null = null
      for (;;) {
        // Looked at again after each wait: another add may have come first.
        if (isListed(d.hash)) return { ok: false, message: TORRENT_LISTED }
        if (target !== null && !isTaken(target)) break
        try {
          target = freePlace(folder, d, isTaken)
        } catch {
          return { ok: false, message: BAD_NAME }
        }
        try {
          await torrents.layout({
            torrentHash: d.hash,
            torrentFiles: d.select,
            folder,
            fileName: path.basename(target)
          })
        } catch (err) {
          return { ok: false, message: messageOf(err) }
        }
      }
      const id = insertRow({
        url: magnetFor(d.hash, d.name),
        fileName: path.basename(target),
        folder,
        category: 'torrents',
        totalBytes: d.bytes,
        engine: 'aria2',
        resumable: true,
        validator: null,
        note: null,
        headers: {},
        later: d.later === true,
        sourcePage: null,
        captured: false,
        mimeType: null,
        videoFormat: null,
        torrentHash: d.hash,
        torrentFiles: d.select,
        torrentStarted: false
      })
      await finish([id])
      return { ok: true, id }
    },

    async addCaptured(d) {
      const asked = webAddress(d.url)
      if (asked === null) return { ok: false, message: UNUSABLE }
      const cookieSite = asked.origin
      const page = pageAddress(d.sourcePage)
      const asker = d.referrer == null ? page : pageAddress(d.referrer)

      /** What a request to this address carries. The cookie goes to the site it was given for only. */
      function headersFor(target: URL, cookie: string): Record<string, string> {
        const headers: Record<string, string> = {}
        const referer = refererFor(asker, target)
        if (referer !== null) headers.Referer = referer
        if (d.userAgent !== '') headers['User-Agent'] = d.userAgent
        if (cookie !== '' && target.origin === cookieSite) headers.Cookie = cookie
        return headers
      }

      const first = await probe(asked.href, headersFor(asked, d.cookie), CAPTURE_PROBE_MS)
      if (!first.ok) return { ok: false, message: first.reason }
      if (d.expect && isAnotherFile(first, d.expect)) return { ok: false, message: DIFFERENT_FILE }
      const found = webAddress(first.finalUrl)
      if (found === null) return { ok: false, message: UNUSABLE }

      let fileName = first.fileName
      if (d.expect && path.extname(fileName) === '') {
        // The server names it without an ending: the browser's name says what kind of file it is.
        const told = cleanFileName(d.expect.fileName)
        if (path.extname(told) !== '') fileName = told
      }
      const headers = headersFor(found, d.cookie)
      if (headers.Cookie !== undefined && secrets) headers.Cookie = secrets.seal(headers.Cookie)
      const sourcePage = page?.href ?? null
      const later = d.later === true

      const waiting = expiredRowFor(sourcePage, first, fileName)
      if (waiting) {
        // The same file from the same page: the row that waited for it carries on with what it has.
        save(waiting, {
          url: found.href,
          headers,
          resumable: first.resumable,
          note: first.resumable === false ? NO_RESUME_NOTE : null,
          status: later && !scheduleOpen() ? 'paused' : 'queued',
          later,
          error: null
        })
        await startJustAsked(waiting.id)
        // The row stays, with the reason: it has a part of the file, and can be tried again.
        const failure = startFailure(waiting.id)
        if (failure !== null) return { ok: false, message: failure }
        return { ok: true, id: waiting.id, continued: true }
      }
      const added = await addRow({
        url: found.href,
        fileName,
        totalBytes: first.totalBytes,
        resumable: first.resumable,
        validator: first.validator,
        headers,
        sourcePage,
        captured: true,
        mimeType: first.mimeType,
        later
      })
      if (!added.ok) return added
      const failure = startFailure(added.id)
      if (failure === null) return added
      // Nothing of it was written, and the browser keeps its own download: no row is left.
      await removeRows([added.id], false)
      return { ok: false, message: failure }
    },

    async pause(ids) {
      for (const row of selected(ids)) pauseRow(row)
      await finish(ids)
    },

    async resume(ids) {
      for (const row of selected(ids)) {
        if (row.status !== 'paused') continue
        save(row, { status: 'queued', later: false })
        torrentRows.startedByHand(row.id)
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
          if (row.status !== 'paused' && row.status !== 'failed') continue
          save(row, { status: 'queued', error: null })
          torrentRows.startedByHand(row.id)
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
        if (row.status !== 'failed') continue
        save(row, { status: 'queued', error: null, later: false })
        torrentRows.startedByHand(row.id)
      }
      await finish(ids)
    },

    async restart(ids) {
      let refused = false
      for (const row of selected(ids)) {
        if (row.torrentHash !== null && isListed(row.torrentHash, row.id)) {
          // The engine runs no torrent twice: its files would be gone, and nothing would start.
          refused = true
          continue
        }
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
        torrentRows.startedByHand(row.id)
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
            markStopped(row)
          } finally {
            pump()
            announce()
          }
        })
      }
      await finish(ids)
      if (refused) throw new Error(TORRENT_RUNS)
    },

    remove: removeRows,

    clearFinished() {
      const cleared = store.deleteFinished()
      for (const row of [...rows.values()]) {
        if (row.status === 'done' && !removing.has(row.id)) {
          rows.delete(row.id)
          work.delete(row.id)
          finishedFiles.delete(row.id)
          torrentRows.forget(row.id)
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
