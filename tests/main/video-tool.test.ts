import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { win32 as path } from 'node:path'
import type { EngineEvent } from '../../src/main/engine/engine'
import type { Collected } from '../../src/main/engine/ytdlp/process'
import { createVideoTool, workingExe, type VideoToolDeps } from '../../src/main/video/tool'
import type { EngineStatus, VideoEngineStatus } from '../../src/shared/types'
import { pause } from '../helpers/wait'

const OLD = 'ytdlp-2026.12.12'
const NEW = 'ytdlp-2026.12.20'
const BROKEN = 'broken'
const NOW = new Date('2026-12-23T10:00:00.000Z')
const DAY = 24 * 60 * 60 * 1000
const HOUR = 60 * 60 * 1000

const folders: string[] = []

afterEach(async () => {
  for (const folder of folders.splice(0)) await rm(folder, { recursive: true, force: true })
})

async function newFolder(): Promise<string> {
  const folder = await mkdtemp(path.join(tmpdir(), 'dm-video-tool-'))
  folders.push(folder)
  return folder
}

/** The version the made-up program in a file gives: its bytes are "ytdlp-<version>". */
async function versionIn(file: string): Promise<string | null> {
  try {
    const match = /^ytdlp-(.+)$/.exec(await readFile(file, 'utf8'))
    return match ? match[1] : null
  } catch {
    return null
  }
}

function collected(over: Partial<Collected> = {}): Collected {
  return { code: 0, out: '', err: '', timedOut: false, tooBig: false, ...over }
}

/** An engine that runs nothing: init reads the version from the working copy's bytes. */
function fakeEngine(dataFolder: string): {
  engine: VideoToolDeps['engine']
  init: ReturnType<typeof vi.fn<() => Promise<void>>>
  hold: ReturnType<typeof vi.fn<() => () => void>>
  release: ReturnType<typeof vi.fn<() => void>>
  selfUpdate: ReturnType<typeof vi.fn<() => Promise<Collected>>>
  setBusy(value: boolean): void
  /** Every init from now on waits for this before it looks. */
  waitFor(gate: Promise<void>): void
  /** As the real engine after dispose: it says down, and an init changes nothing. */
  dispose(): void
  isHeld(): boolean
  /** The calls in order; an init names the version it found. */
  calls: string[]
} {
  let state: EngineStatus = 'down'
  let version: string | null = null
  let busy = false
  let held = false
  let gate: Promise<void> | null = null
  let disposed = false
  const calls: string[] = []
  const listeners = new Set<(e: EngineEvent) => void>()
  const emit = (): void => {
    for (const cb of listeners) cb({ type: 'status', status: held ? 'restarting' : state })
  }
  const init = vi.fn<() => Promise<void>>(async () => {
    if (gate !== null) await gate
    if (disposed) return
    version = await versionIn(workingExe(dataFolder))
    state = version !== null ? 'ready' : 'down'
    calls.push(`init ${version}`)
    emit()
  })
  const release = vi.fn<() => void>(() => {
    calls.push('release')
    held = false
    emit()
  })
  const hold = vi.fn<() => () => void>(() => {
    if (busy) throw new Error('busy')
    calls.push('hold')
    held = true
    emit()
    return release
  })
  const selfUpdate = vi.fn<() => Promise<Collected>>(async () => collected())
  return {
    engine: {
      init,
      status: () => (held ? 'restarting' : state),
      version: () => version,
      busy: () => busy,
      hold,
      selfUpdate: (): Promise<Collected> => {
        calls.push('selfUpdate')
        return selfUpdate()
      },
      on(cb): () => void {
        listeners.add(cb)
        return () => void listeners.delete(cb)
      }
    },
    init,
    hold,
    release,
    selfUpdate,
    setBusy: (value) => {
      busy = value
    },
    waitFor: (until) => {
      gate = until
    },
    dispose: () => {
      disposed = true
      state = 'down'
      held = false
    },
    isHeld: () => held,
    calls
  }
}

interface Setup {
  dataFolder: string
  bundledExe: string
  working: string
  fake: ReturnType<typeof fakeEngine>
  versionOf: ReturnType<typeof vi.fn<(exe: string) => Promise<string | null>>>
  clock: { now: Date }
  statuses: VideoEngineStatus[]
  tool: ReturnType<typeof createVideoTool>
}

