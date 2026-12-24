import { randomUUID } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { mkdir, mkdtemp, rename, rm, rmdir, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { win32 as path } from 'node:path'
import type { Mock } from 'vitest'
import type { EngineEvent, EngineJobSpec } from '../../src/main/engine/engine'
import {
  inspectArgs,
  jobArgs,
  madeFileFor,
  UPDATE_ARGS,
  workFolderFor,
  type ToolPaths
} from '../../src/main/engine/ytdlp/args'
import {
  createYtdlpEngine,
  type YtdlpDeps,
  type YtdlpEngine
} from '../../src/main/engine/ytdlp/engine'
import { cookieFileText } from '../../src/main/engine/ytdlp/cookies'
import type { StartTool } from '../../src/main/engine/ytdlp/process'
import type { SiteCookie } from '../../src/shared/capture'
import { createFakeTools, type FakeRun } from '../helpers/fake-tools'
import { pause as sleep, until } from '../helpers/wait'

// The real calls. A case can make the next one fail or wait.
vi.mock('node:crypto', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:crypto')>()
  return { ...real, randomUUID: vi.fn(real.randomUUID) }
})
vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>()
  return {
    ...real,
    unlinkSync: vi.fn(real.unlinkSync),
    writeFileSync: vi.fn(real.writeFileSync)
  }
})
vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs/promises')>()
  return {
    ...real,
    rename: vi.fn(real.rename),
    rmdir: vi.fn(real.rmdir),
    unlink: vi.fn(real.unlink)
  }
})

const TOOLS: ToolPaths = {
  ffmpegFolder: 'C:\\tools\\ffmpeg',
  deno: 'C:\\tools\\deno.exe',
  cacheFolder: 'C:\\tools\\cache'
}
const EXE = 'C:\\tools\\yt-dlp.exe'
const QUALITY = 'That quality is no longer offered. Remove the download and add it again.'
const FAILED = 'Video download failed'
const ANOTHER = 'Another file has this name now. Move it away, then choose Retry.'

const folders: string[] = []
const engines: YtdlpEngine[] = []

async function newFolder(): Promise<string> {
  const folder = await mkdtemp(path.join(tmpdir(), 'dm-ytdlp-engine-'))
  folders.push(folder)
  return folder
}

afterEach(async () => {
  for (const call of [rename, rmdir, unlink, unlinkSync, writeFileSync, randomUUID]) {
    vi.mocked(call).mockReset()
  }
  for (const engine of engines.splice(0)) await engine.dispose()
  for (const folder of folders.splice(0)) await rm(folder, { recursive: true, force: true })
})

interface Setup {
  engine: YtdlpEngine
  fake: ReturnType<typeof createFakeTools>
  dataFolder: string
  downloads: string
  events: EngineEvent[]
  endTree: ReturnType<typeof vi.fn<(pid: number) => Promise<void>>>
  imageOf: ReturnType<typeof vi.fn<(pid: number) => Promise<string | null>>>
  wait: ReturnType<typeof vi.fn<(ms: number) => Promise<void>>>
}

async function setup(over: Partial<YtdlpDeps> = {}): Promise<Setup> {
  const dataFolder = await newFolder()
  const downloads = await newFolder()
  const fake = createFakeTools()
  const endTree = vi.fn<(pid: number) => Promise<void>>(async () => undefined)
  const imageOf = vi.fn<(pid: number) => Promise<string | null>>(async () => null)
  const wait = vi.fn<(ms: number) => Promise<void>>(async () => undefined)
  const engine = createYtdlpEngine({
    exe: EXE,
    tools: TOOLS,
    dataFolder,
    start: fake.start,
    endTree,
    imageOf,
    wait,
    ...over
  })
  engines.push(engine)
  const events: EngineEvent[] = []
  engine.on((e) => events.push(e))
  return { engine, fake, dataFolder, downloads, events, endTree, imageOf, wait }
}

/** Runs init with a version run that answers 2026.12.12. */
async function ready(s: Setup): Promise<void> {
  const done = s.engine.init()
  const run = await s.fake.next()
  run.out('2026.12.12')
  run.end(0)
  await done
}

function spec(folder: string, over: Partial<EngineJobSpec> = {}): EngineJobSpec {
  return {
    url: 'https://example.com/watch?v=1',
    folder,
    fileName: 'My clip.mp4',
    connections: 4,
    headers: {},
    continuePartial: false,
    videoFormat: '137+140',
    ...over
  }
}

/** Starts a job on a ready engine and returns its id and its run. */
async function startJob(
  s: Setup,
  over: Partial<EngineJobSpec> = {}
): Promise<{ id: string; run: FakeRun }> {
  const id = await s.engine.start(spec(s.downloads, over))
  return { id, run: await s.fake.next() }
}

function workFolder(s: Setup, fileName = 'My clip.mp4'): string {
  return workFolderFor(path.join(s.downloads, fileName))
}

/** Where the row's file must stand. */
function finalFile(s: Setup, fileName = 'My clip.mp4'): string {
  return path.join(s.downloads, fileName)
}

/** Writes the file yt-dlp makes in the work folder, and returns its path. */
async function make(s: Setup, bytes = 1234, fileName = 'My clip.mp4'): Promise<string> {
  const made = madeFileFor(finalFile(s, fileName))
  await writeFile(made, Buffer.alloc(bytes))
  return made
}

/** A quality that is one file, and one that is a picture and a sound. */
const SINGLE = { videoFormat: '0' }
const PAIR = { videoFormat: '137+140' }

type Leave = (s: Setup) => Promise<void>

/** Leaves files with yt-dlp's own neutral name and these endings in the work folder. */
function leaving(...endings: string[]): Leave {
  return async (s) => {
    await mkdir(workFolder(s), { recursive: true })
    const stem = path.join(workFolder(s), path.basename(workFolder(s)))
    for (const ending of endings) await writeFile(`${stem}.${ending}`, ending)
  }
}

/** The endings of the files in the work folder. */
function endingsIn(s: Setup): string[] {
  return readdirSync(workFolder(s))
    .map((name) => name.slice(name.indexOf('.') + 1))
    .sort()
}

/** An error of the file system with this code. */
function fileError(code: string): Error {
  return Object.assign(new Error(`${code}: raw words of the file system`), { code })
}

/** Lets the next call of a file function wait until release, and do its work then. */
function holdNext<A extends unknown[]>(
  call: Mock<(...args: A) => Promise<void>>
): { reached(): boolean; release(): void } {
  const real = call.getMockImplementation() as (...args: A) => Promise<void>
  let reached = false
  let release: () => void = () => {}
  const gate = new Promise<void>((resolve) => (release = resolve))
  call.mockImplementationOnce(async (...args) => {
    reached = true
    await gate
    return real(...args)
  })
  return { reached: () => reached, release: () => release() }
}

function notedPids(s: Setup): number[] {
  return (
    JSON.parse(readFileSync(path.join(s.dataFolder, 'jobs.json'), 'utf8')) as { pids: number[] }
  ).pids
}

function jobEvents(s: Setup): EngineEvent[] {
  return s.events.filter((e) => e.type !== 'status')
}

function lastEvent(s: Setup): EngineEvent | undefined {
  return s.events[s.events.length - 1]
}

describe('init', () => {
  it('is down before init', async () => {
    const s = await setup()
    expect(s.engine.status()).toBe('down')
    expect(s.engine.kind).toBe('ytdlp')
  })

  it('says ready with the version', async () => {
    const s = await setup()
    await ready(s)
    expect(s.events).toEqual([{ type: 'status', status: 'ready' }])
    expect(s.engine.status()).toBe('ready')
    expect(s.engine.version()).toBe('2026.12.12')
    expect(s.engine.busy()).toBe(false)
    const run = s.fake.runs[0]
    expect(run.exe).toBe(EXE)
    expect(run.args).toEqual(['--ignore-config', '--version'])
    expect(run.env.TEMP).toBe(path.join(s.dataFolder, 'temp'))
    expect(run.env.TMP).toBe(path.join(s.dataFolder, 'temp'))
  })

  it('says down for exit code 1', async () => {
    const s = await setup()
    const done = s.engine.init()
    const run = await s.fake.next()
    run.out('2026.12.12')
    run.end(1)
    await done
    expect(s.events).toEqual([{ type: 'status', status: 'down' }])
    expect(s.engine.version()).toBeNull()
  })

  it('says down for the answer hello', async () => {
    const s = await setup()
    const done = s.engine.init()
    const run = await s.fake.next()
    run.out('hello')
    run.end(0)
    await done
    expect(s.engine.status()).toBe('down')
    expect(s.engine.version()).toBeNull()
  })

  it('says down for a program that cannot start', async () => {
    const start: StartTool = () => ({
      pid: null,
      onLine: () => undefined,
      ended: Promise.resolve(null),
      stop: () => Promise.resolve()
    })
    const s = await setup({ start })
    await s.engine.init()
    expect(s.events).toEqual([{ type: 'status', status: 'down' }])
    expect(s.engine.version()).toBeNull()
  })

  it('ends the noted programs that are still yt-dlp and empties the note', async () => {
    const s = await setup()
    await writeFile(path.join(s.dataFolder, 'jobs.json'), JSON.stringify({ pids: [4321, 4322] }))
    s.imageOf.mockImplementation(async (pid) => (pid === 4321 ? 'yt-dlp.exe' : 'notepad.exe'))
    await ready(s)
    expect(s.endTree).toHaveBeenCalledTimes(1)
    expect(s.endTree).toHaveBeenCalledWith(4321)
    expect(notedPids(s)).toEqual([])
  })

  it('ends nothing for a note that is not json, and does not throw', async () => {
    const s = await setup()
    await writeFile(path.join(s.dataFolder, 'jobs.json'), 'not json')
    s.imageOf.mockImplementation(async () => 'yt-dlp.exe')
    await ready(s)
    expect(s.endTree).not.toHaveBeenCalled()
    expect(s.engine.status()).toBe('ready')
  })

  it('looks at the note the first time only', async () => {
    const s = await setup()
    await ready(s)
    await writeFile(path.join(s.dataFolder, 'jobs.json'), JSON.stringify({ pids: [4321] }))
    s.imageOf.mockImplementation(async () => 'yt-dlp.exe')
    await ready(s)
    expect(s.endTree).not.toHaveBeenCalled()
  })

  it('lets a second init wait until the programs left behind are dealt with', async () => {
    const s = await setup()
    await writeFile(path.join(s.dataFolder, 'jobs.json'), JSON.stringify({ pids: [4321] }))
    let answer: (image: string) => void = () => {}
    s.imageOf.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
    const both = [s.engine.init(), s.engine.init()]
    await until(() => s.imageOf.mock.calls.length === 1)
    await sleep(20)
    expect(s.fake.runs).toEqual([])
    answer('yt-dlp.exe')
    for (const run of [await s.fake.next(), await s.fake.next()]) run.end(0)
    await Promise.all(both)
    expect(s.imageOf).toHaveBeenCalledTimes(1)
    expect(s.endTree).toHaveBeenCalledTimes(1)
  })

  it('removes the _MEI folders in temp and keeps the rest', async () => {
    const s = await setup()
    const temp = path.join(s.dataFolder, 'temp')
    await mkdir(path.join(temp, '_MEI123'), { recursive: true })
    await writeFile(path.join(temp, '_MEI123', 'python.dll'), 'x')
    await writeFile(path.join(temp, 'keep.txt'), 'x')
    await ready(s)
    expect(existsSync(path.join(temp, '_MEI123'))).toBe(false)
    expect(existsSync(path.join(temp, 'keep.txt'))).toBe(true)
  })
})

