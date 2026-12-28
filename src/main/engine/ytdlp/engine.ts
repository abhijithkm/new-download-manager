/** The Engine that downloads video: one yt-dlp.exe per job, read line by line. */
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { lstat, mkdir, readdir, rename, rm, rmdir, stat, unlink } from 'node:fs/promises'
import { win32 as path } from 'node:path'
import type { SiteCookie } from '../../../shared/capture'
import type { EngineStatus } from '../../../shared/types'
import type { Engine, EngineEvent, EngineJobSpec, JobFile } from '../engine'
import {
  inspectArgs,
  jobArgs,
  madeFileFor,
  partsIn,
  UPDATE_ARGS,
  VERSION_ARGS,
  workFolderFor,
  type ToolPaths
} from './args'
import { cookieFileText } from './cookies'
import {
  createTally,
  hasError,
  isLostPiece,
  parseProgress,
  reasonFor,
  versionFrom,
  type Failure,
  type ProgressLine,
  type Tally
} from './output'
import { collect, type Collected, type StartTool, type ToolRun } from './process'

export interface YtdlpDeps {
  /** The yt-dlp.exe that is run. */
  exe: string
  tools: ToolPaths
  /** The engine's own folder. It keeps temp\, cookies\ and jobs.json there. */
  dataFolder: string
  start: StartTool
  endTree(pid: number): Promise<void>
  imageOf(pid: number): Promise<string | null>
  /** Resolves this many milliseconds later. Without it, a timer. */
  wait?: (ms: number) => Promise<void>
}

export type YtdlpEngine = Engine & {
  /** The version the program gave at init, or null. */
  version(): string | null
  /** Whether one of its programs is running. A paused job has none. */
  busy(): boolean
  /**
   * What yt-dlp says about an address. Never rejects. extra is what a browser adds. yt-dlp repeats
   * the cookies in its answer: only what is known to hold none may go on from there.
   */
  ask(
    url: string,
    extra?: { headers?: Record<string, string>; cookies?: SiteCookie[] }
  ): Promise<Asked>
  /** Keeps the engine from starting anything until the returned function is called; its status is 'restarting' meanwhile. Throws while busy. */
  hold(): () => void
  /** Runs the program's self-update. Rejects unless the engine is held. */
  selfUpdate(): Promise<Collected>
}

/** What yt-dlp said about an address, or why it has no answer. */
export type Asked = { ok: true; answer: unknown } | ({ ok: false } & Failure)

const NOT_READY = 'Video engine is not ready'
const COULD_NOT_START = 'Video engine could not start'
const UPDATING = 'The video engine is being updated. Try again in a moment.'
const TOO_LONG = 'The site took too long to answer'
const NOT_READ = "The site's answer could not be read"
const ASK_TIMEOUT_MS = 60000
const ASK_MAX_BYTES = 52428800
const UPDATE_TIMEOUT_MS = 180000
const UPDATE_MAX_BYTES = 1048576
const STOPPED = 'Video engine stopped unexpectedly'
const FAILED = 'Video download failed'
const ANOTHER = 'Another file has this name now. Move it away, then choose Retry.'
const LIVE = 'Live streams are not supported'
const VERSION_TIMEOUT_MS = 30000
const VERSION_MAX_BYTES = 1048576
const RESTART_TRIES = 3
const RESTART_WAIT_MS = 2000
/** How often a file another program has open is tried again: a finished one moved, a login deleted. */
const MOVE_TRIES = 5
const MOVE_WAIT_MS = 200
/** How long after init a login is looked for that a yt-dlp of a crashed app wrote back. */
const LATE_LOGIN_MS = 300000
/** What Windows answers then: a virus scanner looks at every new file. */
const HELD_OPEN = ['EPERM', 'EACCES', 'EBUSY']
/** How the names of yt-dlp's unfinished files, and of its notes about them, end. */
const PART = '.part'
const NOTE = '.ytdl'
/** The program a noted process number must still belong to before it is ended. */
const IMAGE = 'yt-dlp.exe'
/** What yt-dlp prints when --match-filters left the video out (a live stream). */
const FILTERED = 'does not pass filter'
/** The folders yt-dlp.exe unpacks itself into. */
const UNPACKED = '_MEI'