async function setup(): Promise<Setup> {
  const dataFolder = await newFolder()
  const bundledExe = path.join(await newFolder(), 'yt-dlp.exe')
  const fake = fakeEngine(dataFolder)
  const versionOf = vi.fn<(exe: string) => Promise<string | null>>(versionIn)
  const clock = { now: NOW }
  const tool = createVideoTool({
    bundledExe,
    dataFolder,
    engine: fake.engine,
    versionOf,
    now: () => clock.now
  })
  const statuses: VideoEngineStatus[] = []
  tool.onStatus((status) => statuses.push(status))
  return {
    dataFolder,
    bundledExe,
    working: workingExe(dataFolder),
    fake,
    versionOf,
    clock,
    statuses,
    tool
  }
}

async function writeBundled(s: Setup, bytes: string, mtime: Date): Promise<void> {
  await writeFile(s.bundledExe, bytes)
  await utimes(s.bundledExe, mtime, mtime)
}

/** Writes bundled.json as start would for the bundled file as it is now. */
async function noteBundled(s: Setup): Promise<void> {
  const info = await stat(s.bundledExe)
  await writeFile(
    path.join(s.dataFolder, 'bundled.json'),
    JSON.stringify({ size: info.size, mtimeMs: info.mtimeMs })
  )
}

function readCheck(s: Setup): { checkedAt: string | null; triedAt: string | null } {
  return JSON.parse(readFileSync(path.join(s.dataFolder, 'update-check.json'), 'utf8')) as {
    checkedAt: string | null
    triedAt: string | null
  }
}

async function writeCheck(
  s: Setup,
  checkedAt: Date | null,
  triedAt: Date | null = null
): Promise<void> {
  await writeFile(
    path.join(s.dataFolder, 'update-check.json'),
    JSON.stringify({
      checkedAt: checkedAt?.toISOString() ?? null,
      triedAt: triedAt?.toISOString() ?? null
    })
  )
}

function working(s: Setup): string {
  return readFileSync(s.working, 'utf8')
}

/** Makes every init of the engine wait. The answer lets them go on. */
function holdInit(s: Setup): () => void {
  let release: () => void = () => {}
  s.fake.waitFor(new Promise((resolve) => (release = resolve)))
  return release
}

describe('workingExe', () => {
  it('is yt-dlp.exe in the data folder', () => {
    expect(workingExe('C:\\data\\video-engine')).toBe('C:\\data\\video-engine\\yt-dlp.exe')
  })
})