describe('start', () => {
  it('rejects before init', async () => {
    const s = await setup()
    await expect(s.engine.start(spec(s.downloads))).rejects.toThrow('Video engine is not ready')
  })

  it('runs yt-dlp with the job arguments in the engine temp folder', async () => {
    const s = await setup()
    await ready(s)
    const { id, run } = await startJob(s)
    expect(id).toBe('v1')
    expect(run.exe).toBe(EXE)
    expect(run.args).toEqual(jobArgs(spec(s.downloads), { tools: TOOLS, limitBps: null }))
    expect(run.env.TEMP).toBe(path.join(s.dataFolder, 'temp'))
    expect(run.env.TMP).toBe(path.join(s.dataFolder, 'temp'))
    expect(existsSync(workFolder(s))).toBe(true)
    expect(s.engine.has(id)).toBe(true)
    expect(notedPids(s)).toEqual([run.pid])
    expect(s.engine.busy()).toBe(true)
    expect(await s.engine.start(spec(s.downloads, { fileName: 'Other.mp4' }))).toBe('v2')
  })

  it('empties the work folder unless it carries on', async () => {
    const s = await setup()
    await ready(s)
    const left = path.join(workFolder(s), 'My clip.f137.mp4.part')
    await mkdir(workFolder(s), { recursive: true })
    await writeFile(left, 'x')
    const first = await startJob(s, { continuePartial: true })
    expect(existsSync(left)).toBe(true)
    await s.engine.cancel(first.id)
    await startJob(s, { continuePartial: false })
    expect(existsSync(left)).toBe(false)
  })
})

describe('progress', () => {
  it('adds up the two parts', async () => {
    const s = await setup()
    await ready(s)
    const { id, run } = await startJob(s)
    run.out('dm-progress|downloading|100|1000|NA|524288|NA|NA|137')
    run.out('dm-progress|finished|NA|1000|NA|NA|NA|NA|137')
    run.out('dm-progress|downloading|50|200|NA|NA|NA|NA|140')
    run.out('dm-progress|finished|NA|200|NA|NA|NA|NA|140')
    expect(jobEvents(s)).toEqual([
      {
        type: 'progress',
        jobId: id,
        doneBytes: 100,
        totalBytes: null,
        speedBps: 524288,
        connections: 1
      },
      {
        type: 'progress',
        jobId: id,
        doneBytes: 1000,
        totalBytes: null,
        speedBps: 0,
        connections: 1
      },
      {
        type: 'progress',
        jobId: id,
        doneBytes: 1050,
        totalBytes: 1200,
        speedBps: 0,
        connections: 1
      },
      {
        type: 'progress',
        jobId: id,
        doneBytes: 1200,
        totalBytes: 1200,
        speedBps: 0,
        connections: 1
      }
    ])
  })

  it.each([
    [8, 8],
    [2, 2]
  ])('counts %i connections over 12 fragments as %i', async (connections, expected) => {
    const s = await setup()
    await ready(s)
    const { run } = await startJob(s, { connections, videoFormat: 'hls-1080' })
    run.out('dm-progress|downloading|2097152|NA|31457280|1000|3|12|hls-1080')
    expect(lastEvent(s)).toMatchObject({ type: 'progress', connections: expected, speedBps: 1000 })
  })
})