/** The arguments of a program. cookieFile is there when it gets a login. */
type ArgsWith = (cookieFile?: string) => string[]

interface Job {
  id: string
  /** Its cookies are held here only. A program gets them in a file of its own: see startProgram. */
  spec: EngineJobSpec
  /** The speed limit of its last start or resume. A start after an unexpected end keeps it. */
  limitBps: number | null
  /** <folder>\<fileName>, where the finished file must stand. */
  filePath: string
  workFolder: string
  /** Where yt-dlp looks for a finished file. It may make it under another name: see madeAmong. */
  madeFile: string
  /** How many fragments yt-dlp fetches at once for this job. */
  connections: number
  tally: Tally
  /** The program running for this job; null while paused or waiting. */
  run: ToolRun | null
  paused: boolean
  /** How many times it was started again after an unexplained end. */
  restarts: number
  /** Set while it is about to be started again; cleared to call that off. */
  retry: object | null
  /** What the current run printed. It gives the words for a failure, and decides nothing about files. */
  lastError: string | null
  filtered: boolean
}

/** A program was not started: its login could not be written. */
class LoginNotWritten extends Error {}

function defaultWait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function codeOf(err: unknown): string | undefined {
  return (err as NodeJS.ErrnoException).code
}

function isMissing(err: unknown): boolean {
  return codeOf(err) === 'ENOENT'
}

/** The names of the files directly inside a folder; none for a folder that is not there. */
async function filesIn(folder: string): Promise<string[]> {
  try {
    const entries = await readdir(folder, { withFileTypes: true })
    return entries.filter((entry) => !entry.isDirectory()).map((entry) => entry.name)
  } catch (err) {
    if (isMissing(err)) return []
    throw err
  }
}

/** Deletes one file. One that is not there is fine. */
async function deleteFile(file: string): Promise<void> {
  await unlink(file).catch((err: unknown) => {
    if (!isMissing(err)) throw err
  })
}

/** Deletes the files directly inside a folder. Never goes into a folder inside it. */
async function deleteFilesIn(folder: string): Promise<void> {
  for (const name of await filesIn(folder)) await deleteFile(path.join(folder, name))
}

/**
 * Makes yt-dlp join a stream's pieces again from the ones on disk, which stay. It keeps a note,
 * <x>.ytdl, of how many pieces it has joined in <x>.part. A program that was ended may have noted
 * more than it had written, and carrying on from there leaves a hole in the video. Without the
 * note, all pieces are joined to a part that is still there, some of them twice: so every part
 * goes before any note. The part of a plain file has neither a note nor pieces, and stays.
 * An MP4 that may be half made goes first, while the file that tells so is sure to be there.
 */
async function forgetJoined(folder: string, format: string | null): Promise<void> {
  const names = await filesIn(folder)
  await forgetHalfMade(folder, names, format)
  for (const name of names.filter((n) => n.endsWith(PART))) {
    const note = name.slice(0, -PART.length) + NOTE
    if (names.some((other) => other === note || other.startsWith(`${name}-Frag`))) {
      await deleteFile(path.join(folder, name))
    }
  }
  for (const name of names.filter((n) => n.endsWith(NOTE)))
    await deleteFile(path.join(folder, name))
}

/**
 * Those of the names under which yt-dlp may have made the finished MP4. That is <x>.mp4. For a
 * quality that is one file it is also <x>.MOV.mp4: the file gets the ending its address has, and
 * yt-dlp does not take that off again when it has a capital letter. The two files of a pair are
 * always joined to <x>.mp4, so no other name is one there, <x>.f137.mp4 neither.
 */
function madeAmong(names: string[], folder: string, format: string | null): string[] {
  const stem = path.basename(folder)
  const single = partsIn(format ?? '') === 1
  return names.filter((name) => {
    // For Windows <x>.MP4 is the same name.
    if (name.toLowerCase() === `${stem}.mp4`) return true
    const [first, ending, last, ...more] = name.split('.')
    return single && first === stem && /[A-Z]/.test(ending) && last === 'mp4' && more.length === 0
  })
}