describe('start', () => {
  it('puts the bundled file in place the first time', async () => {
    const s = await setup()
    await writeBundled(s, OLD, new Date('2026-12-12T00:00:00Z'))
    await s.tool.start()
    expect(working(s)).toBe(OLD)
    const info = await stat(s.bundledExe)
    expect(JSON.parse(readFileSync(path.join(s.dataFolder, 'bundled.json'), 'utf8'))).toEqual({
      size: info.size,
      mtimeMs: info.mtimeMs
    })
    expect(readCheck(s).checkedAt).toBe(NOW.toISOString())
    expect(s.fake.init).toHaveBeenCalledTimes(1)
    expect(s.tool.status()).toEqual({
      state: 'ready',
      version: '2026.12.12',
      checkedAt: NOW.toISOString()
    })
    expect(s.statuses[s.statuses.length - 1]).toEqual(s.tool.status())
  })

  it('looks at nothing more when the bundled file is the same', async () => {
    const s = await setup()
    await writeBundled(s, OLD, new Date('2026-12-12T00:00:00Z'))
    await s.tool.start()
    await writeFile(s.working, NEW)
    s.versionOf.mockClear()
    await s.tool.start()
    expect(s.versionOf).not.toHaveBeenCalled()
    expect(working(s)).toBe(NEW)
  })

  it('copies a changed bundled file that is newer', async () => {
    const s = await setup()
    await writeBundled(s, OLD, new Date('2026-12-12T00:00:00Z'))
    await s.tool.start()
    s.clock.now = new Date(NOW.getTime() + DAY)
    await writeBundled(s, NEW, new Date('2026-12-20T00:00:00Z'))
    await s.tool.start()
    expect(working(s)).toBe(NEW)
    expect(readCheck(s).checkedAt).toBe(s.clock.now.toISOString())
    expect(s.tool.status().version).toBe('2026.12.20')
  })

  it.each([
    ['older', 'ytdlp-2026.12.01'],
    ['the same', OLD]
  ])('keeps the copy when the changed bundled file is %s', async (_, bytes) => {
    const s = await setup()
    await writeFile(s.working, OLD)
    await writeBundled(s, bytes, new Date('2026-12-01T00:00:00Z'))
    await s.tool.start()
    expect(working(s)).toBe(OLD)
    expect(existsSync(path.join(s.dataFolder, 'bundled.json'))).toBe(true)
    expect(existsSync(path.join(s.dataFolder, 'update-check.json'))).toBe(false)
    expect(s.fake.init).toHaveBeenCalledTimes(1)
  })

  it('replaces a copy that gives no version', async () => {
    const s = await setup()
    await writeFile(s.working, BROKEN)
    await writeBundled(s, OLD, new Date('2026-12-12T00:00:00Z'))
    await s.tool.start()
    expect(working(s)).toBe(OLD)
    expect(s.fake.init).toHaveBeenCalledTimes(1)
    expect(s.tool.status().state).toBe('ready')
  })

  it('copies nothing without a bundled file and reports down', async () => {
    const s = await setup()
    await s.tool.start()
    expect(existsSync(s.working)).toBe(false)
    expect(s.fake.init).toHaveBeenCalledTimes(1)
    expect(s.tool.status()).toEqual({ state: 'down', version: null, checkedAt: null })
    expect(s.statuses[s.statuses.length - 1]).toEqual(s.tool.status())
  })

  it('copies the bundled file once more when the engine is down', async () => {
    const s = await setup()
    await writeBundled(s, OLD, new Date('2026-12-12T00:00:00Z'))
    await noteBundled(s)
    await writeFile(s.working, BROKEN)
    await s.tool.start()
    expect(working(s)).toBe(OLD)
    expect(s.fake.init).toHaveBeenCalledTimes(2)
    expect(s.tool.status().state).toBe('ready')
  })

  it('reports a status the engine gives on its own', async () => {
    const s = await setup()
    await writeFile(s.working, OLD)
    await s.tool.start()
    const count = s.statuses.length
    await s.fake.engine.init()
    expect(s.statuses).toHaveLength(count)
    await writeFile(s.working, BROKEN)
    await s.fake.engine.init()
    expect(s.statuses[s.statuses.length - 1]).toEqual({
      state: 'down',
      version: null,
      checkedAt: null
    })
  })
})

describe('while the engine starts', () => {
  it('started() waits for the end of the first start, also when it was asked before', async () => {
    const s = await setup()
    await writeFile(s.working, OLD)
    const release = holdInit(s)
    let ended = false
    const waiting = s.tool.started().then(() => {
      ended = true
    })
    const start = s.tool.start()
    await vi.waitFor(() => expect(s.fake.init).toHaveBeenCalled())
    expect(ended).toBe(false)
    release()
    await waiting
    expect(s.tool.status().state).toBe('ready')
    await start
    await expect(s.tool.started()).resolves.toBeUndefined()
  })

  it('started() settles when the engine stays down', async () => {
    const s = await setup()
    const waiting = s.tool.started()
    void s.tool.start()
    await expect(waiting).resolves.toBeUndefined()
    expect(s.tool.status().state).toBe('down')
  })

  it.each([
    ['ready', OLD, { state: 'ready', version: '2026.12.12', checkedAt: null }],
    ['down', BROKEN, { state: 'down', version: null, checkedAt: null }]
  ])('tells the listeners once, at the end, that the engine is %s', async (_, bundled, status) => {
    const s = await setup()
    await writeBundled(s, bundled, new Date('2026-12-12T00:00:00Z'))
    await noteBundled(s)
    // The copy does not run: the engine speaks twice, before and after the bundled file is put in place.
    await writeFile(s.working, BROKEN)
    const toldBefore: number[] = []
    s.fake.engine.on(() => toldBefore.push(s.statuses.length))
    await s.tool.start()
    expect(toldBefore).toEqual([0, 0])
    expect(s.statuses).toEqual([status])
  })
})