describe('the end of a run', () => {
  it('moves the finished file out of the work folder, reports it and clears up after it', async () => {
    const s = await setup()
    await ready(s)
    const { id, run } = await startJob(s)
    const filePath = finalFile(s)
    await make(s, 1234)
    await writeFile(path.join(workFolder(s), 'x.mp4.part-Frag7'), 'x')
    run.end(0)
    await until(() => jobEvents(s).length > 0)
    expect(jobEvents(s)).toEqual([{ type: 'done', jobId: id, filePath, totalBytes: 1234 }])
    expect(readFileSync(filePath)).toHaveLength(1234)
    expect(existsSync(workFolder(s))).toBe(false)
    expect(existsSync(path.join(s.downloads, '.video-parts'))).toBe(false)
    expect(s.engine.has(id)).toBe(false)
    expect(notedPids(s)).toEqual([])
    expect(s.engine.busy()).toBe(false)
  })

  // yt-dlp takes the old ending off only when it has no capital letter.
  it.each(['MOV', 'WEBM', 'Mov', 'V2', 'fLv'])(
    'takes the MP4 of a file whose ending is %s',
    async (ending) => {
      const s = await setup()
      await ready(s)
      const { id, run } = await startJob(s, SINGLE)
      await leaving(`${ending}.mp4`)(s)
      run.end(0)
      await until(() => jobEvents(s).length > 0)
      const filePath = finalFile(s)
      expect(jobEvents(s)).toEqual([
        { type: 'done', jobId: id, filePath, totalBytes: ending.length + 4 }
      ])
      expect(readFileSync(filePath, 'utf8')).toBe(`${ending}.mp4`)
      expect(existsSync(workFolder(s))).toBe(false)
    }
  )

  it.each([
    ['the parts of a pair', PAIR, ['f1.MOV', 'f2.M4A']],
    ['a part that is an MP4', PAIR, ['f1.mp4', 'f2.m4a']],
    ['a part whose number has capitals', PAIR, ['fHD.mp4']],
    ['what may be made of a part', PAIR, ['f1.MOV.mp4']],
    // The joined file of a pair always has the one name.
    ['an MP4 with another name, for a pair', PAIR, ['MOV.mp4']],
    ['files with the names of parts, for one file', SINGLE, ['f1.MOV', 'f1.MOV.mp4', 'f1.mp4']],
    ['files yt-dlp was still making', SINGLE, ['MOV.temp.mp4', 'temp.mp4']],
    ['an original', SINGLE, ['MOV']],
    ['two that could be meant', SINGLE, ['MOV.mp4', 'mp4']],
    ['two that could be meant, both with capitals', SINGLE, ['MOV.mp4', 'WEBM.mp4']]
  ])('fails and leaves all as it is when there is only %s', async (_, format, endings) => {
    const s = await setup()
    await ready(s)
    const { id, run } = await startJob(s, format)
    await leaving(...endings)(s)
    run.end(0)
    await until(() => jobEvents(s).length > 0)
    expect(jobEvents(s)).toEqual([{ type: 'failed', jobId: id, reason: FAILED }])
    expect(existsSync(finalFile(s))).toBe(false)
    expect(endingsIn(s)).toEqual(endings)
  })

  it('takes the joined file of a pair, and none of its parts', async () => {
    const s = await setup()
    await ready(s)
    const { run } = await startJob(s, PAIR)
    await leaving('f1.MOV', 'f2.M4A', 'fHD.mp4', 'mp4')(s)
    run.end(0)
    await until(() => jobEvents(s).length > 0)
    expect(jobEvents(s)).toMatchObject([{ type: 'done', totalBytes: 3 }])
    expect(readFileSync(finalFile(s), 'utf8')).toBe('mp4')
  })

  it('looks at no file with another name, and at none outside the work folder', async () => {
    const s = await setup()
    await ready(s)
    const { id, run } = await startJob(s, SINGLE)
    const parts = path.dirname(workFolder(s))
    const others = [
      path.join(workFolder(s), 'other.MOV.mp4'),
      path.join(parts, `${path.basename(workFolder(s))}.MOV.mp4`),
      path.join(s.downloads, `${path.basename(workFolder(s))}.MOV.mp4`)
    ]
    for (const file of others) await writeFile(file, 'a file of the owner')
    run.end(0)
    await until(() => jobEvents(s).length > 0)
    expect(jobEvents(s)).toEqual([{ type: 'failed', jobId: id, reason: FAILED }])
    for (const file of others) expect(readFileSync(file, 'utf8')).toBe('a file of the owner')
  })

  it('never touches a file the output names', async () => {
    const s = await setup()
    await ready(s)
    const { id, run } = await startJob(s)
    const marker = path.join(await newFolder(), 'marker.txt')
    await writeFile(marker, 'a file of the owner')
    // A page can put a line like this on the output, by its address or its title.
    run.out(`dm-file|${marker}`)
    run.end(0)
    await until(() => jobEvents(s).length > 0)
    expect(jobEvents(s)).toEqual([{ type: 'failed', jobId: id, reason: FAILED }])
    expect(readFileSync(marker, 'utf8')).toBe('a file of the owner')
    expect(existsSync(finalFile(s))).toBe(false)
  })

  it('fails when another file has the name, and touches neither file', async () => {
    const s = await setup()
    await ready(s)
    const { id, run } = await startJob(s)
    const made = await make(s, 1234)
    await writeFile(finalFile(s), 'a file of the owner')
    run.end(0)
    await until(() => jobEvents(s).length > 0)
    expect(jobEvents(s)).toEqual([{ type: 'failed', jobId: id, reason: ANOTHER }])
    expect(readFileSync(finalFile(s), 'utf8')).toBe('a file of the owner')
    expect(readFileSync(made)).toHaveLength(1234)
    expect(s.engine.has(id)).toBe(false)
  })

  it('does not take a file under the name for the video when none was made', async () => {
    const s = await setup()
    await ready(s)
    const { id, run } = await startJob(s)
    await writeFile(finalFile(s), 'a file of the owner')
    run.end(0)
    await until(() => jobEvents(s).length > 0)
    expect(jobEvents(s)).toEqual([{ type: 'failed', jobId: id, reason: FAILED }])
    expect(readFileSync(finalFile(s), 'utf8')).toBe('a file of the owner')
  })

  it('fails when a folder has the name', async () => {
    const s = await setup()
    await ready(s)
    const { id, run } = await startJob(s)
    const made = await make(s)
    await mkdir(finalFile(s))
    run.end(0)
    await until(() => jobEvents(s).length > 0)
    expect(jobEvents(s)).toEqual([{ type: 'failed', jobId: id, reason: ANOTHER }])
    expect(existsSync(made)).toBe(true)
  })

  it.each(['EPERM', 'EACCES', 'EBUSY'])(
    'tries again while another program has the new file open (%s)',
    async (code) => {
      const s = await setup()
      await ready(s)
      const { id, run } = await startJob(s)
      await make(s, 1234)
      vi.mocked(rename)
        .mockRejectedValueOnce(fileError(code))
        .mockRejectedValueOnce(fileError(code))
      run.end(0)
      await until(() => jobEvents(s).length > 0)
      expect(jobEvents(s)).toEqual([
        { type: 'done', jobId: id, filePath: finalFile(s), totalBytes: 1234 }
      ])
      expect(s.wait.mock.calls).toEqual([[200], [200]])
    }
  )

  it('gives up after five more tries and keeps the work folder', async () => {
    const s = await setup()
    await ready(s)
    const { id, run } = await startJob(s)
    const made = await make(s)
    for (let i = 0; i < 6; i++) vi.mocked(rename).mockRejectedValueOnce(fileError('EBUSY'))
    run.end(0)
    await until(() => jobEvents(s).length > 0)
    expect(jobEvents(s)).toEqual([{ type: 'failed', jobId: id, reason: FAILED }])
    expect(s.wait.mock.calls).toEqual([[200], [200], [200], [200], [200]])
    expect(existsSync(made)).toBe(true)
    expect(existsSync(finalFile(s))).toBe(false)
  })

  it('fails at once when the file cannot be moved for another reason', async () => {
    const s = await setup()
    await ready(s)
    const { id, run } = await startJob(s)
    const made = await make(s)
    vi.mocked(rename).mockRejectedValueOnce(fileError('EXDEV'))
    run.end(0)
    await until(() => jobEvents(s).length > 0)
    expect(jobEvents(s)).toEqual([{ type: 'failed', jobId: id, reason: FAILED }])
    expect(s.wait).not.toHaveBeenCalled()
    expect(existsSync(made)).toBe(true)
  })

  it('leaves a file alone that takes the name between two tries', async () => {
    const s = await setup()
    await ready(s)
    const { id, run } = await startJob(s)
    const made = await make(s)
    vi.mocked(rename).mockImplementationOnce(async () => {
      await writeFile(finalFile(s), 'a file of the owner')
      throw fileError('EPERM')
    })
    run.end(0)
    await until(() => jobEvents(s).length > 0)
    expect(jobEvents(s)).toEqual([{ type: 'failed', jobId: id, reason: ANOTHER }])
    expect(readFileSync(finalFile(s), 'utf8')).toBe('a file of the owner')
    expect(existsSync(made)).toBe(true)
  })

  it('fails when there is no file', async () => {
    const s = await setup()
    await ready(s)
    const { id, run } = await startJob(s)
    run.end(0)
    await until(() => jobEvents(s).length > 0)
    expect(jobEvents(s)).toEqual([{ type: 'failed', jobId: id, reason: FAILED }])
    expect(s.engine.has(id)).toBe(false)
  })

  it('says a live stream is not supported when the filter left it out', async () => {
    const s = await setup()
    await ready(s)
    const { id, run } = await startJob(s)
    run.out('[download] clip does not pass filter (!is_live), skipping ..')
    run.end(0)
    await until(() => jobEvents(s).length > 0)
    expect(jobEvents(s)).toEqual([
      { type: 'failed', jobId: id, reason: 'Live streams are not supported' }
    ])
  })

  it('fails with the reason of an error line and keeps the work folder', async () => {
    const s = await setup()
    await ready(s)
    const { id, run } = await startJob(s)
    run.err('ERROR: [x] 1: Requested format is not available')
    run.end(1)
    await until(() => jobEvents(s).length > 0)
    expect(jobEvents(s)).toEqual([{ type: 'failed', jobId: id, reason: QUALITY }])
    expect(existsSync(workFolder(s))).toBe(true)
    expect(s.engine.has(id)).toBe(false)
    expect(s.fake.runs).toHaveLength(2)
  })

  const REFUSED =
    'ERROR: \r[download] Got error: HTTP Error 403: Forbidden. Giving up after 10 retries'
  const LOST = 'ERROR: fragment 6 not found, unable to continue'
  /** What it often says instead when several pieces come at once. */
  const CLOSED = 'ERROR: write to closed file'

  it.each([
    ['the reason before it', [REFUSED, LOST], 'The site refused the download'],
    ['the reason after it', [LOST, REFUSED], 'The site refused the download'],
    ['itself when it stands alone', [LOST], 'Could not reach the site'],
    ['the reason before it (closed file)', [REFUSED, CLOSED], 'The site refused the download'],
    ['the reason before both', [REFUSED, LOST, CLOSED], 'The site refused the download'],
    ['itself when it stands alone (closed file)', [CLOSED], 'Could not reach the site']
  ])('lets a line about a lost piece give way to %s', async (_, lines, reason) => {
    const s = await setup()
    await ready(s)
    const { id, run } = await startJob(s)
    for (const line of lines) run.err(line)
    run.end(1)
    await until(() => jobEvents(s).length > 0)
    expect(jobEvents(s)).toEqual([{ type: 'failed', jobId: id, reason }])
  })

  it('starts a run that ended without an error again, three times', async () => {
    const s = await setup()
    await ready(s)
    const { id, run } = await startJob(s)
    const part = path.join(workFolder(s), 'My clip.f137.mp4.part')
    await writeFile(part, 'x')
    run.end(1)
    const second = await s.fake.next()
    expect(s.wait).toHaveBeenCalledWith(2000)
    expect(second.args).toEqual(run.args)
    expect(existsSync(part)).toBe(true)
    expect(jobEvents(s)).toEqual([])
    second.end(1)
    const third = await s.fake.next()
    third.end(null)
    const fourth = await s.fake.next()
    expect(s.wait).toHaveBeenCalledTimes(3)
    fourth.end(1)
    await until(() => jobEvents(s).length > 0)
    expect(jobEvents(s)).toEqual([
      { type: 'failed', jobId: id, reason: 'Video engine stopped unexpectedly' }
    ])
    expect(s.engine.has(id)).toBe(false)
    expect(s.fake.runs).toHaveLength(5)
  })

  it('counts a job waiting to start again as busy', async () => {
    let release: () => void = () => {}
    const wait = vi.fn<(ms: number) => Promise<void>>(
      (): Promise<void> =>
        new Promise((resolve) => {
          release = resolve
        })
    )
    const s = await setup({ wait })
    await ready(s)
    const { id, run } = await startJob(s)
    run.end(1)
    await until(() => wait.mock.calls.length === 1)
    expect(s.engine.busy()).toBe(true)
    expect(s.engine.has(id)).toBe(true)
    release()
    await s.fake.next()
    expect(s.engine.busy()).toBe(true)
  })

  it('leaves temp alone while another program runs', async () => {
    const s = await setup()
    await ready(s)
    const mei = path.join(s.dataFolder, 'temp', '_MEI9')
    const a = await startJob(s)
    const b = await startJob(s, { fileName: 'Other.mp4' })
    await mkdir(mei, { recursive: true })
    await writeFile(path.join(mei, 'python.dll'), 'x')
    b.run.err('ERROR: [x] 1: Video unavailable')
    b.run.end(1)
    await until(() => jobEvents(s).length > 0)
    await sleep(50)
    expect(existsSync(mei)).toBe(true)
    await s.engine.cancel(a.id)
    await until(() => !existsSync(mei))
  })
})