/**
 * yt-dlp makes the MP4 of a video in another kind of file, <x>.webm for one, straight under its
 * last name, and takes an <x>.mp4 that stands there for finished. It removes the original only when
 * the MP4 is whole: while both are there, the MP4 may be half made, and it is made again. A name
 * with a further dot is no original: <x>.f1.webm is the part of a pair, whose MP4 is made under
 * another name first. A whole <x>.MOV.mp4 becomes <x>.mp4, or yt-dlp would fetch the video again.
 */
async function forgetHalfMade(
  folder: string,
  names: string[],
  format: string | null
): Promise<void> {
  const stem = path.basename(folder)
  const made = madeAmong(names, folder, format)
  const hasOriginal = names.some((name) => {
    const [first, ending, ...more] = name.split('.')
    return first === stem && ending && more.length === 0 && ending.toLowerCase() !== 'mp4'
  })
  if (hasOriginal) {
    for (const name of made) await deleteFile(path.join(folder, name))
  } else if (made.length === 1 && made[0].toLowerCase() !== `${stem}.mp4`) {
    await rename(path.join(folder, made[0]), path.join(folder, `${stem}.mp4`))
  }
}

/** The files directly inside a work folder, then the folder and .video-parts when they are empty. */
async function removeWorkFolder(folder: string): Promise<void> {
  await deleteFilesIn(folder)
  try {
    await rmdir(folder)
  } catch {
    return // it holds a folder, or is gone already
  }
  // Fails while another job still has its folder there.
  await rmdir(path.dirname(folder)).catch(() => {})
}

/** The one JSON value a run printed, or undefined when it printed anything else. */
function jsonIn(output: string): unknown {
  try {
    return JSON.parse(output)
  } catch {
    return undefined
  }
}

/** The size of a plain file, or null when there is none. */
async function sizeOf(file: string): Promise<number | null> {
  try {
    const info = await stat(file)
    return info.isFile() ? info.size : null
  } catch {
    return null
  }
}

/** Whether anything has this name. Yes also when that cannot be told: what is there is not touched. */
async function isTaken(file: string): Promise<boolean> {
  try {
    await lstat(file)
    return true
  } catch (err) {
    return !isMissing(err)
  }
}

/** How many fragments these job arguments let yt-dlp fetch at once. */
function connectionsIn(args: string[]): number {
  return Number(args[args.indexOf('--concurrent-fragments') + 1])
}

function tallyFor(spec: EngineJobSpec): Tally {
  return createTally(partsIn(spec.videoFormat ?? ''))
}