/** A tool whose engine is ready with 2026.12.12 and no bundled file. */
async function readySetup(): Promise<Setup> {
  const s = await setup()
  await writeFile(s.working, OLD)
  await s.tool.start()
  s.statuses.length = 0
  s.fake.calls.length = 0
  return s
}

describe('update', () => {
  it('updates to a new version', async () => {
    const s = await readySetup()
    const heldDuring: boolean[] = []
    s.fake.selfUpdate.mockImplementation(async () => {
      heldDuring.push(s.fake.isHeld())
      expect(readFileSync(path.join(s.dataFolder, 'yt-dlp.previous.exe'), 'utf8')).toBe(OLD)
      await writeFile(s.working, NEW)
      return collected({ out: 'Updated yt-dlp to stable@2026.12.20\n' })
    })
    expect(await s.tool.update()).toEqual({ updated: true, version: '2026.12.20' })
    expect(heldDuring).toEqual([true])
    expect(s.fake.calls).toEqual(['hold', 'selfUpdate', 'init 2026.12.20', 'release'])
    expect(s.fake.release).toHaveBeenCalledTimes(1)
    expect(s.fake.isHeld()).toBe(false)
    expect(s.fake.init).toHaveBeenCalledTimes(2)
    expect(readCheck(s)).toEqual({ checkedAt: NOW.toISOString(), triedAt: NOW.toISOString() })
    expect(s.statuses).toEqual([
      { state: 'updating', version: '2026.12.12', checkedAt: null },
      { state: 'ready', version: '2026.12.20', checkedAt: NOW.toISOString() }
    ])
  })

  it('says when the version stayed the same', async () => {
    const s = await readySetup()
    expect(await s.tool.update()).toEqual({ updated: false, version: '2026.12.12' })
    expect(readCheck(s).checkedAt).toBe(NOW.toISOString())
  })

  it('gives a second call the same answer', async () => {
    const s = await readySetup()
    let finish: () => void = () => {}
    s.fake.selfUpdate.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = () => resolve(collected())
        })
    )
    const first = s.tool.update()
    const second = s.tool.update()
    await vi.waitFor(() => expect(s.fake.selfUpdate).toHaveBeenCalled())
    expect(s.tool.status().state).toBe('updating')
    finish()
    expect(await first).toEqual({ updated: false, version: '2026.12.12' })
    expect(await second).toEqual({ updated: false, version: '2026.12.12' })
    expect(s.fake.selfUpdate).toHaveBeenCalledTimes(1)
  })

  it('refuses while the engine is busy', async () => {
    const s = await readySetup()
    s.fake.setBusy(true)
    await expect(s.tool.update()).rejects.toThrow('Pause the video downloads first')
    expect(s.fake.hold).not.toHaveBeenCalled()
    expect(s.fake.selfUpdate).not.toHaveBeenCalled()
  })

  it('refuses when a job starts before the hold', async () => {
    const s = await readySetup()
    s.fake.hold.mockImplementationOnce(() => {
      throw new Error('busy')
    })
    await expect(s.tool.update()).rejects.toThrow('Pause the video downloads first')
    expect(s.fake.selfUpdate).not.toHaveBeenCalled()
    expect(s.tool.status().state).toBe('ready')
  })

  it('refuses when the engine is not ready', async () => {
    const s = await setup()
    await s.tool.start()
    await expect(s.tool.update()).rejects.toThrow('Video engine could not start')
    expect(s.fake.hold).not.toHaveBeenCalled()
  })

  it('says why the self-update failed', async () => {
    const s = await readySetup()
    const before = new Date(NOW.getTime() - DAY)
    await writeCheck(s, before)
    s.fake.selfUpdate.mockResolvedValue(
      collected({
        code: 1,
        err: 'ERROR: Unable to obtain version info (<urlopen error [Errno 11001] getaddrinfo failed>)\n'
      })
    )
    await expect(s.tool.update()).rejects.toThrow(
      /^Could not update the video engine: Could not reach the site$/
    )
    expect(s.fake.release).toHaveBeenCalledTimes(1)
    expect(s.fake.isHeld()).toBe(false)
    expect(readCheck(s)).toEqual({ checkedAt: before.toISOString(), triedAt: NOW.toISOString() })
    expect(s.tool.status().state).toBe('ready')
  })

  it('says the update server did not answer after a timeout', async () => {
    const s = await readySetup()
    s.fake.selfUpdate.mockResolvedValue(collected({ code: null, timedOut: true }))
    await expect(s.tool.update()).rejects.toThrow(
      /^Could not update the video engine: the update server did not answer$/
    )
    expect(readCheck(s)).toEqual({ checkedAt: null, triedAt: NOW.toISOString() })
  })

  it.each([
    ['code 1 with no error line', collected({ code: 1 })],
    ['a program that could not start', collected({ code: null })]
  ])('says the update did not finish for %s', async (_, result) => {
    const s = await readySetup()
    const before = new Date(NOW.getTime() - DAY)
    await writeCheck(s, before)
    s.fake.selfUpdate.mockResolvedValue(result)
    await expect(s.tool.update()).rejects.toThrow(
      /^Could not update the video engine: the update did not finish$/
    )
    expect(s.fake.release).toHaveBeenCalledTimes(1)
    expect(s.fake.isHeld()).toBe(false)
    expect(readCheck(s)).toEqual({ checkedAt: before.toISOString(), triedAt: NOW.toISOString() })
  })

  it('says the update did not finish when selfUpdate rejects', async () => {
    const s = await readySetup()
    const before = new Date(NOW.getTime() - DAY)
    await writeCheck(s, before)
    s.fake.selfUpdate.mockRejectedValue(new Error('raw failure'))
    await expect(s.tool.update()).rejects.toThrow(
      /^Could not update the video engine: the update did not finish$/
    )
    expect(s.fake.release).toHaveBeenCalledTimes(1)
    expect(s.fake.isHeld()).toBe(false)
    expect(s.fake.init).toHaveBeenCalledTimes(2)
    expect(readCheck(s)).toEqual({ checkedAt: before.toISOString(), triedAt: NOW.toISOString() })
    expect(s.tool.status().state).toBe('ready')
  })

  it('says the new version does not run when the previous copy cannot be put back', async () => {
    const s = await readySetup()
    s.fake.selfUpdate.mockImplementation(async () => {
      await writeFile(s.working, BROKEN)
      await rm(path.join(s.dataFolder, 'yt-dlp.previous.exe'))
      return collected()
    })
    await expect(s.tool.update()).rejects.toThrow(
      /^Could not update the video engine: the new version does not run$/
    )
    expect(s.fake.init).toHaveBeenCalledTimes(3)
    expect(readCheck(s)).toEqual({ checkedAt: null, triedAt: NOW.toISOString() })
    expect(s.tool.status()).toEqual({ state: 'down', version: null, checkedAt: null })
    expect(s.statuses[s.statuses.length - 1]).toEqual(s.tool.status())
  })

  it('puts the previous copy back after a failed update that broke it, with the reason', async () => {
    const s = await readySetup()
    s.fake.selfUpdate.mockImplementation(async () => {
      await writeFile(s.working, BROKEN)
      return collected({
        code: 1,
        err: 'ERROR: Unable to obtain version info (<urlopen error [Errno 11001] getaddrinfo failed>)\n'
      })
    })
    await expect(s.tool.update()).rejects.toThrow(
      /^Could not update the video engine: Could not reach the site$/
    )
    expect(working(s)).toBe(OLD)
    expect(s.fake.calls).toEqual(['hold', 'selfUpdate', 'init null', 'init 2026.12.12', 'release'])
    expect(readCheck(s)).toEqual({ checkedAt: null, triedAt: NOW.toISOString() })
    expect(s.tool.status()).toEqual({ state: 'ready', version: '2026.12.12', checkedAt: null })
  })

  it('answers a good update when the note cannot be written', async () => {
    const s = await readySetup()
    await mkdir(path.join(s.dataFolder, 'update-check.json'))
    s.fake.selfUpdate.mockImplementation(async () => {
      await writeFile(s.working, NEW)
      return collected()
    })
    expect(await s.tool.update()).toEqual({ updated: true, version: '2026.12.20' })
    expect(s.fake.isHeld()).toBe(false)
  })

  it('rejects a failed update with its plain reason when the note cannot be written', async () => {
    const s = await readySetup()
    await mkdir(path.join(s.dataFolder, 'update-check.json'))
    s.fake.selfUpdate.mockResolvedValue(collected({ code: null, timedOut: true }))
    await expect(s.tool.update()).rejects.toThrow(
      /^Could not update the video engine: the update server did not answer$/
    )
    expect(s.fake.isHeld()).toBe(false)
  })

  it('puts the previous copy back when the new version does not run', async () => {
    const s = await readySetup()
    s.fake.selfUpdate.mockImplementation(async () => {
      await writeFile(s.working, BROKEN)
      return collected()
    })
    await expect(s.tool.update()).rejects.toThrow(
      /^Could not update the video engine: the new version does not run$/
    )
    expect(working(s)).toBe(OLD)
    expect(s.fake.init).toHaveBeenCalledTimes(3)
    // Still held while the copy is checked and the old bytes are put back.
    expect(s.fake.calls).toEqual(['hold', 'selfUpdate', 'init null', 'init 2026.12.12', 'release'])
    expect(readCheck(s)).toEqual({ checkedAt: null, triedAt: NOW.toISOString() })
    expect(s.tool.status()).toEqual({ state: 'ready', version: '2026.12.12', checkedAt: null })
    expect(s.statuses[s.statuses.length - 1]).toEqual(s.tool.status())
  })
})