describe('pause, resume and cancel', () => {
  it('pauses and resumes', async () => {
    const s = await setup()
    await ready(s)
    const { id, run } = await startJob(s)
    await s.engine.pause(id)
    expect(run.stopped).toBe(true)
    expect(s.engine.has(id)).toBe(true)
    expect(s.engine.busy()).toBe(false)
    await sleep(20)
    expect(jobEvents(s)).toEqual([])
    await s.engine.resume(id)
    const again = await s.fake.next()
    expect(again.args).toEqual(run.args)
    run.out('dm-progress|downloading|100|1000|NA|NA|NA|NA|137')
    run.end(1)
    await sleep(20)
    expect(jobEvents(s)).toEqual([])
    expect(s.engine.busy()).toBe(true)
  })

  it('does not empty the work folder on resume', async () => {
    const s = await setup()
    await ready(s)
    const { id } = await startJob(s)
    const part = path.join(workFolder(s), 'My clip.f137.mp4.part')
    await writeFile(part, 'x')
    await s.engine.pause(id)
    await s.engine.resume(id)
    await s.fake.next()
    expect(existsSync(part)).toBe(true)
  })

  it('cancels', async () => {
    const s = await setup()
    await ready(s)
    const { id, run } = await startJob(s)
    await s.engine.cancel(id)
    expect(run.stopped).toBe(true)
    expect(s.engine.has(id)).toBe(false)
    await sleep(20)
    expect(jobEvents(s)).toEqual([])
    expect(notedPids(s)).toEqual([])
  })

  it('counts a finished part once when the next one is paused and resumed', async () => {
    const s = await setup()
    await ready(s)
    const { id, run } = await startJob(s)
    run.out('dm-progress|finished|NA|1000|NA|NA|NA|NA|137')
    run.out('dm-progress|downloading|50|200|NA|NA|NA|NA|140')
    await s.engine.pause(id)
    await s.engine.resume(id)
    const again = await s.fake.next()
    again.out('dm-progress|finished|NA|1000|NA|NA|NA|NA|137')
    again.out('dm-progress|downloading|60|200|NA|NA|NA|NA|140')
    expect(lastEvent(s)).toMatchObject({ type: 'progress', doneBytes: 1060, totalBytes: 1200 })
  })

  it('resolves for an id it does not know', async () => {
    const s = await setup()
    await ready(s)
    await expect(s.engine.pause('nope')).resolves.toBeUndefined()
    await expect(s.engine.resume('nope')).resolves.toBeUndefined()
    await expect(s.engine.cancel('nope')).resolves.toBeUndefined()
  })
})

describe('stopping while the finished file is moved out', () => {
  /** A job whose program has ended well and whose file is just being moved out. */
  async function moving(
    s: Setup
  ): Promise<{ id: string; made: string; held: ReturnType<typeof holdNext> }> {
    await ready(s)
    const { id, run } = await startJob(s)
    const made = await make(s, 1234)
    const held = holdNext(vi.mocked(rename))
    run.end(0)
    await until(held.reached)
    return { id, made, held }
  }

  /** Whether a promise is still waiting a moment later. */
  async function waits(what: Promise<void>): Promise<boolean> {
    return Promise.race([what.then(() => false), sleep(20).then(() => true)])
  }

  it('cancels once the move is over, with the file back in the work folder', async () => {
    const s = await setup()
    const { id, made, held } = await moving(s)
    const cancelled = s.engine.cancel(id)
    expect(await waits(cancelled)).toBe(true)
    held.release()
    await cancelled
    expect(existsSync(finalFile(s))).toBe(false)
    expect(readFileSync(made)).toHaveLength(1234)
    expect(jobEvents(s)).toEqual([])
    await s.engine.discard({ folder: s.downloads, fileName: 'My clip.mp4' })
    expect(readdirSync(s.downloads)).toEqual([])
  })

  it('quits once the move is over, with the file back in the work folder', async () => {
    const s = await setup()
    const { made, held } = await moving(s)
    const disposed = s.engine.dispose()
    expect(await waits(disposed)).toBe(true)
    held.release()
    await disposed
    expect(existsSync(finalFile(s))).toBe(false)
    expect(readFileSync(made)).toHaveLength(1234)
    expect(jobEvents(s)).toEqual([])
  })

  it('quits after a cancel that still waits for the move', async () => {
    const s = await setup()
    const { id, made, held } = await moving(s)
    const cancelled = s.engine.cancel(id)
    const disposed = s.engine.dispose()
    expect(await waits(disposed)).toBe(true)
    held.release()
    await Promise.all([cancelled, disposed])
    expect(existsSync(made)).toBe(true)
  })

  it('puts the file back when the app quits while the work folder is cleared away', async () => {
    const s = await setup()
    await ready(s)
    const { run } = await startJob(s)
    const made = await make(s, 1234)
    const held = holdNext(vi.mocked(rmdir) as Mock<(folder: string) => Promise<void>>)
    run.end(0)
    await until(held.reached)
    expect(existsSync(finalFile(s))).toBe(true)
    const disposed = s.engine.dispose()
    held.release()
    await disposed
    // Nobody was told of the finished video, so a later start must not find its name taken.
    expect(jobEvents(s)).toEqual([])
    expect(existsSync(finalFile(s))).toBe(false)
    expect(readFileSync(made)).toHaveLength(1234)
  })

  it('does not try again after a cancel', async () => {
    let release: () => void = () => {}
    const wait = vi.fn<(ms: number) => Promise<void>>(
      (): Promise<void> =>
        new Promise((resolve) => {
          release = resolve
        })
    )
    const s = await setup({ wait })
    await ready(s)
    const { id, run } = await startJob(s)
    const made = await make(s)
    vi.mocked(rename).mockRejectedValueOnce(fileError('EBUSY'))
    run.end(0)
    await until(() => wait.mock.calls.length === 1)
    const cancelled = s.engine.cancel(id)
    release()
    await cancelled
    expect(rename).toHaveBeenCalledTimes(1)
    expect(existsSync(made)).toBe(true)
    expect(jobEvents(s)).toEqual([])
  })

  it('finishes the video when it is paused then', async () => {
    const s = await setup()
    const { id, held } = await moving(s)
    const paused = s.engine.pause(id)
    const resumed = s.engine.resume(id)
    expect(await waits(paused)).toBe(true)
    held.release()
    await Promise.all([paused, resumed])
    expect(jobEvents(s)).toEqual([
      { type: 'done', jobId: id, filePath: finalFile(s), totalBytes: 1234 }
    ])
    expect(s.engine.has(id)).toBe(false)
    expect(s.fake.runs).toHaveLength(2)
  })
})