/** The video engine. It runs nothing until init. */
export function createYtdlpEngine(deps: YtdlpDeps): YtdlpEngine {
  const wait = deps.wait ?? defaultWait
  const tempFolder = path.join(deps.dataFolder, 'temp')
  const loginFolder = path.join(deps.dataFolder, 'cookies')
  const notePath = path.join(deps.dataFolder, 'jobs.json')
  const env: NodeJS.ProcessEnv = { ...process.env, TEMP: tempFolder, TMP: tempFolder }
  const listeners = new Set<(e: EngineEvent) => void>()
  const jobs = new Map<string, Job>()
  /** Every program of this engine that has not ended yet. */
  const running = new Set<ToolRun>()
  /** The work on a job's files that is under way. Whoever stops the job waits for it. */
  const fileWork = new Map<Job, Promise<void>>()
  /** Process numbers of the job programs that run, as written to jobs.json. */
  const notedPids = new Set<number>()
  /** What the last init found. While held, the status says 'restarting' instead. */
  let state: EngineStatus = 'down'
  let held = false
  let currentVersion: string | null = null
  let limitBps: number | null = null
  let nextId = 1
  /** The first look at the programs a previous run of the app left behind. Every init waits for it. */
  let leftOverPrograms: Promise<void> | null = null
  /** Whether that is over. Until then jobs.json holds what the previous run wrote. */
  let noteChecked = false
  let disposed = false
  let cleaning: Promise<unknown> = Promise.resolve()
  /** Set by an init that found a login: see clearUpLater. */
  let lateLogins: NodeJS.Timeout | undefined

  function emit(event: EngineEvent): void {
    if (disposed) return
    for (const cb of listeners) cb(event)
  }

  function writeNote(): void {
    try {
      writeFileSync(notePath, JSON.stringify({ pids: [...notedPids] }))
    } catch {
      // The note only helps the next start; a job does not fail for it.
    }
  }

  function readNote(): number[] {
    try {
      const data = JSON.parse(readFileSync(notePath, 'utf8')) as { pids?: unknown }
      return Array.isArray(data.pids)
        ? data.pids.filter((pid): pid is number => Number.isInteger(pid) && pid > 0)
        : []
    } catch {
      return []
    }
  }

  /** Ends the yt-dlp programs a previous run of the app left behind. */
  async function endLeftOverPrograms(): Promise<void> {
    for (const pid of new Set(readNote())) {
      // The app quits: the note stays as it is, for its next start.
      if (disposed) return
      try {
        if ((await deps.imageOf(pid))?.toLowerCase() === IMAGE) await deps.endTree(pid)
      } catch {
        // A number that cannot be looked at is left alone.
      }
    }
    if (disposed) return
    noteChecked = true
    writeNote()
  }

  /** Removes the folders yt-dlp.exe unpacked itself into, when none of its programs runs. */
  async function removeUnpackedFolders(): Promise<void> {
    let entries
    try {
      entries = await readdir(tempFolder, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (running.size > 0) return
      if (!entry.isDirectory() || !entry.name.startsWith(UNPACKED)) continue
      await rm(path.join(tempFolder, entry.name), { recursive: true, force: true }).catch(() => {})
    }
  }

  /**
   * Deletes the files of logins that ended programs left behind, when none of its programs runs.
   * Says whether there were any.
   */
  async function removeOldLogins(): Promise<boolean> {
    const names = await filesIn(loginFolder).catch(() => [])
    for (const name of names) {
      if (running.size > 0) break
      await deleteFile(path.join(loginFolder, name)).catch(() => {})
    }
    return names.length > 0
  }

  /** Says whether there was a login. */
  async function removeLeftBehind(): Promise<boolean> {
    const hadLogin = await removeOldLogins()
    await removeUnpackedFolders()
    return hadLogin
  }

  function clearUp(): void {
    cleaning = cleaning.then(removeLeftBehind)
  }

  /**
   * A login found at init is of an app that crashed. Its yt-dlp may run on unseen, and writes the
   * file back when it ends. Not done with wait: dispose could not take that back.
   */
  function clearUpLater(): void {
    clearTimeout(lateLogins)
    lateLogins = setTimeout(clearUp, LATE_LOGIN_MS)
    lateLogins.unref()
  }

  /** The first try is made before this returns. A file that stays open is left to removeOldLogins. */
  async function deleteLogin(file: string): Promise<void> {
    for (let again = 0; ; again++) {
      try {
        return unlinkSync(file)
      } catch (err) {
        if (isMissing(err) || again === MOVE_TRIES) return
      }
      await wait(MOVE_WAIT_MS)
    }
  }

  /** Writes a login into a new file. Throws when it cannot, and leaves nothing of it then. */
  function writeLogin(file: string, login: string): void {
    try {
      mkdirSync(loginFolder, { recursive: true })
      // Never over a file that is there.
      writeFileSync(file, login, { flag: 'wx' })
    } catch (err) {
      if (codeOf(err) !== 'EEXIST') void deleteLogin(file)
      throw new LoginNotWritten(COULD_NOT_START, { cause: err })
    }
  }

  /**
   * Starts the program. A login, as cookieFileText gives it, goes to it in a file of its own, which
   * is there for exactly as long as the program is: yt-dlp writes it back when it ends. No program
   * starts without its login.
   */
  function startProgram(argsWith: ArgsWith, login: string | null): ToolRun {
    if (login === null) return deps.start(deps.exe, argsWith(), env)
    const file = path.join(loginFolder, `${randomUUID().replaceAll('-', '')}.txt`)
    const args = argsWith(file)
    writeLogin(file, login)
    let run: ToolRun
    try {
      run = deps.start(deps.exe, args, env)
    } catch (err) {
      void deleteLogin(file)
      throw err
    }
    // Asked for first, so whoever hears of the end after this finds the file gone.
    void run.ended.then(() => {
      const deleted = deleteLogin(file)
      cleaning = cleaning.then(() => deleted)
    })
    return run
  }

  function track(run: ToolRun): void {
    running.add(run)
    if (run.pid !== null && !disposed) {
      notedPids.add(run.pid)
      writeNote()
    }
  }

  function forget(run: ToolRun): void {
    running.delete(run)
    if (disposed) return
    if (run.pid !== null && notedPids.delete(run.pid)) writeNote()
    if (running.size === 0) clearUp()
  }

  /** Runs the program once and keeps what it wrote. It counts as busy until it ends. */
  async function runOnce(
    argsWith: ArgsWith,
    timeoutMs: number,
    maxBytes: number,
    login: string | null = null
  ): Promise<Collected> {
    const run = startProgram(argsWith, login)
    running.add(run)
    void run.ended.then(() => forget(run))
    return collect(run, { timeoutMs, maxBytes })
  }

  async function askVersion(): Promise<string | null> {
    const result = await runOnce(() => VERSION_ARGS, VERSION_TIMEOUT_MS, VERSION_MAX_BYTES)
    return result.code === 0 ? versionFrom(result.out) : null
  }

  function status(): EngineStatus {
    return held ? 'restarting' : state
  }

  function busy(): boolean {
    return running.size > 0 || [...jobs.values()].some((job) => job.retry !== null)
  }

  /** The exit code decides: a failed run prints null, which is not an answer. */
  function answerOf(result: Collected, cookies?: SiteCookie[]): Asked {
    if (result.timedOut) return { ok: false, reason: TOO_LONG }
    if (result.code === 0) {
      const answer = jsonIn(result.out)
      if (answer !== undefined) return { ok: true, answer }
    }
    if (hasError(result.err)) return { ok: false, ...reasonFor(result.err, cookies) }
    return { ok: false, reason: NOT_READ }
  }

  function connectionsFor(job: Job, line: ProgressLine): number {
    const fragments = line.fragmentCount
    return fragments !== null && fragments > 1 ? Math.min(job.connections, fragments) : 1
  }

  function read(job: Job, from: 'out' | 'err', line: string): void {
    if (from === 'err') {
      if (!line.trimStart().startsWith('ERROR:')) return
      // That the stream was given up comes last; the error before it says why.
      if (job.lastError === null || !isLostPiece(line)) job.lastError = line
      return
    }
    const progress = parseProgress(line)
    if (progress) {
      const { doneBytes, totalBytes } = job.tally.add(progress)
      emit({
        type: 'progress',
        jobId: job.id,
        doneBytes,
        totalBytes,
        speedBps: progress.speedBps ?? 0,
        connections: connectionsFor(job, progress)
      })
      return
    }
    if (line.includes(FILTERED)) job.filtered = true
  }

  function launch(job: Job): void {
    job.lastError = null
    job.filtered = false
    // A new program counts every part from its start again.
    job.tally = tallyFor(job.spec)
    const { spec, limitBps } = job
    const argsWith: ArgsWith = (cookieFile) =>
      jobArgs(spec, { tools: deps.tools, limitBps, cookieFile })
    job.connections = connectionsIn(argsWith())
    const run = startProgram(argsWith, cookieFileText(spec.cookies ?? [], spec.url))
    job.run = run
    track(run)
    run.onLine((from, line) => {
      if (job.run === run) read(job, from, line)
    })
    void run.ended.then((code) => ended(job, run, code))
  }

  function fail(job: Job, reason: string): void {
    jobs.delete(job.id)
    emit({ type: 'failed', jobId: job.id, reason })
  }

  /** Neither cancelled nor finished, and the app is not quitting. */
  function wanted(job: Job): boolean {
    return !disposed && jobs.get(job.id) === job
  }

  /** Does work on a job's files, after any that is under way for it. */
  function onFiles(job: Job, work: () => Promise<void>): Promise<void> {
    const done = (fileWork.get(job) ?? Promise.resolve()).then(work)
    const settled = done
      .catch(() => {})
      .then(() => {
        if (fileWork.get(job) === settled) fileWork.delete(job)
      })
    fileWork.set(job, settled)
    return done
  }

  async function ended(job: Job, run: ToolRun, code: number | null): Promise<void> {
    forget(run)
    // Stopped on purpose: pause, cancel or dispose took the run away first.
    if (disposed || job.run !== run) return
    job.run = null
    if (code === 0) {
      return onFiles(job, () => finish(job)).catch(() => {
        if (wanted(job)) fail(job, FAILED)
      })
    }
    if (job.lastError !== null) {
      return fail(job, reasonFor(job.lastError, job.spec.cookies).reason)
    }
    if (job.restarts >= RESTART_TRIES) return fail(job, STOPPED)
    job.restarts++
    const token = {}
    job.retry = token
    await wait(RESTART_WAIT_MS)
    await launchAgain(job, token)
  }

  /** Starts the job's program on what an earlier one left, unless the token was taken away. */
  async function launchAgain(job: Job, token: object): Promise<void> {
    const calledOff = (): boolean => !wanted(job) || job.retry !== token
    if (calledOff()) return
    try {
      await onFiles(job, () => forgetJoined(job.workFolder, job.spec.videoFormat))
    } catch {
      // Nothing runs on a note that may be wrong.
      if (!calledOff()) fail(job, FAILED)
      return
    }
    if (calledOff()) return
    job.retry = null
    try {
      launch(job)
    } catch (err) {
      fail(job, err instanceof LoginNotWritten ? COULD_NOT_START : STOPPED)
    }
  }

  /**
   * Exit code 0: the video must stand in the work folder. It is moved out here and nowhere else.
   * When the job is stopped on the way, it goes back, or its own name would be taken the next time.
   * Where more than one file could be the video, none is taken.
   */
  async function finish(job: Job): Promise<void> {
    const names = await filesIn(job.workFolder)
    const [name, ...others] = madeAmong(names, job.workFolder, job.spec.videoFormat)
    const made = name && others.length === 0 ? path.join(job.workFolder, name) : null
    const size = made === null ? null : await sizeOf(made)
    if (!wanted(job)) return
    if (made === null || size === null) return fail(job, job.filtered ? LIVE : FAILED)
    const problem = await moveOut(job, made)
    if (problem !== null) {
      if (wanted(job)) fail(job, problem)
      return
    }
    if (wanted(job)) await removeWorkFolder(job.workFolder).catch(() => {})
    if (!wanted(job)) return moveBack(job)
    jobs.delete(job.id)
    emit({ type: 'done', jobId: job.id, filePath: job.filePath, totalBytes: size })
  }

  /** Gives the finished file the row's name, never over a file that has it. Null, or why it could not. */
  async function moveOut(job: Job, made: string): Promise<string | null> {
    for (let again = 0; ; again++) {
      const taken = await isTaken(job.filePath)
      // Nobody hears the reason of a job that was stopped.
      if (!wanted(job)) return FAILED
      if (taken) return ANOTHER
      try {
        await rename(made, job.filePath)
        return null
      } catch (err) {
        if (!HELD_OPEN.includes(codeOf(err) ?? '') || again === MOVE_TRIES) return FAILED
      }
      await wait(MOVE_WAIT_MS)
    }
  }

  /** Only for a file moveOut has moved. */
  async function moveBack(job: Job): Promise<void> {
    try {
      await mkdir(job.workFolder, { recursive: true })
      await rename(job.filePath, job.madeFile)
    } catch {
      // It stays under the row's name.
    }
  }

  function workFolderOf(file: JobFile): string {
    return workFolderFor(path.join(file.folder, file.fileName))
  }

  return {
    kind: 'ytdlp',

    async init(): Promise<void> {
      if (disposed) return
      let found: string | null
      try {
        leftOverPrograms ??= endLeftOverPrograms()
        await leftOverPrograms
        await mkdir(tempFolder, { recursive: true })
        const hadLogin = running.size === 0 && (await removeLeftBehind())
        // The app may have quit meanwhile: nothing would end a program started now.
        if (disposed) return
        if (hadLogin) clearUpLater()
        found = await askVersion()
      } catch {
        found = null
      }
      if (disposed) return
      currentVersion = found
      state = found !== null ? 'ready' : 'down'
      emit({ type: 'status', status: status() })
    },

    status,

    version: () => currentVersion,

    busy,

    async ask(url, { headers, cookies } = {}): Promise<Asked> {
      if (held) return { ok: false, reason: UPDATING }
      if (state !== 'ready' || disposed) return { ok: false, reason: COULD_NOT_START }
      try {
        const result = await runOnce(
          (cookieFile) => inspectArgs(url, deps.tools, { headers, cookieFile }),
          ASK_TIMEOUT_MS,
          ASK_MAX_BYTES,
          cookieFileText(cookies ?? [], url)
        )
        return answerOf(result, cookies)
      } catch {
        return { ok: false, reason: COULD_NOT_START }
      }
    },

    hold(): () => void {
      if (busy()) throw new Error('The video engine is busy')
      if (held) throw new Error('The video engine is held already')
      held = true
      emit({ type: 'status', status: status() })
      let released = false
      return () => {
        if (released) return
        released = true
        held = false
        emit({ type: 'status', status: status() })
      }
    },

    async selfUpdate(): Promise<Collected> {
      if (!held || disposed) throw new Error('The video engine must be held for its update')
      return runOnce(() => UPDATE_ARGS, UPDATE_TIMEOUT_MS, UPDATE_MAX_BYTES)
    },

    async start(spec: EngineJobSpec): Promise<string> {
      if (status() !== 'ready') throw new Error(NOT_READY)
      // Throws for a job yt-dlp cannot be given, before any file is touched.
      jobArgs(spec, { tools: deps.tools, limitBps })
      const filePath = path.join(spec.folder, spec.fileName)
      const workFolder = workFolderFor(filePath)
      if (spec.continuePartial) {
        await forgetJoined(workFolder, spec.videoFormat).catch(() => {
          throw new Error(FAILED)
        })
      } else await deleteFilesIn(workFolder)
      await mkdir(workFolder, { recursive: true })
      await mkdir(tempFolder, { recursive: true })
      // A hold may have been taken while the folders were made: the job is not yet busy then.
      if (disposed || held) throw new Error(NOT_READY)
      const job: Job = {
        id: `v${nextId++}`,
        spec,
        limitBps,
        filePath,
        workFolder,
        madeFile: madeFileFor(filePath),
        connections: 1,
        tally: tallyFor(spec),
        run: null,
        paused: false,
        restarts: 0,
        retry: null,
        lastError: null,
        filtered: false
      }
      launch(job)
      jobs.set(job.id, job)
      return job.id
    },

    has: (jobId) => jobs.has(jobId),

    // yt-dlp says how much there is and how fast it comes, which every progress event tells.
    details: async () => null,

    async pause(jobId): Promise<void> {
      const job = jobs.get(jobId)
      if (!job || job.paused) return
      job.paused = true
      job.retry = null
      const run = job.run
      job.run = null
      await run?.stop()
      // A video that is just being moved out is finished, and the job is gone then.
      await fileWork.get(job)
    },

    async resume(jobId): Promise<void> {
      const job = jobs.get(jobId)
      if (!job || !job.paused || disposed) return
      // Nothing starts while the engine is held; the job stays paused.
      if (held) throw new Error(NOT_READY)
      // A start of the program like any other: it gets the speed limit that holds now, and with it
      // the number of pieces that come at once.
      job.limitBps = limitBps
      job.paused = false
      // It counts as busy from here on, so no hold comes in between; a pause calls it off.
      const token = {}
      job.retry = token
      await launchAgain(job, token)
    },

    async cancel(jobId): Promise<void> {
      const job = jobs.get(jobId)
      if (!job) return
      jobs.delete(jobId)
      job.retry = null
      const run = job.run
      job.run = null
      await run?.stop()
      await fileWork.get(job)
    },

    async setSpeedLimit(bytesPerSecond): Promise<void> {
      limitBps = bytesPerSecond === null ? null : Math.max(1, Math.round(bytesPerSecond))
    },

    hasLeftovers: (file: JobFile) => existsSync(workFolderOf(file)),

    async discard(file: JobFile): Promise<void> {
      await removeWorkFolder(workFolderOf(file))
    },

    on(cb): () => void {
      listeners.add(cb)
      return () => void listeners.delete(cb)
    },

    async dispose(): Promise<void> {
      disposed = true
      state = 'down'
      held = false
      clearTimeout(lateLogins)
      for (const job of jobs.values()) {
        job.retry = null
        job.run = null
      }
      jobs.clear()
      await Promise.all([...running].map((run) => run.stop()))
      await Promise.all(fileWork.values())
      notedPids.clear()
      if (noteChecked) writeNote()
      await cleaning
      await removeLeftBehind()
    }
  }
}
