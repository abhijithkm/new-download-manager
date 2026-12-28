import { closeSync, existsSync, openSync, readdirSync, readSync, rmSync } from 'node:fs'
import { mkdir, readdir, readFile, rm, stat } from 'node:fs/promises'
import { win32 as path } from 'node:path'
import type { EngineStatus, ServerDetails } from '../../../shared/types'
import { isNotThere, patiently } from '../../files/patiently'
import { numbersOf } from '../../torrent/layout'
import { MAX_TORRENT_BYTES } from '../../torrent/meta'
import {
  controlFileFor,
  JobRefused,
  type Engine,
  type EngineEvent,
  type EngineJobSpec,
  type JobDetails,
  type JobFile,
  type TorrentJob
} from '../engine'
import { isRefusal, reasonFor } from './errors'
import { peerDetails, type Aria2Peer } from './peers'
import { createAria2Process, type TorrentSetup } from './process'
import { connectAria2Rpc, NeverSent, UNREADABLE, type Aria2Rpc } from './rpc'

const POLL_MS = 1000
const RESTART_TRIES = 3
const RESTART_WAIT_MS = 2000
const MAX_CONNECTIONS = 16
const STOP_WAIT_MS = 3000
const STOP_POLL_MS = 50
const DELETE_TRIES = 5

const CONTROL_ENDING = controlFileFor('')
/** As much of a control file as tells which torrent it is for. */
const CONTROL_HEAD_BYTES = 30

const NOT_RUNNING = 'Download engine is not running'
const BAD_NAME = 'That file name cannot be used'
const FAILED = 'Download failed'
const BAD_TORRENT = 'This torrent cannot be downloaded'
const FILE_GONE = "This torrent's file is missing. Add the torrent again, then retry this download."
const FILE_HELD = 'Could not read the torrent file'
const NOBODY_SHARES = 'Nobody is sharing this torrent right now. Try again later.'
const STOPPED_LOOKING = 'Stopped looking'
const BAD_LINK = 'This magnet link cannot be used'
const NO_FOLDER = 'Could not create the folder'
const TOO_BIG = 'This torrent file is too big for this app (16 MB at most)'

/**
 * So many polls in a row without a byte end a torrent: half an hour, at one a second. Else one
 * nobody shares would hold its place in the queue for ever. aria2 has a limit of its own, but
 * that goes by the clock: a PC that wakes from a longer sleep would lose every torrent it was
 * downloading. A PC that sleeps does not poll.
 */
const STOP_AFTER_POLLS = 1800

/**
 * The part of the speed limit from which on it counts as used up. aria2 stays close to a limit:
 * at 20 to 100 KB/s the others used all of it in the median poll, and less than this only in
 * single ones (measured).
 */
const USED_UP = 0.8

/**
 * aria2 tells of its peers only all it knows, with a bit for every piece they have. Of a torrent
 * with more pieces than this that is too much to ask for at every poll, only to count them.
 */
const MAX_PIECES_TO_COUNT_PEERS = 50000

/** How aria2 tells that a job ended. The last is for one that was taken out. */
const ENDINGS = new Set([
  'aria2.onDownloadComplete',
  'aria2.onDownloadError',
  'aria2.onDownloadStop'
])

const PROGRESS_KEYS = [
  'gid',
  'completedLength',
  'totalLength',
  'downloadSpeed',
  'connections',
  'verifiedLength',
  'verifyIntegrityPending',
  'numPieces'
]
const DETAIL_KEYS = [
  'bitfield',
  'numPieces',
  'pieceLength',
  'uploadLength',
  'uploadSpeed',
  'verifiedLength',
  'verifyIntegrityPending'
]
/** Without "files": asked for the files of a torrent, aria2 can end itself. */
const RESULT_KEYS = ['gid', 'status', 'completedLength', 'totalLength', 'errorCode', 'errorMessage']

interface Job {
  filePath: string
  /** Whether aria2 ever reported a size for this job while it ran. */
  totalKnown: boolean
  /** Set for a torrent. */
  torrent?: TorrentJob
  /** The bytes a torrent had at the last poll, and how many polls in a row brought none. */
  quiet?: { bytes: string; polls: number }
  /** The engine takes the torrent out of aria2, because it got no byte for too long. */
  givenUp?: boolean
  /** What was asked for last: a pause (true) or a resume (false). */
  paused?: boolean
}