describe('carrying on with a stream', () => {
  const NOTE = 'x.mp4.ytdl'
  const JOINED = 'x.mp4.part'
  /** A fetched piece, and the part of a file that does not come in pieces. */
  const KEPT = ['x.f1.m4a.part', 'x.mp4.part-Frag7']

  const leaveParts: Leave = async (s) => {
    await mkdir(workFolder(s), { recursive: true })
    for (const name of [NOTE, JOINED, ...KEPT]) {
      await writeFile(path.join(workFolder(s), name), 'x')
    }
  }

  /** A paused job with these files in its work folder. */
  async function pausedJob(s: Setup, leave = leaveParts, format = PAIR): Promise<string> {
    const { id } = await startJob(s, format)
    await s.engine.pause(id)
    await leave(s)
    return id
  }

  type Go = (s: Setup, leave?: Leave, format?: { videoFormat: string }) => Promise<unknown>

  /** The ways a program is started on what an earlier one left, and how many programs ran then. */
  const ways: Array<[string, number, Go]> = [
    [
      'a start that carries on',
      2,
      async (s, leave = leaveParts, format = PAIR) => {
        await leave(s)
        await s.engine.start(spec(s.downloads, { ...format, continuePartial: true }))
      }
    ],
    ['a resume', 3, async (s, ...left) => s.engine.resume(await pausedJob(s, ...left))],
    [
      'a restart',
      3,
      async (s, leave = leaveParts, format = PAIR) => {
        const { run } = await startJob(s, format)
        await leave(s)
        run.end(1)
      }
    ]
  ]

  it.each(ways)('forgets the joined file before %s, and keeps the pieces', async (_, runs, go) => {
    const s = await setup()
    await ready(s)
    await go(s)
    await until(() => s.fake.runs.length === runs)
    expect(readdirSync(workFolder(s)).sort()).toEqual(KEPT)
  })

  it.each(ways)('fails and starts nothing when it cannot: %s', async (_, runs, go) => {
    const s = await setup()
    await ready(s)
    vi.mocked(unlink).mockRejectedValueOnce(fileError('EBUSY'))
    let thrown: string | null = null
    await go(s).catch((err: Error) => (thrown = err.message))
    await until(() => thrown !== null || jobEvents(s).length > 0)
    if (thrown !== null) expect(thrown).toBe(FAILED)
    else expect(jobEvents(s)).toEqual([{ type: 'failed', jobId: 'v1', reason: FAILED }])
    expect(s.fake.runs).toHaveLength(runs - 1)
    expect(s.engine.busy()).toBe(false)
    // The part goes first: a note without its part makes yt-dlp start over.
    expect(readdirSync(workFolder(s)).sort()).toEqual([...KEPT, JOINED, NOTE].sort())
  })

  // yt-dlp writes the MP4 of a WebM file straight to its last name, and takes one that stands
  // there for finished. It removes the WebM only when the MP4 is whole.
  it.each(ways)('forgets an MP4 beside the file it is made of before %s', async (_, runs, go) => {
    const s = await setup()
    await ready(s)
    await go(s, leaving('mp4', 'webm'))
    await until(() => s.fake.runs.length === runs)
    expect(endingsIn(s)).toEqual(['webm'])
  })

  it.each(ways)('does so when the ending has capitals before %s', async (_, runs, go) => {
    const s = await setup()
    await ready(s)
    await go(s, leaving('MOV', 'MOV.mp4'), SINGLE)
    await until(() => s.fake.runs.length === runs)
    expect(endingsIn(s)).toEqual(['MOV'])
  })

  it.each([
    [['MOV', 'MOV.mp4', 'mp4'], ['MOV']],
    [['MOV.mp4', 'webm'], ['webm']],
    [['fLv', 'fLv.mp4'], ['fLv']],
    // An address can end like yt-dlp's unfinished files, whose own names have one more dot.
    [['PART', 'PART.mp4'], ['PART']],
    [['mp4', 'part'], ['part']],
    [['mp4', 'ytdl'], []]
  ])('forgets every MP4 while an original is there: %j', async (endings, left) => {
    const s = await setup()
    await ready(s)
    await leaving(...endings)(s)
    await startJob(s, { ...SINGLE, continuePartial: true })
    expect(endingsIn(s)).toEqual(left)
  })

  it.each(ways)('gives a whole MP4 the name yt-dlp looks for before %s', async (_, runs, go) => {
    const s = await setup()
    await ready(s)
    await go(s, leaving('MOV.mp4'), SINGLE)
    await until(() => s.fake.runs.length === runs)
    expect(endingsIn(s)).toEqual(['mp4'])
    expect(readFileSync(madeFileFor(finalFile(s)), 'utf8')).toBe('MOV.mp4')
  })

  it.each([
    ['alone', SINGLE, ['mp4']],
    // On Windows this is the same name as the one in small letters.
    ['alone, with its ending in capitals', SINGLE, ['MP4']],
    ['beside another that could be meant', SINGLE, ['MOV.mp4', 'mp4']],
    ['beside the parts of a pair', PAIR, ['f1.webm', 'f2.webm', 'mp4']],
    ['beside the parts of a pair in capitals', PAIR, ['f1.MOV', 'f2.M4A', 'fHD.mp4', 'mp4']],
    ['beside unfinished files', PAIR, ['f1.webm.part', 'mp4', 'mp4.part', 'temp.mp4', 'webm.part']]
  ])('keeps an MP4 that stands %s', async (_, format, endings) => {
    const s = await setup()
    await ready(s)
    await leaving(...endings)(s)
    await startJob(s, { ...format, continuePartial: true })
    expect(endingsIn(s)).toEqual(endings)
  })

  it('takes no part of a pair for its MP4 when it carries on', async () => {
    const s = await setup()
    await ready(s)
    await leaving('f1.MOV', 'f1.MOV.mp4', 'fHD.mp4')(s)
    await startJob(s, { ...PAIR, continuePartial: true })
    expect(endingsIn(s)).toEqual(['f1.MOV', 'f1.MOV.mp4', 'fHD.mp4'])
  })

  it.each([
    ['mp4', 'webm'],
    ['MOV', 'MOV.mp4'],
    // The file that tells the MP4 may be half made must not go first.
    ['mp4', 'ytdl']
  ])('starts nothing when the MP4 of %s and %s cannot be deleted', async (...endings) => {
    const s = await setup()
    await ready(s)
    await leaving(...endings)(s)
    vi.mocked(unlink).mockRejectedValueOnce(fileError('EBUSY'))
    const again = spec(s.downloads, { ...SINGLE, continuePartial: true })
    await expect(s.engine.start(again)).rejects.toThrow(FAILED)
    expect(vi.mocked(unlink).mock.lastCall?.[0]).toMatch(/\.mp4$/)
    expect(s.fake.runs).toHaveLength(1)
    expect(endingsIn(s)).toEqual(endings)
  })

  it('forgets a joined file whose note is gone, when its pieces are there', async () => {
    const s = await setup()
    await ready(s)
    // yt-dlp removes the note just before it gives the joined file its name.
    await leaveParts(s)
    await unlink(path.join(workFolder(s), NOTE))
    await startJob(s, { continuePartial: true })
    expect(readdirSync(workFolder(s)).sort()).toEqual(KEPT)
  })

  it('leaves a folder alone whose name ends like a note', async () => {
    const s = await setup()
    await ready(s)
    await mkdir(path.join(workFolder(s), 'folder.ytdl'), { recursive: true })
    await startJob(s, { continuePartial: true })
    expect(readdirSync(workFolder(s))).toEqual(['folder.ytdl'])
  })

  it.each(['pause', 'cancel', 'dispose'] as const)(
    'does not start again when %s comes while a resume clears up',
    async (stop) => {
      const s = await setup()
      await ready(s)
      const id = await pausedJob(s)
      const held = holdNext(vi.mocked(unlink) as Mock<(file: string) => Promise<void>>)
      const resumed = s.engine.resume(id)
      await until(held.reached)
      // It is about to start: an update may not slip in.
      expect(s.engine.busy()).toBe(true)
      const stopped = s.engine[stop](id)
      held.release()
      await Promise.all([resumed, stopped])
      await sleep(20)
      expect(s.fake.runs).toHaveLength(2)
      expect(s.engine.busy()).toBe(false)
      expect(s.engine.has(id)).toBe(stop === 'pause')
      expect(jobEvents(s)).toEqual([])
      if (stop !== 'pause') return
      await s.engine.resume(id)
      expect(s.fake.runs).toHaveLength(3)
    }
  )
})

describe('setSpeedLimit', () => {
  function limitIn(args: string[]): string | null {
    const at = args.indexOf('--limit-rate')
    return at === -1 ? null : args[at + 1]
  }

  it('holds for jobs started afterwards', async () => {
    const s = await setup()
    await ready(s)
    const first = await startJob(s)
    await s.engine.setSpeedLimit(65536)
    const second = await startJob(s, { fileName: 'Two.mp4' })
    expect(limitIn(second.run.args)).toBe('65536')
    expect(first.run.stopped).toBe(false)
    expect(s.fake.runs).toHaveLength(3)
    await s.engine.setSpeedLimit(null)
    const third = await startJob(s, { fileName: 'Three.mp4' })
    expect(limitIn(third.run.args)).toBeNull()
  })

  it('gives a resumed job the limit that holds now', async () => {
    const s = await setup()
    await ready(s)
    const { id } = await startJob(s)
    await s.engine.pause(id)
    await s.engine.setSpeedLimit(65536)
    await s.engine.resume(id)
    const again = await s.fake.next()
    expect(again.args).toEqual(jobArgs(spec(s.downloads), { tools: TOOLS, limitBps: 65536 }))
  })

  it('gives a resumed job no limit once the limit is off', async () => {
    const s = await setup()
    await ready(s)
    await s.engine.setSpeedLimit(65536)
    const { id } = await startJob(s)
    await s.engine.pause(id)
    await s.engine.setSpeedLimit(null)
    await s.engine.resume(id)
    const again = await s.fake.next()
    expect(again.args).toEqual(jobArgs(spec(s.downloads), { tools: TOOLS, limitBps: null }))
  })

  it.each([
    ['set', null, 65536, 8, 1],
    ['lifted', 65536, null, 1, 8]
  ])(
    'tells how many pieces come at once after a limit was %s',
    async (_, first, second, before, after) => {
      const PROGRESS = 'dm-progress|downloading|2097152|NA|31457280|1000|3|12|hls-1080'
      const s = await setup()
      await ready(s)
      await s.engine.setSpeedLimit(first)
      const { id, run } = await startJob(s, { connections: 8, videoFormat: 'hls-1080' })
      run.out(PROGRESS)
      expect(lastEvent(s)).toMatchObject({ type: 'progress', connections: before })
      await s.engine.pause(id)
      await s.engine.setSpeedLimit(second)
      await s.engine.resume(id)
      ;(await s.fake.next()).out(PROGRESS)
      expect(lastEvent(s)).toMatchObject({ type: 'progress', connections: after })
    }
  )

  it('starts a job again with its first arguments', async () => {
    const s = await setup()
    await ready(s)
    const { run } = await startJob(s)
    await s.engine.setSpeedLimit(65536)
    run.end(1)
    const again = await s.fake.next()
    expect(s.wait).toHaveBeenCalledWith(2000)
    expect(again.args).toEqual(run.args)
  })
})