/** A tool whose first start has ended with the engine down: there was no copy, and no bundled file. */
async function downSetup(): Promise<Setup> {
  const s = await setup()
  await s.tool.start()
  expect(s.tool.status().state).toBe('down')
  s.statuses.length = 0
  s.fake.init.mockClear()
  return s
}

describe('bringUp', () => {
  it('starts an engine that is down again, and tells the listeners', async () => {
    const s = await downSetup()
    await writeFile(s.working, OLD)
    await s.tool.bringUp()
    expect(s.fake.init).toHaveBeenCalledTimes(1)
    expect(s.statuses).toEqual([{ state: 'ready', version: '2026.12.12', checkedAt: null }])
  })

  it('puts the bundled file in place when the copy does not run', async () => {
    const s = await downSetup()
    await writeBundled(s, OLD, new Date('2026-12-12T00:00:00Z'))
    await noteBundled(s)
    await writeFile(s.working, BROKEN)
    await s.tool.bringUp()
    expect(working(s)).toBe(OLD)
    expect(s.fake.init).toHaveBeenCalledTimes(2)
    expect(s.statuses).toEqual([{ state: 'ready', version: '2026.12.12', checkedAt: null }])
  })

  it('does nothing when the engine is ready', async () => {
    const s = await readySetup()
    s.fake.init.mockClear()
    await s.tool.bringUp()
    expect(s.fake.init).not.toHaveBeenCalled()
    expect(s.statuses).toEqual([])
  })

  it('runs one start for two calls at once, also when the engine stays down', async () => {
    const s = await downSetup()
    await Promise.all([s.tool.bringUp(), s.tool.bringUp()])
    expect(s.fake.init).toHaveBeenCalledTimes(1)
    expect(s.tool.status().state).toBe('down')
    // The next call tries once more.
    await s.tool.bringUp()
    expect(s.fake.init).toHaveBeenCalledTimes(2)
  })

  it('waits for the first start and does not run a second one', async () => {
    const s = await setup()
    await writeFile(s.working, OLD)
    const release = holdInit(s)
    let up = false
    const bringing = s.tool.bringUp().then(() => {
      up = true
    })
    await pause(20)
    expect(s.fake.init).not.toHaveBeenCalled()
    void s.tool.start()
    await vi.waitFor(() => expect(s.fake.init).toHaveBeenCalled())
    expect(up).toBe(false)
    release()
    await bringing
    expect(s.tool.status().state).toBe('ready')
    expect(s.fake.init).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['is enough when it brings the engine up', OLD, 'ready', 1],
    ['is followed by another when it does not', BROKEN, 'down', 2]
  ])('waits for a start that runs already, which %s', async (_, bytes, state, inits) => {
    const s = await downSetup()
    await writeFile(s.working, bytes)
    void s.tool.start()
    await s.tool.bringUp()
    expect(s.tool.status().state).toBe(state)
    expect(s.fake.init).toHaveBeenCalledTimes(inits)
  })

  it('starts nothing while an update runs', async () => {
    const s = await readySetup()
    s.fake.init.mockClear()
    s.fake.selfUpdate.mockImplementation(async () => {
      await writeFile(s.working, BROKEN)
      await rm(path.join(s.dataFolder, 'yt-dlp.previous.exe'))
      return collected()
    })
    // The update lets go of an engine that is down, and still has its note to write.
    let bringing: Promise<void> | null = null
    s.fake.engine.on((event) => {
      if (event.type === 'status' && event.status === 'down') bringing ??= s.tool.bringUp()
    })
    await expect(s.tool.update()).rejects.toThrow('the new version does not run')
    expect(bringing).not.toBeNull()
    await bringing
    // The two are the update's own.
    expect(s.fake.init).toHaveBeenCalledTimes(2)
  })
})

