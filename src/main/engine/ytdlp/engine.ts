/** The Engine that downloads video: one yt-dlp.exe per job, read line by line. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { mkdir, readdir, rename, rm, rmdir, stat, unlink } from 'node:fs/promises'
import { win32 as path } from 'node:path'
import type { EngineStatus } from '../../../shared/types'
import type { Engine, EngineEvent, EngineJobSpec, JobFile } from '../engine'
import {
  inspectArgs,
  jobArgs,
  partsIn,
  UPDATE_ARGS,
  VERSION_ARGS,
  workFolderFor,
  type ToolPaths
} from './args'
import {
  createTally,
  hasError,
  parseFileLine,
  parseProgress,
  reasonFor,
  versionFrom,
  type ProgressLine,
  type Tally
} from './output'
import { collect, type Collected, type StartTool, type ToolRun } from './process'

export interface YtdlpDeps {
  /** The yt-dlp.exe that is run. */
  exe: string
  tools: ToolPaths
  /** The engine's own folder. It keeps temp\ and jobs.json there. */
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
  /** What yt-dlp says about an address. Never rejects. */
  ask(url: string): Promise<Asked>
  /** Keeps the engine from starting anything until the returned function is called; its status is 'restarting' meanwhile. Throws while busy. */
  hold(): () => void
  /** Runs the program's self-update. Rejects unless the engine is held. */
  selfUpdate(): Promise<Collected>
}

export type Asked = { ok: true; answer: unknown } | { ok: false; reason: string; protected?: true }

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
const LIVE = 'Live streams are not supported'
const VERSION_TIMEOUT_MS = 30000
const VERSION_MAX_BYTES = 1048576
const RESTART_TRIES = 3
const RESTART_WAIT_MS = 2000
/** The program a noted process number must still belong to before it is ended. */
const IMAGE = 'yt-dlp.exe'
/** What yt-dlp prints when --match-filters left the video out (a live stream). */
const FILTERED = 'does not pass filter'
/** The folders yt-dlp.exe unpacks itself into. */
const UNPACKED = '_MEI'

interface Job {
  id: string
  spec: EngineJobSpec
  args: string[]
  /** <folder>\<fileName>, where the finished file must stand. */
  filePath: string
  workFolder: string
  /** How many fragments yt-dlp fetches at once for this job. */
  connections: number
  tally: Tally
  /** The program running for this job; null while paused or waiting. */
  run: ToolRun | null
  paused: boolean
  /** How many times it was started again after an unexplained end. */
  restarts: number
  /** Set while it waits to be started again; cleared to call that off. */
  retry: object | null
  /** What the current run printed that decides how it ended. */
  lastError: string | null
  namedFile: string | null
  filtered: boolean
}

function defaultWait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function isMissing(err: unknown): boolean {
  return (err as NodeJS.ErrnoException).code === 'ENOENT'
}

