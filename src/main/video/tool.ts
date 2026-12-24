/** The video engine's own copy of yt-dlp: put in place from the bundled file, and kept up to date. */
import { existsSync, readFileSync } from 'node:fs'
import { copyFile, mkdir, stat, writeFile } from 'node:fs/promises'
import { win32 as path } from 'node:path'
import type { VideoEngineStatus, VideoUpdateResult } from '../../shared/types'
import type { YtdlpEngine } from '../engine/ytdlp/engine'
import { hasError, isNewer, reasonFor } from '../engine/ytdlp/output'
import type { Collected } from '../engine/ytdlp/process'

/** <dataFolder>\yt-dlp.exe */
export function workingExe(dataFolder: string): string {
  return path.join(dataFolder, 'yt-dlp.exe')
}

export interface VideoToolDeps {
  /** The yt-dlp.exe that came with the app. */
  bundledExe: string
  dataFolder: string
  engine: Pick<YtdlpEngine, 'init' | 'status' | 'version' | 'busy' | 'hold' | 'selfUpdate' | 'on'>
  /** The version a yt-dlp.exe gives, or null when it does not run. */
  versionOf(exe: string): Promise<string | null>
  now(): Date
}

export interface VideoTool {
  /** Puts a copy that runs in place and brings the engine up. Never rejects. */
  start(): Promise<void>
  /** Settles when the first start() has ended, however it ended. Until then "down" only means "still starting". Never rejects. */
  started(): Promise<void>
  /**
   * Waits for a start that is still to end, the first one too, and runs start() again when the
   * engine is down after it. Does nothing for an engine that is up or is being updated. Never rejects.
   */
  bringUp(): Promise<void>
  status(): VideoEngineStatus
  /** Rejects with the reason to show. */
  update(): Promise<VideoUpdateResult>
  /**
   * Brings up an engine that is down, then runs update() when the weekly check is due, the engine
   * is ready and nothing runs. Never rejects.
   */
  checkIfDue(): Promise<void>
  /**
   * For quitting: from now on no file is copied, no note written, no program run and nothing
   * reported. What is under way ends with the step it is in, and whoever waits for it is let go.
   */
  stop(): void
  onStatus(cb: (status: VideoEngineStatus) => void): () => void
}

/** The bundled file as it was when last looked at. */
interface BundledNote {
  size: number
  mtimeMs: number
}

/** ISO times of the last finished check and the last try, or null. */
interface CheckNote {
  checkedAt: string | null
  triedAt: string | null
}

const BUSY = 'Pause the video downloads first'
const COULD_NOT_START = 'Video engine could not start'
const COULD_NOT_UPDATE = 'Could not update the video engine'
const NO_ANSWER = 'the update server did not answer'
const DOES_NOT_RUN = 'the new version does not run'
const NOT_FINISHED = 'the update did not finish'
const NOT_KEPT = 'the current copy could not be kept'
const CHECK_EVERY_MS = 7 * 24 * 60 * 60 * 1000
const TRY_AGAIN_AFTER_MS = 24 * 60 * 60 * 1000

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

/** An ISO time, or null for anything that is not one. */
function timeOrNull(value: unknown): string | null {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? value : null
}

/** The size and time of a plain file, or null when there is none. */
async function bundledInfo(file: string): Promise<BundledNote | null> {
  try {
    const info = await stat(file)
    return info.isFile() ? { size: info.size, mtimeMs: info.mtimeMs } : null
  } catch {
    return null
  }
}

/** Why a self-update that did not end with code 0 failed, in plain words. Null: it rejected. */
function failureOf(result: Collected | null): string {
  if (result === null) return NOT_FINISHED
  if (result.timedOut) return NO_ANSWER
  return hasError(result.err) ? reasonFor(result.err).reason : NOT_FINISHED
}

/** Whether a time is null or at least this long before now. */
function olderThan(time: string | null, ms: number, now: Date): boolean {
  return time === null || now.getTime() - Date.parse(time) >= ms
}