describe('checkIfDue', () => {
  it.each([
    ['checked 6 days ago', 6 * DAY, null, false],
    ['checked 7 days ago', 7 * DAY, null, true],
    ['failed 23 hours ago', 8 * DAY, 23 * HOUR, false],
    ['failed 24 hours ago', 8 * DAY, 24 * HOUR, true]
  ])('%s', async (_, checkedAgo, triedAgo, due) => {
    const s = await setup()
    await writeFile(s.working, OLD)
    await writeCheck(
      s,
      new Date(NOW.getTime() - checkedAgo),
      triedAgo === null ? null : new Date(NOW.getTime() - triedAgo)
    )
    await s.tool.start()
    await s.tool.checkIfDue()
    expect(s.fake.selfUpdate).toHaveBeenCalledTimes(due ? 1 : 0)
  })

  it('updates when it never checked', async () => {
    const s = await readySetup()
    await s.tool.checkIfDue()
    expect(s.fake.selfUpdate).toHaveBeenCalledTimes(1)
  })

  it('does nothing while the engine is busy', async () => {
    const s = await readySetup()
    s.fake.setBusy(true)
    await s.tool.checkIfDue()
    expect(s.fake.hold).not.toHaveBeenCalled()
    expect(s.fake.selfUpdate).not.toHaveBeenCalled()
  })

  it('brings an engine that is down up, then goes on with the check', async () => {
    const s = await downSetup()
    await writeFile(s.working, OLD)
    await s.tool.checkIfDue()
    expect(s.tool.status().state).toBe('ready')
    expect(s.fake.selfUpdate).toHaveBeenCalledTimes(1)
  })

  it('tries no update when the engine stays down, and does not reject', async () => {
    const s = await downSetup()
    await expect(s.tool.checkIfDue()).resolves.toBeUndefined()
    expect(s.fake.init).toHaveBeenCalledTimes(1)
    expect(s.fake.hold).not.toHaveBeenCalled()
    expect(s.fake.selfUpdate).not.toHaveBeenCalled()
  })

  it('does not reject when the update does', async () => {
    const s = await readySetup()
    s.fake.selfUpdate.mockResolvedValue(collected({ code: 1, err: 'ERROR: something\n' }))
    await expect(s.tool.checkIfDue()).resolves.toBeUndefined()
    expect(s.fake.selfUpdate).toHaveBeenCalledTimes(1)
    expect(readCheck(s).triedAt).toBe(NOW.toISOString())
  })
})