describe('leftovers', () => {
  it('has leftovers once the work folder exists, and discards them', async () => {
    const s = await setup()
    await ready(s)
    const file = { folder: s.downloads, fileName: 'My clip.mp4' }
    expect(s.engine.hasLeftovers(file)).toBe(false)
    const { id } = await startJob(s)
    expect(s.engine.hasLeftovers(file)).toBe(true)
    await s.engine.cancel(id)
    await writeFile(path.join(workFolder(s), 'My clip.f137.mp4.part'), 'x')
    await s.engine.discard(file)
    expect(existsSync(workFolder(s))).toBe(false)
    expect(existsSync(path.join(s.downloads, '.video-parts'))).toBe(false)
    expect(s.engine.hasLeftovers(file)).toBe(false)
  })

  it('leaves a work folder that holds a folder', async () => {
    const s = await setup()
    await ready(s)
    const file = { folder: s.downloads, fileName: 'My clip.mp4' }
    const inner = path.join(workFolder(s), 'inner')
    await mkdir(inner, { recursive: true })
    await writeFile(path.join(inner, 'kept.txt'), 'x')
    const plain = path.join(workFolder(s), 'My clip.f137.mp4.part')
    await writeFile(plain, 'x')
    await s.engine.discard(file)
    expect(existsSync(plain)).toBe(false)
    expect(existsSync(path.join(inner, 'kept.txt'))).toBe(true)
    expect(existsSync(workFolder(s))).toBe(true)
    expect(existsSync(path.join(s.downloads, '.video-parts'))).toBe(true)
  })
})

describe('ask', () => {
  const URL = 'https://example.com/watch?v=1'

  it('runs the inspect arguments and answers the json', async () => {
    const s = await setup()
    await ready(s)
    const asked = s.engine.ask(URL)
    const run = await s.fake.next()
    expect(run.exe).toBe(EXE)
    expect(run.args).toEqual(inspectArgs(URL, TOOLS))
    expect(run.env.TEMP).toBe(path.join(s.dataFolder, 'temp'))
    expect(s.engine.busy()).toBe(true)
    run.out('{"title":"x"}')
    run.end(0)
    expect(await asked).toEqual({ ok: true, answer: { title: 'x' } })
    expect(s.engine.busy()).toBe(false)
  })

  it('refuses a protected video', async () => {
    const s = await setup()
    await ready(s)
    const asked = s.engine.ask(URL)
    const run = await s.fake.next()
    run.out('null')
    run.err('ERROR: [generic] 1: This video is DRM protected')
    run.end(1)
    expect(await asked).toEqual({
      ok: false,
      reason: "Protected video, can't download",
      protected: true,
      definite: true
    })
  })

  it('says of a video that needs a login that this is certain', async () => {
    const s = await setup()
    await ready(s)
    const asked = s.engine.ask(URL)
    const run = await s.fake.next()
    run.err('ERROR: [x] 1: Private video. Sign in if you have access')
    run.end(1)
    expect(await asked).toEqual({ ok: false, reason: 'This video needs a login', definite: true })
  })

  it('gives the reason of the error line', async () => {
    const s = await setup()
    await ready(s)
    const asked = s.engine.ask(URL)
    const run = await s.fake.next()
    run.out('null')
    run.err('ERROR: Unsupported URL: https://example.com/watch?v=1')
    run.end(1)
    expect(await asked).toEqual({ ok: false, reason: 'No video found on this page' })
  })

  it.each([
    ['not json', 0],
    ['{"title":"x"}', 1],
    ['{"a":1}\n{"b":2}', 0]
  ])('cannot read %j with exit code %i', async (output, code) => {
    const s = await setup()
    await ready(s)
    const asked = s.engine.ask(URL)
    const run = await s.fake.next()
    for (const line of output.split('\n')) run.out(line)
    run.end(code)
    expect(await asked).toEqual({ ok: false, reason: "The site's answer could not be read" })
  })

  it('stops a run that takes longer than 60000 ms', async () => {
    const s = await setup()
    await ready(s)
    vi.useFakeTimers()
    try {
      const asked = s.engine.ask(URL)
      const run = await s.fake.next()
      await vi.advanceTimersByTimeAsync(59999)
      expect(run.stopped).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      expect(run.stopped).toBe(true)
      expect(await asked).toEqual({ ok: false, reason: 'The site took too long to answer' })
    } finally {
      vi.useRealTimers()
    }
  })

  it('says the engine could not start before init', async () => {
    const s = await setup()
    expect(await s.engine.ask(URL)).toEqual({ ok: false, reason: 'Video engine could not start' })
    expect(s.fake.runs).toHaveLength(0)
  })
})