/** Deletes the files directly inside a folder. Never goes into a folder inside it. */
async function deleteFilesIn(folder: string): Promise<void> {
  let entries
  try {
    entries = await readdir(folder, { withFileTypes: true })
  } catch (err) {
    if (isMissing(err)) return
    throw err
  }
  for (const entry of entries) {
    if (entry.isDirectory()) continue
    await unlink(path.join(folder, entry.name)).catch((err: unknown) => {
      if (!isMissing(err)) throw err
    })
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

/** The video engine. It runs nothing until init. */
export function createYtdlpEngine(deps: YtdlpDeps): YtdlpEngine {
  const wait = deps.wait ?? defaultWait
  const tempFolder = path.join(deps.dataFolder, 'temp')
  const notePath = path.join(deps.dataFolder, 'jobs.json')
  const env: NodeJS.ProcessEnv = { ...process.env, TEMP: tempFolder, TMP: tempFolder }
  const listeners = new Set<(e: EngineEvent) => void>()
  const jobs = new Map<string, Job>()
  /** Every program of this engine that has not ended yet. */
  const running = new Set<ToolRun>()
  /** Process numbers of the job programs that run, as written to jobs.json. */
  const notedPids = new Set<number>()
  /** What the last init found. While held, the status says 'restarting' instead. */
  let state: EngineStatus = 'down'
  let held = false
  let currentVersion: string | null = null
  let limitBps: number | null = null
  let nextId = 1
  let noteChecked = false
  let disposed = false
  let cleaning: Promise<void> = Promise.resolve()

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
      try {
        if ((await deps.imageOf(pid))?.toLowerCase() === IMAGE) await deps.endTree(pid)
      } catch {
        // A number that cannot be looked at is left alone.
      }
    }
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

  function clearUpTemp(): void {
    cleaning = cleaning.then(removeUnpackedFolders)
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
    if (running.size === 0) clearUpTemp()
  }

  /** Runs the program once and keeps what it wrote. It counts as busy until it ends. */
  function runOnce(args: string[], timeoutMs: number, maxBytes: number): Promise<Collected> {
    const run = deps.start(deps.exe, args, env)
    running.add(run)
    void run.ended.then(() => forget(run))
    return collect(run, { timeoutMs, maxBytes })
  }

  async function askVersion(): Promise<string | null> {
    const result = await runOnce(VERSION_ARGS, VERSION_TIMEOUT_MS, VERSION_MAX_BYTES)
    return result.code === 0 ? versionFrom(result.out) : null
  }

  function status(): EngineStatus {
    return held ? 'restarting' : state
  }

  function busy(): boolean {
    return running.size > 0 || [...jobs.values()].some((job) => job.retry !== null)
  }

  /** The exit code decides: a failed run prints null, which is not an answer. */
  function answerOf(result: Collected): Asked {
    if (result.timedOut) return { ok: false, reason: TOO_LONG }
    if (result.code === 0) {
      const answer = jsonIn(result.out)
      if (answer !== undefined) return { ok: true, answer }
    }
    if (hasError(result.err)) return { ok: false, ...reasonFor(result.err) }
    return { ok: false, reason: NOT_READ }
  }

  function connectionsFor(job: Job, line: ProgressLine): number {
    const fragments = line.fragmentCount
    return fragments !== null && fragments > 1 ? Math.min(job.connections, fragments) : 1
  }

  function read(job: Job, from: 'out' | 'err', line: string): void {
    if (from === 'err') {
      if (line.trimStart().startsWith('ERROR:')) job.lastError = line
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
    const named = parseFileLine(line)
    if (named !== null) job.namedFile = named
    else if (line.includes(FILTERED)) job.filtered = true
  }

  function launch(job: Job): void {
    job.lastError = null
    job.namedFile = null
    job.filtered = false
    const run = deps.start(deps.exe, job.args, env)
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

  async function ended(job: Job, run: ToolRun, code: number | null): Promise<void> {
    forget(run)
    // Stopped on purpose: pause, cancel or dispose took the run away first.
    if (disposed || job.run !== run) return
    job.run = null
    if (code === 0) return finish(job)
    if (job.lastError !== null) return fail(job, reasonFor(job.lastError).reason)
    if (job.restarts >= RESTART_TRIES) return fail(job, STOPPED)
    job.restarts++
    const token = {}
    job.retry = token
    await wait(RESTART_WAIT_MS)
    if (disposed || job.retry !== token || jobs.get(job.id) !== job) return
    job.retry = null
    try {
      launch(job)
    } catch {
      fail(job, STOPPED)
    }
  }

  /** Exit code 0: the file must stand under its own name. */
  async function finish(job: Job): Promise<void> {
    let size = await sizeOf(job.filePath)
    if (size === null && job.namedFile !== null && (await sizeOf(job.namedFile)) !== null) {
      try {
        await rename(job.namedFile, job.filePath)
        size = await sizeOf(job.filePath)
      } catch {
        // Left where it is; the job fails below.
      }
    }
    if (disposed || jobs.get(job.id) !== job) return
    if (size === null) return fail(job, job.filtered ? LIVE : FAILED)
    jobs.delete(job.id)
    await removeWorkFolder(job.workFolder).catch(() => {})
    emit({ type: 'done', jobId: job.id, filePath: job.filePath, totalBytes: size })
  }

  function workFolderOf(file: JobFile): string {
    return workFolderFor(path.join(file.folder, file.fileName))
  }

  return {
    kind: 'ytdlp',

    async init(): Promise<void> {
      let found: string | null
      try {
        if (!noteChecked) {
          noteChecked = true
          await endLeftOverPrograms()
        }
        await mkdir(tempFolder, { recursive: true })
        if (running.size === 0) await removeUnpackedFolders()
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

    async ask(url: string): Promise<Asked> {
      if (held) return { ok: false, reason: UPDATING }
      if (state !== 'ready' || disposed) return { ok: false, reason: COULD_NOT_START }
      try {
        return answerOf(await runOnce(inspectArgs(url, deps.tools), ASK_TIMEOUT_MS, ASK_MAX_BYTES))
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
      if (!held) throw new Error('The video engine must be held for its update')
      return runOnce(UPDATE_ARGS, UPDATE_TIMEOUT_MS, UPDATE_MAX_BYTES)
    },

    async start(spec: EngineJobSpec): Promise<string> {
      if (status() !== 'ready') throw new Error(NOT_READY)
      const args = jobArgs(spec, { tools: deps.tools, limitBps })
      const filePath = path.join(spec.folder, spec.fileName)
      const workFolder = workFolderFor(filePath)
      if (!spec.continuePartial) await deleteFilesIn(workFolder)
      await mkdir(workFolder, { recursive: true })
      await mkdir(tempFolder, { recursive: true })
      // A hold may have been taken while the folders were made: the job is not yet busy then.
      if (disposed || held) throw new Error(NOT_READY)
      const job: Job = {
        id: `v${nextId++}`,
        spec,
        args,
        filePath,
        workFolder,
        connections: Number(args[args.indexOf('--concurrent-fragments') + 1]),
        tally: createTally(partsIn(spec.videoFormat ?? '')),
        run: null,
        paused: false,
        restarts: 0,
        retry: null,
        lastError: null,
        namedFile: null,
        filtered: false
      }
      jobs.set(job.id, job)
      launch(job)
      return job.id
    },

    has: (jobId) => jobs.has(jobId),

    async pause(jobId): Promise<void> {
      const job = jobs.get(jobId)
      if (!job || job.paused) return
      job.paused = true
      job.retry = null
      const run = job.run
      job.run = null
      await run?.stop()
    },

    async resume(jobId): Promise<void> {
      const job = jobs.get(jobId)
      if (!job || !job.paused || disposed) return
      // Nothing starts while the engine is held; the job stays paused.
      if (held) throw new Error(NOT_READY)
      job.paused = false
      // A start of the program like any other: it gets the speed limit that holds now.
      job.args = jobArgs(job.spec, { tools: deps.tools, limitBps })
      launch(job)
    },

    async cancel(jobId): Promise<void> {
      const job = jobs.get(jobId)
      if (!job) return
      jobs.delete(jobId)
      job.retry = null
      const run = job.run
      job.run = null
      await run?.stop()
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
      for (const job of jobs.values()) {
        job.retry = null
        job.run = null
      }
      jobs.clear()
      await Promise.all([...running].map((run) => run.stop()))
      notedPids.clear()
      writeNote()
      await cleaning
      await removeUnpackedFolders()
    }
  }
}