/** A search for the torrent file a magnet link names. */
export interface TorrentSearch {
  /** The torrent file's bytes. Rejects when the search ends without one. */
  torrent: Promise<Buffer>
  cancel(): void
}

/** What the engine knows of a search that goes on. */
interface Search {
  /** aria2's id for it, once it has one. */
  gid: string | null
  /** Why it ends without a torrent file. The first reason stays. */
  failure: Error | null
  /** Resolves once aria2 has saved the torrent file, or there is a failure. */
  over: Promise<void>
  end(failure: Error | null): void
}

interface Aria2Status {
  gid: string
  status?: string
  completedLength: string
  totalLength: string
  downloadSpeed?: string
  connections?: string
  /** One bit for each piece that is there, as hex. */
  bitfield?: string
  numPieces?: string
  pieceLength?: string
  uploadLength?: string
  uploadSpeed?: string
  /** Only there while aria2 checks what is on the disk. */
  verifiedLength?: string
  /** Only there while that check waits for another one to end. */
  verifyIntegrityPending?: string
  errorCode?: string
  errorMessage?: string
  /** Only a torrent has one, and a search for a torrent. */
  infoHash?: string
  files?: { path: string }[]
}

/** A file, with the servers it is loaded from: one entry for each connection. */
interface Aria2FileServers {
  servers: { currentUri: string; downloadSpeed: string }[]
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function newSearch(): Search {
  const { promise, resolve } = Promise.withResolvers<void>()
  const search: Search = {
    gid: null,
    failure: null,
    over: promise,
    end(failure) {
      search.failure ??= failure
      resolve()
    }
  }
  return search
}

/** The code of an error aria2 itself answered with. Without one the connection to it is gone. */
function codeOf(err: unknown): number | null {
  const { code } = err as { code?: unknown }
  return typeof code === 'number' ? code : null
}

/**
 * How far a running job is. aria2 counts a torrent in whole pieces, which run over the ends
 * of the chosen files. The app counts it in the bytes of those files.
 */
function countOf(job: Job, s: Aria2Status): { doneBytes: number; totalBytes: number | null } {
  const completed = Number(s.completedLength)
  const total = Number(s.totalLength)
  if (!job.torrent) return { doneBytes: completed, totalBytes: total === 0 ? null : total }
  const { bytes } = job.torrent
  return { doneBytes: total === 0 ? 0 : Math.floor((completed * bytes) / total), totalBytes: bytes }
}

/** The connections, put together by server. An address can hold a login: only its host is told. */
function serverDetails(files: Aria2FileServers[]): ServerDetails[] {
  const byHost = new Map<string, ServerDetails>()
  for (const { currentUri, downloadSpeed } of files.flatMap((file) => file.servers)) {
    const host = URL.parse(currentUri)?.hostname
    if (!host) continue
    const server = byHost.get(host) ?? { host, connections: 0, speedBps: 0 }
    server.connections++
    server.speedBps += Number(downloadSpeed)
    byHost.set(host, server)
  }
  return [...byHost.values()]
}

function piecesOf({ bitfield, numPieces, pieceLength }: Aria2Status): JobDetails['pieces'] {
  const count = Number(numPieces ?? 0)
  const bytes = Number(pieceLength ?? 0)
  if (count === 0 || bytes === 0) return null
  // aria2 leaves the bits out while there is not one piece.
  const bits = Buffer.alloc(Math.ceil(count / 8))
  bits.write(bitfield ?? '', 'hex')
  return { bits, count, bytes }
}

/**
 * Whether aria2 still looks through what is on the disk, which can take minutes. Until it is
 * through it counts nothing as there.
 */
function isChecking({ verifiedLength, verifyIntegrityPending }: Aria2Status): boolean {
  return verifiedLength !== undefined || verifyIntegrityPending !== undefined
}

/**
 * Whether the others leave a torrent nothing of the speed limit. aria2 gives a low limit to the
 * download that came first, all of it and for as long as that one runs. Until then it calls
 * nobody for the torrent either: that it has no peer does not mean that nobody shares it.
 */
function isCrowdedOut(s: Aria2Status, active: Aria2Status[], limit: number | null): boolean {
  if (limit === null) return false
  const others = active.filter(({ gid }) => gid !== s.gid)
  const speed = others.reduce((sum, { downloadSpeed }) => sum + Number(downloadSpeed ?? 0), 0)
  return speed >= limit * USED_UP
}

/** Counts the polls in a row in which a torrent got nothing, and answers with their number. */
function quietPolls(job: Job, { completedLength: bytes, downloadSpeed }: Aria2Status): number {
  const isQuiet = job.quiet?.bytes === bytes && Number(downloadSpeed ?? 0) === 0
  job.quiet = { bytes, polls: isQuiet ? job.quiet!.polls + 1 : 0 }
  return job.quiet.polls
}

/** Whether a way from a folder ends below it. The names on it may begin with full stops. */
function leadsInside(way: string): boolean {
  return way !== '' && !path.isAbsolute(way) && way !== '..' && !way.startsWith('..\\')
}

/**
 * Where aria2 is to write each file of a torrent, in its own words: the file's number and its
 * way from dir. aria2 would follow a way that leads out of dir, so every place is looked at.
 */
function indexOut(dir: string, filePath: string, { single, places }: TorrentJob): string[] {
  const ways = places.map((place) => path.relative(dir, place))
  const own = single
    ? places.length === 1 && places[0] === filePath
    : places.length > 0 && ways.every(leadsInside)
  if (!own) throw new JobRefused(BAD_TORRENT)
  return ways.map((way, at) => `${at + 1}=${way.replaceAll('\\', '/')}`)
}

/**
 * The hash of the torrent a control file belongs to. aria2 writes it at the head: two bytes for
 * the version, four of which the last bit says that a hash follows, four for its length, and the
 * hash. Null for the control file of a plain download, and for one that cannot be read. No more
 * than the head is read: what follows it can be megabytes.
 */
function torrentOf(controlFile: string): string | null {
  const head = Buffer.alloc(CONTROL_HEAD_BYTES)
  try {
    const file = openSync(controlFile, 'r')
    try {
      if (readSync(file, head) < head.length) return null
    } finally {
      closeSync(file)
    }
  } catch {
    return null
  }
  const named = (head.readUInt32BE(2) & 1) === 1 && head.readUInt32BE(6) === 20
  return named ? head.toString('hex', 10) : null
}

/** What tells a torrent's control files from others in its folder. Its places, where known. */
type OwnTorrent = Pick<TorrentJob, 'hash'> & Partial<Pick<TorrentJob, 'places'>>

/**
 * The control files aria2 keeps for this file or torrent, as far as they are there. That of a
 * torrent of several files stands in its folder, under the name the torrent gives itself. The
 * owner may have saved another download into that folder: a control file is that one's when its
 * file stands beside it, is none of the torrent's, and the control file names another torrent
 * or none.
 */
function controlFilesOf(filePath: string, torrent?: OwnTorrent): string[] {
  const beside = controlFileFor(filePath)
  const found = existsSync(beside) ? [beside] : []
  if (!torrent) return found
  let inside: string[] = []
  try {
    inside = readdirSync(filePath, { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name)
  } catch {
    // It is no folder, or not there yet.
  }
  // The folder can hold very many files, and mostly no control file: then this is all.
  const controls = inside.filter((name) => name.endsWith(CONTROL_ENDING))
  if (controls.length === 0) return found
  const files = new Set(inside.map((name) => name.toLowerCase()))
  const places = new Set(torrent.places?.map((place) => place.toLowerCase()))
  const own = controls
    .filter((name) => {
      const its = name.slice(0, -CONTROL_ENDING.length).toLowerCase()
      if (!files.has(its) || places.has(path.join(filePath, its).toLowerCase())) return true
      return torrentOf(path.join(filePath, name)) === torrent.hash
    })
    .map((name) => path.join(filePath, name))
  return [...found, ...own]
}

/**
 * Whether all these files are there. Each folder is read once: to ask for 5000 files one by
 * one takes most of a second.
 */
function areThere(files: string[]): boolean {
  const namesIn = new Map<string, Set<string>>()
  return files.every((file) => {
    const folder = path.dirname(file)
    let names = namesIn.get(folder)
    if (names === undefined) {
      try {
        names = new Set(readdirSync(folder).map((name) => name.toLowerCase()))
      } catch {
        return false
      }
      namesIn.set(folder, names)
    }
    return names.has(path.basename(file).toLowerCase())
  })
}

/**
 * Whether aria2 must look through what is on the disk before it carries on with this torrent.
 * It need not when it finds a control file for the torrent, and every chosen file with it. One
 * that names another torrent or none is no help to it, even if it is left over and may be taken
 * away with the torrent. And a control file counts a file that has gone meanwhile as there: the
 * torrent would end as done, with holes. aria2 makes every chosen file as soon as a torrent
 * runs, also an empty one, so after an ordinary pause all of them are there. Of a file nobody
 * chose that is not certain, and it does not matter.
 *
 * A control file that is not to be believed goes. aria2 makes the missing files before it
 * checks: were it cut off then, nothing would tell the next time that they had been gone.
 */
function mustCheck(filePath: string, torrent: TorrentJob): boolean {
  const controls = controlFilesOf(filePath, torrent).filter(
    (file) => torrentOf(file) === torrent.hash
  )
  const chosen = (numbersOf(torrent.select) ?? []).map((n) => torrent.places[n - 1])
  if (controls.length > 0 && areThere(chosen)) return false
  for (const file of controls) {
    try {
      rmSync(file, { force: true })
    } catch {
      // The check goes on beside it.
    }
  }
  return true
}

async function removeControlFiles(filePath: string, torrent?: OwnTorrent): Promise<void> {
  for (const file of controlFilesOf(filePath, torrent)) {
    await patiently(() => rm(file, { force: true }))
  }
}

/** Where a job writes, and what is known of its torrent, if it is one. */
function ownOf({ folder, fileName, torrentHash }: JobFile): [string, OwnTorrent?] {
  return [path.join(folder, fileName), torrentHash ? { hash: torrentHash } : undefined]
}

/** The torrent file a search has saved in its folder. One that is too big is not read. */
async function savedTorrent(folder: string): Promise<Buffer> {
  let torrent: Buffer | null = null
  try {
    const name = (await readdir(folder)).find((entry) => entry.endsWith('.torrent'))
    if (name === undefined) throw new Error('aria2 saved nothing')
    const file = path.join(folder, name)
    if ((await stat(file)).size <= MAX_TORRENT_BYTES) {
      torrent = await patiently(() => readFile(file))
    }
  } catch {
    throw new Error(BAD_LINK)
  }
  if (torrent === null) throw new Error(TOO_BIG)
  return torrent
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

/** Takes a job out of aria2, whatever became of it, and waits until its files are let go. */
async function takeOut(rpc: Aria2Rpc, gid: string): Promise<void> {
  try {
    await rpc.call('aria2.forceRemove', gid)
    await waitUntilStopped(rpc, gid)
  } catch {
    // Already finished or gone; there is nothing left to stop.
  }
  rpc.call('aria2.removeDownloadResult', gid).catch(() => {})
}

/** The Engine that drives a bundled aria2c.exe over its RPC. */
export function createAria2Engine(
  exePath: string,
  { torrents }: { torrents?: TorrentSetup } = {}
): Engine & { pid(): number | null; fetchTorrent(link: string): TorrentSearch } {
  const proc = createAria2Process(exePath, torrents)
  const stopAfterPolls = torrents?.stopAfterPolls ?? STOP_AFTER_POLLS
  const listeners = new Set<(e: EngineEvent) => void>()
  const jobs = new Map<string, Job>()
  /** The searches that go on, each with its answer. The answer comes when its folder is gone. */
  const searches = new Map<Search, Promise<Buffer>>()
  /** The number of the last folder a search was given. */
  let lastFolder = 0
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

  /**
   * How many peers a running torrent is connected to. aria2's own number has those in it that it
   * only tries to reach: measured, 6 with 3 peers.
   */
  async function countPeers(current: Aria2Rpc, s: Aria2Status): Promise<number> {
    const connections = Number(s.connections ?? 0)
    if (connections === 0 || Number(s.numPieces ?? 0) > MAX_PIECES_TO_COUNT_PEERS) {
      return connections
    }
    const peers = await current.call<unknown[]>('aria2.getPeers', s.gid).catch(() => null)
    return peers?.length ?? connections
  }

  async function poll(): Promise<void> {
    const current = rpc
    if (!current || polling) return
    polling = true
    try {
      const active = await current.call<Aria2Status[]>('aria2.tellActive', PROGRESS_KEYS)
      const counts = await Promise.all(
        active.map((s) =>
          jobs.get(s.gid)?.torrent ? countPeers(current, s) : Number(s.connections ?? 0)
        )
      )
      for (const [at, s] of active.entries()) {
        const job = jobs.get(s.gid)
        if (!job || job.givenUp) continue
        // Nothing is told of a torrent that is being checked: the row keeps the count it had.
        if (job.torrent && isChecking(s)) {
          job.quiet = undefined
          continue
        }
        if (s.totalLength !== '0') job.totalKnown = true
        emit({
          type: 'progress',
          jobId: s.gid,
          ...countOf(job, s),
          speedBps: Number(s.downloadSpeed ?? 0),
          connections: counts[at]
        })
        // One that has just been paused is left alone: aria2 would let go of it without a word.
        if (!job.torrent || job.paused) continue
        if (isCrowdedOut(s, active, speedLimit)) {
          // Back to none, and not only left out: the others use less in a single poll now and
          // then, and those would add up over a day.
          job.quiet = undefined
        } else if (quietPolls(job, s) >= stopAfterPolls) {
          job.givenUp = true
          // aria2 tells when it is out, and settle() reports it.
          current.call('aria2.forceRemove', s.gid).catch(() => {})
        }
      }
    } catch {
      // aria2 went away mid-call; its exit is handled by recover().
    } finally {
      polling = false
    }
  }

  /** A search or a job ended. A search is told; a job is reported and forgotten. */
  async function settle(gid: string): Promise<void> {
    const current = rpc
    if (!current) return
    let s: Aria2Status
    try {
      const ask = (...keys: string[]): Promise<Aria2Status> =>
        current.call<Aria2Status>('aria2.tellStatus', gid, keys)
      const { status, infoHash } = await ask('status', 'infoHash')
      // Looked up after a call: a job can end before start() has recorded it.
      const search = [...searches.keys()].find((one) => one.gid === gid)
      if (search) return search.end(status === 'complete' ? null : new Error(BAD_LINK))
      // One the engine took out itself is no longer known.
      if (!jobs.has(gid)) return
      s = await ask(...RESULT_KEYS, ...(infoHash === undefined ? ['files'] : []))
    } catch {
      return
    }
    const job = jobs.get(gid)
    if (!job) return
    jobs.delete(gid)
    current.call('aria2.removeDownloadResult', gid).catch(() => {})

    if (s.status === 'complete' && job.torrent) {
      const { bytes } = job.torrent
      // A torrent whose files were not all chosen keeps its control file. One that cannot be
      // deleted is no reason to call the download anything but done.
      await removeControlFiles(job.filePath, job.torrent).catch(() => {})
      if (disposed) return
      emit({
        type: 'done',
        jobId: gid,
        filePath: job.filePath,
        doneBytes: bytes,
        totalBytes: bytes
      })
    } else if (s.status === 'complete') {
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
        reason: job.givenUp ? NOBODY_SHARES : reasonFor(code, message),
        ...(!job.givenUp && isRefusal(code, message) ? { refused: true } : {})
      })
    }
  }

  /** aria2 is through with a pause. The job goes on if it was resumed before that. */
  function goOnAfterPause(gid: string): void {
    if (jobs.get(gid)?.paused === false) rpc?.call('aria2.unpause', gid).catch(() => {})
  }

  /** Every search ends: the aria2 that ran them is gone. */
  function endSearches(): void {
    for (const search of searches.keys()) search.end(new Error(NOT_RUNNING))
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
      if (ENDINGS.has(method)) void settle(gid)
      if (method === 'aria2.onDownloadPause') goOnAfterPause(gid)
    })
    pollTimer = setInterval(() => void poll(), POLL_MS)
  }

  async function recover(): Promise<void> {
    disconnect()
    endSearches()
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

  /**
   * Starts a torrent. aria2 gets it paused and is asked which torrent it has read before a byte
   * of it moves: one file can say one thing to the app and another to aria2. What goes wrong
   * from there on is held against the torrent, also that aria2 ended: the torrent may be what
   * ended it.
   */
  async function startTorrent(spec: EngineJobSpec, torrent: TorrentJob): Promise<string> {
    const filePath = path.join(spec.folder, spec.fileName)
    const dir = torrent.single ? spec.folder : filePath
    const options = {
      dir,
      'index-out': indexOut(dir, filePath, torrent),
      'select-file': torrent.select,
      pause: 'true',
      ...(spec.continuePartial && mustCheck(filePath, torrent) && { 'check-integrity': 'true' })
    }
    let file: Buffer
    try {
      file = await patiently(() => readFile(torrent.file))
    } catch (err) {
      throw new JobRefused(isNotThere(err) ? FILE_GONE : FILE_HELD, { cause: err })
    }
    const current = connected()
    let gid: string | null = null
    try {
      gid = await current.call<string>('aria2.addTorrent', file.toString('base64'), [], options)
      const read = await current.call<Aria2Status>('aria2.tellStatus', gid, [
        'status',
        'infoHash',
        'errorCode',
        'errorMessage'
      ])
      if (read.status === 'error') {
        throw new JobRefused(reasonFor(read.errorCode ?? '', read.errorMessage ?? ''))
      }
      if (read.infoHash !== torrent.hash) throw new JobRefused(BAD_TORRENT)
      await current.call('aria2.unpause', gid)
    } catch (err) {
      if (gid !== null) await takeOut(current, gid)
      // The connection closes a moment before the end of aria2 is known.
      else if (err instanceof NeverSent) throw new Error(NOT_RUNNING, { cause: err })
      throw err instanceof JobRefused ? err : new JobRefused(BAD_TORRENT, { cause: err })
    }
    jobs.set(gid, { filePath, totalKnown: false, torrent })
    return gid
  }

  /**
   * The answer to a start, unless the engine is disposed of first. Then there is none: the
   * stored row stays "running", and the next start of the app puts it back in the queue. An
   * answer would leave the owner a list of failed rows after a quit.
   */
  function unlessDisposed(started: Promise<string>): Promise<string> {
    return new Promise((resolve) => {
      const settled = (): void => {
        if (!disposed) resolve(started)
      }
      started.then(settled, settled)
    })
  }

  /** A folder for one search. One that is there already is not the engine's to remove. */
  async function newFolder(parent: string): Promise<string> {
    for (;;) {
      const folder = path.join(parent, String(++lastFolder))
      const made = await mkdir(folder, { recursive: true }).catch(() => {
        throw new Error(NO_FOLDER)
      })
      // mkdir names what it made: nothing, when the folder was there.
      if (made !== undefined) return folder
    }
  }

  /** Lets aria2 look for a torrent file and save it in this folder, and reads it. */
  async function lookInto(
    folder: string,
    link: string,
    search: Search,
    current: Aria2Rpc
  ): Promise<Buffer> {
    // Told to stop before it began: the link's trackers are not to hear of it.
    if (search.failure) throw search.failure
    try {
      search.gid = await current.call<string>('aria2.addUri', [link], {
        dir: folder,
        'bt-metadata-only': 'true',
        'bt-save-metadata': 'true'
      })
    } catch (err) {
      throw new Error(codeOf(err) === null ? NOT_RUNNING : BAD_LINK, { cause: err })
    }
    await search.over
    if (search.failure) throw search.failure
    return savedTorrent(folder)
  }

  /** Runs a search to its end. By the time it is answered its folder is gone. */
  async function look(link: string, search: Search): Promise<Buffer> {
    const current = connected()
    if (!torrents) throw new Error(NOT_RUNNING)
    const folder = await newFolder(path.join(torrents.folder, 'incoming'))
    const found = await lookInto(folder, link, search, current).catch((err: Error) => err)
    if (search.gid !== null) await takeOut(current, search.gid)
    await rm(folder, { recursive: true, force: true, maxRetries: DELETE_TRIES }).catch(() => {})
    // One that was told to stop has found nothing, even if its file was just being read.
    if (search.failure) throw search.failure
    if (found instanceof Error) throw found
    return found
  }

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
      if (spec.torrent) return unlessDisposed(startTorrent(spec, spec.torrent))
      const connections = String(
        Math.min(MAX_CONNECTIONS, Math.max(1, Math.round(spec.connections)))
      )
      const options = {
        dir: spec.folder,
        out: spec.fileName,
        split: connections,
        'max-connection-per-server': connections,
        continue: spec.continuePartial ? 'true' : 'false',
        header: Object.entries(spec.headers).map(([name, value]) => `${name}: ${value}`)
      }
      const gid = await connected()
        .call<string>('aria2.addUri', [spec.url], options)
        .catch((err: unknown) => {
          if (codeOf(err) !== UNREADABLE) throw err
          // aria2 cannot read half a character, wherever it stands, and could not the next time.
          const isTheName = !spec.fileName.isWellFormed()
          throw new JobRefused(isTheName ? BAD_NAME : FAILED, { cause: err })
        })
      jobs.set(gid, { filePath: path.join(spec.folder, spec.fileName), totalKnown: false })
      return gid
    },

    has: (jobId) => jobs.has(jobId),

    async details(jobId) {
      const current = rpc
      const job = jobs.get(jobId)
      if (!current || !job) return null
      const isTorrent = job.torrent !== undefined
      try {
        // aria2 names no servers of a job that does not run.
        const [s, peers, files] = await Promise.all([
          current.call<Aria2Status>('aria2.tellStatus', jobId, DETAIL_KEYS),
          isTorrent ? current.call<Aria2Peer[]>('aria2.getPeers', jobId) : [],
          isTorrent
            ? []
            : current.call<Aria2FileServers[]>('aria2.getServers', jobId).catch(() => [])
        ])
        const checking = isChecking(s)
        const pieces = checking ? null : piecesOf(s)
        return {
          checking,
          pieces,
          sent: isTorrent
            ? { bytes: Number(s.uploadLength ?? 0), bps: Number(s.uploadSpeed ?? 0) }
            : null,
          peers: isTorrent ? peers.map((peer) => peerDetails(peer, pieces?.count ?? 0)) : null,
          servers: isTorrent ? null : serverDetails(files)
        }
      } catch {
        // The job ended meanwhile, or aria2 did.
        return null
      }
    },

    async pause(jobId) {
      const current = connected()
      const job = jobs.get(jobId)
      if (job) job.paused = true
      await current.call('aria2.forcePause', jobId)
      await waitUntilStopped(current, jobId)
    },

    async resume(jobId) {
      const current = connected()
      const job = jobs.get(jobId)
      if (job) job.paused = false
      const calls: Promise<unknown>[] = []
      if (job?.torrent) {
        // A paused torrent may have no control file: aria2 cannot write one at a very long path,
        // and writes none while it checks. It then goes on only if it checks what is there. With
        // one, and all its files, it need not, not even if it had to at the start.
        const check = mustCheck(job.filePath, job.torrent)
        job.quiet = undefined
        calls.push(current.call('aria2.changeOption', jobId, { 'check-integrity': String(check) }))
      }
      // Both go out at once, and aria2 takes them in turn: nothing comes between them.
      const goesOn = current.call('aria2.unpause', jobId).catch(async () => {
        // aria2 pauses a torrent whose check waits for that of another only when its turn comes,
        // perhaps minutes later. Until then it refuses to go on with the torrent, and to take it
        // anew. As long as it knows the job, goOnAfterPause() has it go on then.
        await current.call('aria2.tellStatus', jobId, ['status'])
      })
      await Promise.all([...calls, goesOn])
    },

    async cancel(jobId) {
      if (jobs.delete(jobId) && rpc) await takeOut(rpc, jobId)
    },

    async setSpeedLimit(bytesPerSecond) {
      speedLimit = bytesPerSecond === null ? null : Math.max(1, Math.round(bytesPerSecond))
      // While aria2 is not up there is nothing to tell; connect() applies it.
      if (rpc && state === 'ready') await applySpeedLimit(rpc)
    },

    // aria2 carries on with a partial file only beside its control file.
    hasLeftovers: (file: JobFile) => controlFilesOf(...ownOf(file)).length > 0,

    discard: (file: JobFile) => removeControlFiles(...ownOf(file)),

    fetchTorrent(link) {
      const search = newSearch()
      const torrent = look(link, search)
      searches.set(search, torrent)
      void torrent.catch(() => {}).then(() => searches.delete(search))
      return { torrent, cancel: () => search.end(new Error(STOPPED_LOOKING)) }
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
      // Told only now: an aria2 that still ran could write into the folders they remove.
      endSearches()
      await Promise.allSettled(searches.values())
    },

    pid: () => proc.pid()
  }
}