describe('a login from a browser', () => {
  const URL = 'https://video.test/watch?v=1'
  const SID: SiteCookie = {
    domain: 'video.test',
    hostOnly: false,
    path: '/',
    secure: true,
    httpOnly: true,
    expires: 1798761600,
    name: 'sid',
    value: 'a=b'
  }
  const COULD_NOT_START = 'Video engine could not start'
  /** What yt-dlp prints about a cookie file it cannot read: it quotes the line. */
  const QUOTED = "ERROR: odd words about a cookie: '.video.test\\tTRUE\\t/\\tTRUE\\t0\\tsid\\ta=b'"

  function loginFolder(s: Setup): string {
    return path.join(s.dataFolder, 'cookies')
  }

  function loginFiles(s: Setup): string[] {
    const folder = loginFolder(s)
    return existsSync(folder) ? readdirSync(folder).map((name) => path.join(folder, name)) : []
  }

  /** The login file there is now. There must be one and no more. */
  function loginFile(s: Setup): string {
    const files = loginFiles(s)
    expect(files).toHaveLength(1)
    return files[0]
  }

  /** The arguments of a job with this login file. */
  function argsWith(s: Setup, cookieFile: string): string[] {
    return jobArgs(spec(s.downloads), { tools: TOOLS, limitBps: null, cookieFile })
  }

  /** Puts a file where the folder for the logins should be, so that none can be written. */
  async function blockFolder(s: Setup): Promise<void> {
    await rm(loginFolder(s), { recursive: true, force: true })
    await writeFile(loginFolder(s), 'x')
  }

  describe('that belongs to the parent of the site alone', () => {
    const AT = 'https://www.video.test/watch?v=1'
    const OWN: SiteCookie = { ...SID, hostOnly: true, name: 'own' }
    const ways: [string, (s: Setup, cookies: SiteCookie[]) => Promise<FakeRun>][] = [
      [
        'a question',
        async (s, cookies) => {
          void s.engine.ask(AT, { cookies })
          return s.fake.next()
        }
      ],
      ['a job', async (s, cookies) => (await startJob(s, { url: AT, cookies })).run]
    ]

    it.each(ways)('is not in the file for %s', async (_, startWith) => {
      const s = await setup()
      await ready(s)
      const run = await startWith(s, [OWN, SID])
      const file = loginFile(s)
      expect(run.args).toContain(`--cookies=${file}`)
      expect(readFileSync(file, 'utf8')).toBe(cookieFileText([SID], URL))
      run.end(1)
    })

    it.each(ways)('makes no file for %s when there is no other', async (_, startWith) => {
      const s = await setup()
      await ready(s)
      const run = await startWith(s, [OWN])
      expect(run.args.filter((arg) => arg.startsWith('--cookies'))).toEqual([])
      expect(loginFiles(s)).toEqual([])
      run.end(1)
    })
  })

  describe('for a question', () => {
    async function asking(s: Setup): Promise<{ asked: Promise<unknown>; run: FakeRun }> {
      const asked = s.engine.ask(URL, { cookies: [SID] })
      return { asked, run: await s.fake.next() }
    }

    it('stands in one file while the program runs, and the program is told its name', async () => {
      const s = await setup()
      await ready(s)
      const { asked, run } = await asking(s)
      const file = loginFile(s)
      expect(path.basename(file)).toMatch(/^[0-9a-f]{32}\.txt$/)
      expect(readFileSync(file, 'utf8')).toBe(cookieFileText([SID], URL))
      expect(run.args).toEqual(inspectArgs(URL, TOOLS, { cookieFile: file }))
      run.out('{"title":"x"}')
      run.end(0)
      expect(await asked).toEqual({ ok: true, answer: { title: 'x' } })
    })

    it.each([0, 1, null])('is gone once the program ended with code %s', async (code) => {
      const s = await setup()
      await ready(s)
      const { asked, run } = await asking(s)
      loginFile(s)
      run.end(code)
      await asked
      expect(loginFiles(s)).toEqual([])
    })

    it('is gone once the program was stopped for taking too long', async () => {
      const s = await setup()
      await ready(s)
      vi.useFakeTimers()
      try {
        const { asked } = await asking(s)
        loginFile(s)
        await vi.advanceTimersByTimeAsync(60000)
        expect(await asked).toEqual({ ok: false, reason: 'The site took too long to answer' })
        expect(loginFiles(s)).toEqual([])
      } finally {
        vi.useRealTimers()
      }
    })

    it('makes no file for headers alone, and none for an empty list', async () => {
      const s = await setup()
      await ready(s)
      const headers = { Referer: 'https://a.test/', 'User-Agent': 'UA 1' }
      const first = s.engine.ask(URL, { headers })
      const second = s.engine.ask(URL, { cookies: [] })
      const runs = [await s.fake.next(), await s.fake.next()]
      expect(runs[0].args).toEqual(inspectArgs(URL, TOOLS, { headers }))
      expect(runs[1].args).toEqual(inspectArgs(URL, TOOLS))
      expect(existsSync(loginFolder(s))).toBe(false)
      for (const run of runs) run.end(1)
      await Promise.all([first, second])
    })

    it('starts nothing when the file cannot be written', async () => {
      const s = await setup()
      await ready(s)
      await blockFolder(s)
      expect(await s.engine.ask(URL, { cookies: [SID] })).toEqual({
        ok: false,
        reason: COULD_NOT_START
      })
      expect(s.fake.runs).toHaveLength(1)
      expect(s.engine.busy()).toBe(false)
    })

    it('leaves no part of a file behind that could not be written to its end', async () => {
      const s = await setup()
      await ready(s)
      const write = vi.mocked(writeFileSync).getMockImplementation() as typeof writeFileSync
      vi.mocked(writeFileSync).mockImplementationOnce((file, text, options) => {
        write(file, String(text).slice(0, -2), options)
        throw fileError('ENOSPC')
      })
      expect(await s.engine.ask(URL, { cookies: [SID] })).toMatchObject({ ok: false })
      expect(existsSync(loginFolder(s))).toBe(true)
      expect(loginFiles(s)).toEqual([])
      expect(s.fake.runs).toHaveLength(1)
    })

    it('never writes over a file that is there, nor deletes it', async () => {
      const s = await setup()
      await ready(s)
      const there = path.join(loginFolder(s), `${'0'.repeat(32)}.txt`)
      await mkdir(loginFolder(s))
      await writeFile(there, 'of another program')
      vi.mocked(randomUUID).mockReturnValueOnce('00000000-0000-0000-0000-000000000000')
      expect(await s.engine.ask(URL, { cookies: [SID] })).toEqual({
        ok: false,
        reason: COULD_NOT_START
      })
      expect(readFileSync(there, 'utf8')).toBe('of another program')
      expect(s.fake.runs).toHaveLength(1)
    })

    it('shows nothing of it in the reason when yt-dlp quotes it', async () => {
      const s = await setup()
      await ready(s)
      const { asked, run } = await asking(s)
      run.err(QUOTED)
      run.end(1)
      expect(await asked).toEqual({ ok: false, reason: FAILED })
    })
  })

  describe('for a job', () => {
    const LOGIN = { cookies: [SID] }

    it('stands in one file while its program runs, and the program is told its name', async () => {
      const s = await setup()
      await ready(s)
      const { run } = await startJob(s, LOGIN)
      const file = loginFile(s)
      expect(readFileSync(file, 'utf8')).toBe(cookieFileText([SID], URL))
      expect(run.args).toEqual(argsWith(s, file))
    })

    it.each([
      ['done', 0],
      ['failed', 1]
    ])('is gone by the time the job is said to be %s', async (type, code) => {
      const s = await setup()
      await ready(s)
      const { run } = await startJob(s, LOGIN)
      let left: string[] | null = null
      s.engine.on((e) => {
        if (e.type === type) left = loginFiles(s)
      })
      loginFile(s)
      await make(s)
      run.err('ERROR: [x] 1: Video unavailable')
      run.end(code)
      await until(() => left !== null)
      expect(left).toEqual([])
    })

    it.each(['pause', 'cancel', 'dispose'] as const)('is gone after %s', async (stop) => {
      const s = await setup()
      await ready(s)
      const { id } = await startJob(s, LOGIN)
      loginFile(s)
      await s.engine[stop](id)
      expect(loginFiles(s)).toEqual([])
    })

    it('gets a new file for a resume', async () => {
      const s = await setup()
      await ready(s)
      const { id } = await startJob(s, LOGIN)
      const first = loginFile(s)
      await s.engine.pause(id)
      await s.engine.resume(id)
      const again = await s.fake.next()
      const second = loginFile(s)
      expect(second).not.toBe(first)
      expect(readFileSync(second, 'utf8')).toBe(cookieFileText([SID], URL))
      expect(again.args).toEqual(argsWith(s, second))
    })

    it('gets a new file for the start after an unexpected end', async () => {
      const s = await setup()
      await ready(s)
      const { run } = await startJob(s, LOGIN)
      const first = loginFile(s)
      run.end(1)
      const again = await s.fake.next()
      const second = loginFile(s)
      expect(second).not.toBe(first)
      expect(readFileSync(second, 'utf8')).toBe(cookieFileText([SID], URL))
      expect(again.args).toEqual(argsWith(s, second))
    })

    it('has a file of its own beside that of another job', async () => {
      const s = await setup()
      await ready(s)
      const one = await startJob(s, LOGIN)
      const first = loginFile(s)
      const two = await startJob(s, { ...LOGIN, fileName: 'Other.mp4' })
      const files = loginFiles(s)
      expect(files).toHaveLength(2)
      expect(two.run.args).toContain(`--cookies=${files.find((file) => file !== first)}`)
      await s.engine.cancel(one.id)
      expect(loginFiles(s)).toEqual(files.filter((file) => file !== first))
    })

    it('rejects a start and starts nothing when the file cannot be written', async () => {
      const s = await setup()
      await ready(s)
      await blockFolder(s)
      await expect(s.engine.start(spec(s.downloads, LOGIN))).rejects.toThrow(COULD_NOT_START)
      expect(s.fake.runs).toHaveLength(1)
      expect(s.engine.has('v1')).toBe(false)
      expect(s.engine.busy()).toBe(false)
    })

    it.each([
      ['a resume', (s: Setup, id: string) => s.engine.pause(id).then(() => blockFolder(s))],
      ['a start after an unexpected end', (s: Setup) => blockFolder(s)]
    ])('fails at %s when the file cannot be written', async (what, prepare) => {
      const s = await setup()
      await ready(s)
      const { id, run } = await startJob(s, LOGIN)
      await prepare(s, id)
      if (what === 'a resume') await s.engine.resume(id)
      else run.end(1)
      await until(() => jobEvents(s).length > 0)
      expect(jobEvents(s)).toEqual([{ type: 'failed', jobId: id, reason: COULD_NOT_START }])
      expect(s.fake.runs).toHaveLength(2)
      expect(s.engine.has(id)).toBe(false)
    })

    it('is gone, and not what is blamed, when the next program cannot be started', async () => {
      const fake = createFakeTools()
      let broken = false
      const start: StartTool = (...args) => {
        if (broken) throw new Error('raw words')
        return fake.start(...args)
      }
      const s = { ...(await setup({ start })), fake }
      await ready(s)
      const { id, run } = await startJob(s, LOGIN)
      broken = true
      run.end(1)
      await until(() => jobEvents(s).length > 0)
      expect(jobEvents(s)).toEqual([
        { type: 'failed', jobId: id, reason: 'Video engine stopped unexpectedly' }
      ])
      expect(loginFiles(s)).toEqual([])
    })

    it('shows nothing of it in the reason when yt-dlp quotes it', async () => {
      const s = await setup()
      await ready(s)
      const { id, run } = await startJob(s, LOGIN)
      run.err(QUOTED)
      run.end(1)
      await until(() => jobEvents(s).length > 0)
      expect(jobEvents(s)).toEqual([{ type: 'failed', jobId: id, reason: FAILED }])
    })
  })

  describe('left behind', () => {
    it('is deleted by init', async () => {
      const s = await setup()
      const old = path.join(loginFolder(s), 'old.txt')
      const inner = path.join(loginFolder(s), 'folder', 'kept.txt')
      await mkdir(path.dirname(inner), { recursive: true })
      await writeFile(old, 'x')
      await writeFile(inner, 'x')
      await ready(s)
      expect(existsSync(old)).toBe(false)
      expect(existsSync(inner)).toBe(true)
    })

    it('stays with an init while a job with a login runs', async () => {
      const s = await setup()
      await ready(s)
      await startJob(s, { cookies: [SID] })
      const file = loginFile(s)
      await ready(s)
      expect(loginFile(s)).toBe(file)
    })

    it('is tried again while another program has the file open', async () => {
      const s = await setup()
      await ready(s)
      vi.mocked(unlinkSync).mockImplementationOnce(() => {
        throw fileError('EBUSY')
      })
      const asked = s.engine.ask(URL, { cookies: [SID] })
      const run = await s.fake.next()
      run.out('{}')
      run.end(0)
      expect(await asked).toEqual({ ok: true, answer: {} })
      await until(() => loginFiles(s).length === 0)
      expect(s.wait.mock.calls).toEqual([[200]])
    })

    it('is cleared away without the file of a program that has started meanwhile', async () => {
      let release: () => void = () => {}
      const wait = vi.fn<(ms: number) => Promise<void>>(
        (): Promise<void> => new Promise((resolve) => (release = resolve))
      )
      const s = await setup({ wait })
      await ready(s)
      vi.mocked(unlinkSync).mockImplementationOnce(() => {
        throw fileError('EBUSY')
      })
      const first = await startJob(s, { cookies: [SID] })
      const old = loginFile(s)
      await s.engine.cancel(first.id)
      await startJob(s, { cookies: [SID], fileName: 'Other.mp4' })
      expect(loginFiles(s)).toHaveLength(2)
      release()
      await until(() => !existsSync(old))
      await sleep(20)
      loginFile(s)
    })

    it('goes once no program runs when the file was open at every try', async () => {
      const s = await setup()
      await ready(s)
      const other = await startJob(s)
      vi.mocked(unlinkSync).mockImplementation(() => {
        throw fileError('EBUSY')
      })
      const { id } = await startJob(s, { cookies: [SID], fileName: 'Other.mp4' })
      await s.engine.cancel(id)
      await until(() => s.wait.mock.calls.length === 5)
      await sleep(20)
      expect(unlinkSync).toHaveBeenCalledTimes(6)
      loginFile(s)
      await s.engine.cancel(other.id)
      await until(() => loginFiles(s).length === 0)
    })

    // After a crash a yt-dlp may run on unseen. It writes its login back when it ends.
    describe('and written back later', () => {
      const FIVE_MINUTES = 300000

      beforeEach(() => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      })

      afterEach(() => {
        vi.restoreAllMocks()
        vi.useRealTimers()
      })

      /** Like until, which needs a timer itself. */
      async function untilDone(what: () => boolean): Promise<void> {
        const end = Date.now() + 2000
        while (!what()) {
          if (Date.now() > end) throw new Error('waited two seconds for nothing')
          await new Promise<void>((resolve) => setImmediate(resolve))
        }
      }

      async function writeBack(s: Setup): Promise<string> {
        const file = path.join(loginFolder(s), 'old.txt')
        await mkdir(loginFolder(s), { recursive: true })
        await writeFile(file, 'x')
        return file
      }

      /** Runs init, and waits for the clearing after its version run too. */
      async function readyAndCleared(s: Setup): Promise<void> {
        const done = s.engine.init()
        const run = await s.fake.next()
        // That clearing takes this folder last.
        const unpacked = path.join(s.dataFolder, 'temp', '_MEI1')
        await mkdir(unpacked)
        run.out('2026.12.12')
        run.end(0)
        await done
        await untilDone(() => !existsSync(unpacked))
      }

      /** An engine whose init found a login. */
      async function readyAfterCrash(): Promise<Setup> {
        const s = await setup()
        await writeBack(s)
        await readyAndCleared(s)
        expect(loginFiles(s)).toEqual([])
        return s
      }

      it('is deleted five minutes after an init that found one', async () => {
        const s = await readyAfterCrash()
        const file = await writeBack(s)
        await vi.advanceTimersByTimeAsync(FIVE_MINUTES - 1)
        expect(vi.getTimerCount()).toBe(1)
        expect(loginFile(s)).toBe(file)
        await vi.advanceTimersByTimeAsync(1)
        await untilDone(() => loginFiles(s).length === 0)
        expect(vi.getTimerCount()).toBe(0)
      })

      it('stays while a program runs then, and goes when that ends', async () => {
        const s = await readyAfterCrash()
        const { id } = await startJob(s)
        const file = await writeBack(s)
        await vi.advanceTimersByTimeAsync(FIVE_MINUTES)
        const soon = Date.now() + 30
        await untilDone(() => Date.now() > soon)
        expect(loginFile(s)).toBe(file)
        await s.engine.cancel(id)
        await untilDone(() => loginFiles(s).length === 0)
      })

      it('is not looked for after an init that found none', async () => {
        const s = await setup()
        await readyAndCleared(s)
        expect(vi.getTimerCount()).toBe(0)
      })

      it('is looked for once after two inits that found one', async () => {
        const s = await readyAfterCrash()
        await writeBack(s)
        await readyAndCleared(s)
        expect(vi.getTimerCount()).toBe(1)
      })

      it('does not keep the app alive', async () => {
        const timers = vi.spyOn(globalThis, 'setTimeout')
        await readyAfterCrash()
        const at = timers.mock.calls.findIndex(([, ms]) => ms === FIVE_MINUTES)
        expect(at).not.toBe(-1)
        expect((timers.mock.results[at].value as NodeJS.Timeout).hasRef()).toBe(false)
      })

      it('is not waited for when the app quits', async () => {
        const s = await readyAfterCrash()
        expect(vi.getTimerCount()).toBe(1)
        await s.engine.dispose()
        expect(vi.getTimerCount()).toBe(0)
      })

      it('is not looked for when the app quits during init', async () => {
        const s = await setup()
        await writeBack(s)
        const held = holdNext(vi.mocked(unlink))
        const done = s.engine.init()
        await untilDone(held.reached)
        const quit = s.engine.dispose()
        held.release()
        await Promise.all([done, quit])
        expect(vi.getTimerCount()).toBe(0)
        expect(s.fake.runs).toHaveLength(0)
      })
    })
  })
})