export function createVideoTool(deps: VideoToolDeps): VideoTool {
  const working = workingExe(deps.dataFolder)
  const previous = path.join(deps.dataFolder, 'yt-dlp.previous.exe')
  const bundledNotePath = path.join(deps.dataFolder, 'bundled.json')
  const checkNotePath = path.join(deps.dataFolder, 'update-check.json')
  const listeners = new Set<(status: VideoEngineStatus) => void>()
  let check: CheckNote = { checkedAt: null, triedAt: null }
  let updating: Promise<VideoUpdateResult> | null = null
  /** The start that runs now. */
  let starting: Promise<void> | null = null
  let firstStartEnded: () => void = () => {}
  const firstStart = new Promise<void>((resolve) => (firstStartEnded = resolve))
  let stopped = false
  let lastReported = ''

  /**
   * Every file copied, note written and program run goes through here: none begins once the tool
   * is stopped. An engine that is being closed says "down", and its copy would be taken for a
   * broken one and replaced.
   */
  function step<T>(run: () => Promise<T>): Promise<T> {
    return stopped ? Promise.reject(new Error('The app is quitting')) : run()
  }

  function loadCheck(): CheckNote {
    const data = readJson(checkNotePath) as Partial<CheckNote> | null
    check = { checkedAt: timeOrNull(data?.checkedAt), triedAt: timeOrNull(data?.triedAt) }
    return check
  }

  /** Never rejects: a note that cannot be written does not change an answer. */
  async function saveCheck(change: Partial<CheckNote>): Promise<void> {
    check = { ...loadCheck(), ...change }
    await step(() => writeFile(checkNotePath, JSON.stringify(check))).catch(() => {})
  }

  function status(): VideoEngineStatus {
    const engineState = deps.engine.status()
    return {
      state: updating !== null ? 'updating' : engineState === 'ready' ? 'ready' : 'down',
      version: deps.engine.version(),
      checkedAt: check.checkedAt
    }
  }

  /** Tells the listeners when the status is not what they heard last. */
  function report(): void {
    if (stopped) return
    const now = status()
    const text = JSON.stringify(now)
    if (text === lastReported) return
    lastReported = text
    for (const cb of listeners) cb(now)
  }

  // While a start or an update runs, the engine's own changes are part of it: its end reports them.
  // So "down" is never heard of an engine that is still starting.
  deps.engine.on((event) => {
    if (event.type === 'status' && updating === null && starting === null) report()
  })

  function sameNote(note: unknown, info: BundledNote): boolean {
    const n = note as Partial<BundledNote> | null
    return n?.size === info.size && n?.mtimeMs === info.mtimeMs
  }

  /** The copy is replaced when it is missing, gives no version, or is older than the bundled file. */
  async function bundledIsBetter(): Promise<boolean> {
    if (!existsSync(working)) return true
    const mine = await step(() => deps.versionOf(working))
    if (mine === null) return true
    const theirs = await step(() => deps.versionOf(deps.bundledExe))
    return theirs !== null && isNewer(theirs, mine)
  }

  /** Puts the bundled file in place when it is new to this folder and better. Answers whether it copied. */
  async function placeBundled(info: BundledNote): Promise<boolean> {
    if (existsSync(working) && sameNote(readJson(bundledNotePath), info)) return false
    const copy = await bundledIsBetter()
    if (copy) await step(() => copyFile(deps.bundledExe, working))
    await step(() => writeFile(bundledNotePath, JSON.stringify(info)))
    if (copy) await saveCheck({ checkedAt: deps.now().toISOString() })
    return copy
  }

  async function runUpdate(): Promise<VideoUpdateResult> {
    const before = deps.engine.version()
    try {
      await step(() => copyFile(working, previous))
    } catch {
      throw new Error(`${COULD_NOT_UPDATE}: ${NOT_KEPT}`)
    }
    let release: () => void
    try {
      // A job may have started while the copy was made.
      release = deps.engine.hold()
    } catch {
      throw new Error(BUSY)
    }
    let result: Collected | null
    let newRuns: boolean
    // Held until the copy in place is known to run, so no job starts on an unchecked copy.
    try {
      // A rejection is said below as an update that did not finish.
      result = await step(() => deps.engine.selfUpdate()).catch(() => null)
      newRuns = await runsOrPutBack()
    } finally {
      release()
    }
    // Whether the copy in place runs may not be known yet. The previous one stays beside it.
    if (stopped) throw new Error(`${COULD_NOT_UPDATE}: ${NOT_FINISHED}`)
    const now = deps.now().toISOString()
    if (result === null || result.code !== 0) {
      await saveCheck({ triedAt: now })
      throw new Error(`${COULD_NOT_UPDATE}: ${failureOf(result)}`)
    }
    const version = deps.engine.version()
    if (!newRuns || version === null) {
      await saveCheck({ triedAt: now })
      throw new Error(`${COULD_NOT_UPDATE}: ${DOES_NOT_RUN}`)
    }
    await saveCheck({ checkedAt: now, triedAt: now })
    return { updated: version !== before, version }
  }

  /**
   * Runs init on the copy in place; when it does not run, puts the previous copy back and runs init again.
   * Answers whether the copy in place ran. While held the status says 'restarting', so a version tells.
   */
  async function runsOrPutBack(): Promise<boolean> {
    await initEngine()
    if (deps.engine.version() !== null) return true
    // When the previous copy cannot be put back, the status says what runs now.
    await step(() => copyFile(previous, working)).catch(() => {})
    await initEngine()
    return false
  }

  /** The engine's init, which never rejects; a throw only leaves its status as it is. */
  async function initEngine(): Promise<void> {
    await step(() => deps.engine.init()).catch(() => {})
  }

  /** A second call while one runs gets the same answer. */
  function update(): Promise<VideoUpdateResult> {
    if (updating !== null) return updating
    if (deps.engine.busy()) return Promise.reject(new Error(BUSY))
    if (stopped || deps.engine.status() !== 'ready') {
      return Promise.reject(new Error(COULD_NOT_START))
    }
    const run = runUpdate()
    updating = run.finally(() => {
      updating = null
      report()
    })
    report()
    return updating
  }

  /** Puts a copy that runs in place and runs init on it. Never rejects. */
  async function runStart(): Promise<void> {
    let copied = false
    let info: BundledNote | null = null
    try {
      await step(() => mkdir(deps.dataFolder, { recursive: true }))
      loadCheck()
      info = await bundledInfo(deps.bundledExe)
      if (info !== null) copied = await placeBundled(info)
    } catch {
      // The engine is still brought up with whatever copy there is.
    }
    try {
      await step(() => deps.engine.init())
      if (deps.engine.status() === 'down' && info !== null && !copied) {
        await step(() => copyFile(deps.bundledExe, working))
        await step(() => deps.engine.init())
      }
    } catch {
      // The status says down.
    }
  }

  /** A second call while one runs waits for the same start. */
  function start(): Promise<void> {
    starting ??= runStart().finally(() => {
      starting = null
      firstStartEnded()
      report()
    })
    return starting
  }

  async function bringUp(): Promise<void> {
    await firstStart
    await starting
    if (updating === null && deps.engine.status() === 'down') await start()
  }

  return {
    start,

    started: () => firstStart,

    bringUp,

    status,

    update,

    async checkIfDue(): Promise<void> {
      try {
        await bringUp()
        if (updating !== null) return
        if (deps.engine.status() !== 'ready' || deps.engine.busy()) return
        const { checkedAt, triedAt } = loadCheck()
        const now = deps.now()
        if (!olderThan(checkedAt, CHECK_EVERY_MS, now)) return
        if (!olderThan(triedAt, TRY_AGAIN_AFTER_MS, now)) return
        await update()
      } catch {
        // A failed check is noted by update and tried again later.
      }
    },

    stop(): void {
      stopped = true
      // A start that runs settles this at its end. One that never comes keeps nobody waiting.
      if (starting === null) firstStartEnded()
    },

    onStatus(cb): () => void {
      listeners.add(cb)
      return () => void listeners.delete(cb)
    }
  }
}