describe('stop', () => {
  it('leaves the copy alone when the app quits while the engine starts', async () => {
    const s = await setup()
    await writeBundled(s, OLD, new Date('2026-12-12T00:00:00Z'))
    await noteBundled(s)
    // A copy that updated itself is newer than the bundled file.
    await writeFile(s.working, NEW)
    const release = holdInit(s)
    const start = s.tool.start()
    await vi.waitFor(() => expect(s.fake.init).toHaveBeenCalled())
    s.tool.stop()
    s.fake.dispose()
    release()
    await start
    await expect(s.tool.started()).resolves.toBeUndefined()
    expect(working(s)).toBe(NEW)
    expect(s.fake.init).toHaveBeenCalledTimes(1)
    expect(s.statuses).toEqual([])
  })

  it('copies, notes and runs nothing more once the version run it was in has ended', async () => {
    const s = await setup()
    await writeFile(s.working, OLD)
    await writeBundled(s, NEW, new Date('2026-12-20T00:00:00Z'))
    s.versionOf.mockImplementationOnce(async (exe) => {
      s.tool.stop()
      return versionIn(exe)
    })
    await s.tool.start()
    expect(working(s)).toBe(OLD)
    expect(readdirSync(s.dataFolder)).toEqual(['yt-dlp.exe'])
    expect(s.versionOf).toHaveBeenCalledTimes(1)
    expect(s.fake.init).not.toHaveBeenCalled()
  })

  it.each(['start', 'bringUp', 'checkIfDue'] as const)(
    '%s does nothing afterwards',
    async (call) => {
      const s = await downSetup()
      await writeBundled(s, OLD, new Date('2026-12-12T00:00:00Z'))
      await writeFile(s.working, BROKEN)
      s.tool.stop()
      await expect(s.tool[call]()).resolves.toBeUndefined()
      expect(working(s)).toBe(BROKEN)
      expect(readdirSync(s.dataFolder)).toEqual(['yt-dlp.exe'])
      expect(s.versionOf).not.toHaveBeenCalled()
      expect(s.fake.init).not.toHaveBeenCalled()
      expect(s.statuses).toEqual([])
    }
  )

  it('lets go of whoever waits for a first start that never comes', async () => {
    const s = await setup()
    const waiting = Promise.all([s.tool.started(), s.tool.bringUp(), s.tool.checkIfDue()])
    s.tool.stop()
    await waiting
    expect(s.fake.init).not.toHaveBeenCalled()
  }, 1000)

  it('tries no update afterwards, though one is due', async () => {
    const s = await readySetup()
    s.tool.stop()
    await s.tool.checkIfDue()
    await expect(s.tool.update()).rejects.toThrow('Video engine could not start')
    expect(s.fake.hold).not.toHaveBeenCalled()
    expect(readdirSync(s.dataFolder)).toEqual(['yt-dlp.exe'])
    expect(s.statuses).toEqual([])
  })

  it('does not run the update when the app quits while the current copy is kept', async () => {
    const s = await readySetup()
    const update = s.tool.update()
    s.tool.stop()
    await expect(update).rejects.toThrow(
      /^Could not update the video engine: the update did not finish$/
    )
    expect(s.fake.selfUpdate).not.toHaveBeenCalled()
    expect(working(s)).toBe(OLD)
    expect(existsSync(path.join(s.dataFolder, 'update-check.json'))).toBe(false)
  })

  it.each([
    ['ended half-way', BROKEN, collected({ code: null })],
    ['done, but not looked at yet', NEW, collected()]
  ])('keeps the previous copy beside an update that is %s', async (_, bytes, result) => {
    const s = await readySetup()
    s.fake.init.mockClear()
    s.fake.selfUpdate.mockImplementation(async () => {
      await writeFile(s.working, bytes)
      s.tool.stop()
      s.fake.dispose()
      return result
    })
    await expect(s.tool.update()).rejects.toThrow(
      /^Could not update the video engine: the update did not finish$/
    )
    expect(working(s)).toBe(bytes)
    expect(readFileSync(path.join(s.dataFolder, 'yt-dlp.previous.exe'), 'utf8')).toBe(OLD)
    expect(readdirSync(s.dataFolder)).toEqual(['yt-dlp.exe', 'yt-dlp.previous.exe'])
    expect(s.fake.init).not.toHaveBeenCalled()
    expect(s.fake.isHeld()).toBe(false)
    expect(s.statuses.map((status) => status.state)).toEqual(['updating'])
  })

  it('reports nothing afterwards that the engine says on its own', async () => {
    const s = await readySetup()
    s.tool.stop()
    await writeFile(s.working, BROKEN)
    await s.fake.engine.init()
    expect(s.statuses).toEqual([])
  })
})