describe('hold', () => {
  const UPDATING = 'The video engine is being updated. Try again in a moment.'

  it('keeps anything from starting until it is let go', async () => {
    const s = await setup()
    await ready(s)
    const release = s.engine.hold()
    expect(lastEvent(s)).toEqual({ type: 'status', status: 'restarting' })
    expect(s.engine.status()).toBe('restarting')
    await expect(s.engine.start(spec(s.downloads))).rejects.toThrow('Video engine is not ready')
    expect(await s.engine.ask('https://example.com/watch?v=1')).toEqual({
      ok: false,
      reason: UPDATING
    })
    expect(s.fake.runs).toHaveLength(1)
    release()
    expect(lastEvent(s)).toEqual({ type: 'status', status: 'ready' })
    expect(s.engine.status()).toBe('ready')
    const count = s.events.length
    release()
    expect(s.events).toHaveLength(count)
    expect(s.engine.status()).toBe('ready')
    await startJob(s)
  })

  it('does not launch a job whose start began just before the hold', async () => {
    const s = await setup()
    await ready(s)
    const started = s.engine.start(spec(s.downloads))
    const release = s.engine.hold()
    await expect(started).rejects.toThrow('Video engine is not ready')
    expect(s.fake.runs).toHaveLength(1)
    expect(s.engine.busy()).toBe(false)
    release()
  })

  it('does not resume a paused job while held', async () => {
    const s = await setup()
    await ready(s)
    const { id } = await startJob(s)
    await s.engine.pause(id)
    const release = s.engine.hold()
    await expect(s.engine.resume(id)).rejects.toThrow('Video engine is not ready')
    expect(s.engine.has(id)).toBe(true)
    expect(s.fake.runs).toHaveLength(2)
    release()
    await s.engine.resume(id)
    await s.fake.next()
    expect(s.fake.runs).toHaveLength(3)
  })

  it('throws while a job runs', async () => {
    const s = await setup()
    await ready(s)
    await startJob(s)
    expect(() => s.engine.hold()).toThrow()
    expect(s.engine.status()).toBe('ready')
  })

  it('throws while a job waits for its restart try', async () => {
    let release: () => void = () => {}
    const wait = vi.fn<(ms: number) => Promise<void>>(
      (): Promise<void> =>
        new Promise((resolve) => {
          release = resolve
        })
    )
    const s = await setup({ wait })
    await ready(s)
    const { run } = await startJob(s)
    run.end(1)
    await until(() => wait.mock.calls.length === 1)
    expect(() => s.engine.hold()).toThrow()
    expect(s.engine.status()).toBe('ready')
    release()
    await s.fake.next()
  })

  it('stays restarting when init runs while held', async () => {
    const s = await setup()
    await ready(s)
    const release = s.engine.hold()
    await ready(s)
    expect(s.engine.status()).toBe('restarting')
    release()
    expect(s.engine.status()).toBe('ready')
  })
})

describe('selfUpdate', () => {
  it('rejects unless the engine is held', async () => {
    const s = await setup()
    await ready(s)
    await expect(s.engine.selfUpdate()).rejects.toThrow()
    expect(s.fake.runs).toHaveLength(1)
  })

  it('runs the update arguments while held and answers what it collected', async () => {
    const s = await setup()
    await ready(s)
    const release = s.engine.hold()
    const updated = s.engine.selfUpdate()
    const run = await s.fake.next()
    expect(run.exe).toBe(EXE)
    expect(run.args).toEqual(UPDATE_ARGS)
    expect(s.engine.busy()).toBe(true)
    run.out('Updated yt-dlp to stable@2026.12.20')
    run.end(0)
    expect(await updated).toEqual({
      code: 0,
      out: 'Updated yt-dlp to stable@2026.12.20\n',
      err: '',
      timedOut: false,
      tooBig: false
    })
    release()
  })
})

describe('dispose', () => {
  it('stops every program and reports nothing afterwards', async () => {
    const s = await setup()
    await ready(s)
    const a = await startJob(s)
    const b = await startJob(s, { fileName: 'Other.mp4' })
    await s.engine.dispose()
    expect(a.run.stopped).toBe(true)
    expect(b.run.stopped).toBe(true)
    expect(notedPids(s)).toEqual([])
    const before = s.events.length
    a.run.out('dm-progress|downloading|100|1000|NA|NA|NA|NA|137')
    b.run.end(1)
    await sleep(20)
    expect(s.events).toHaveLength(before)
    expect(s.engine.busy()).toBe(false)
  })

  it('starts nothing for an init that comes later', async () => {
    const s = await setup()
    await s.engine.dispose()
    // A program that did start would hold init up: it never ends.
    void s.engine.init()
    await sleep(20)
    expect(s.fake.runs).toEqual([])
    expect(s.engine.status()).toBe('down')
    expect(s.events).toEqual([])
  })

  it('starts nothing for an init that was still looking at the programs left behind', async () => {
    const s = await setup()
    await writeFile(path.join(s.dataFolder, 'jobs.json'), JSON.stringify({ pids: [4321, 4322] }))
    let answer: (image: string) => void = () => {}
    s.imageOf.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
    void s.engine.init()
    await until(() => s.imageOf.mock.calls.length === 1)
    await s.engine.dispose()
    answer('notepad.exe')
    await sleep(20)
    expect(s.fake.runs).toEqual([])
    // The second was not looked at: the next start of the app does it.
    expect(s.imageOf).toHaveBeenCalledTimes(1)
    expect(notedPids(s)).toEqual([4321, 4322])
  })

  it('leaves a note it has not read as it is', async () => {
    const s = await setup()
    await writeFile(path.join(s.dataFolder, 'jobs.json'), JSON.stringify({ pids: [4321] }))
    await s.engine.dispose()
    expect(notedPids(s)).toEqual([4321])
  })

  it('runs no update that is asked for later', async () => {
    const s = await setup()
    await ready(s)
    await s.engine.dispose()
    s.engine.hold()
    const updated = s.engine.selfUpdate()
    updated.catch(() => {})
    await sleep(20)
    expect(s.fake.runs).toHaveLength(1)
    await expect(updated).rejects.toThrow()
  })
})
