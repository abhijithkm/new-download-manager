import { existsSync, readFileSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { win32 as path } from 'node:path'
import type { EngineEvent, EngineJobSpec } from '../../src/main/engine/engine'
import {
  inspectArgs,
  jobArgs,
  UPDATE_ARGS,
  workFolderFor,
  type ToolPaths
} from '../../src/main/engine/ytdlp/args'
import {
  createYtdlpEngine,
  type YtdlpDeps,
  type YtdlpEngine
} from '../../src/main/engine/ytdlp/engine'
import type { StartTool } from '../../src/main/engine/ytdlp/process'
import { createFakeTools, type FakeRun } from '../helpers/fake-tools'
import { pause as sleep, until } from '../helpers/wait'

const TOOLS: ToolPaths = {
  ffmpegFolder: 'C:\\tools\\ffmpeg',
  deno: 'C:\\tools\\deno.exe',
  cacheFolder: 'C:\\tools\\cache'
}
const EXE = 'C:\\tools\\yt-dlp.exe'
const QUALITY = 'That quality is no longer offered. Remove the download and add it again.'

const folders: string[] = []
const engines: YtdlpEngine[] = []

async function newFolder(): Promise<string> {
  const folder = await mkdtemp(path.join(tmpdir(), 'dm-ytdlp-engine-'))
  folders.push(folder)
  return folder
}

afterEach(async () => {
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
  it('reports the finished file and clears up after it', async () => {
    const s = await setup()
    await ready(s)
    const { id, run } = await startJob(s)
    const filePath = path.join(s.downloads, 'My clip.mp4')
    await writeFile(filePath, Buffer.alloc(1234))
    run.end(0)
    await until(() => jobEvents(s).length > 0)
    expect(jobEvents(s)).toEqual([{ type: 'done', jobId: id, filePath, totalBytes: 1234 }])
    expect(existsSync(workFolder(s))).toBe(false)
    expect(existsSync(path.join(s.downloads, '.video-parts'))).toBe(false)
    expect(s.engine.has(id)).toBe(false)
    expect(notedPids(s)).toEqual([])
    expect(s.engine.busy()).toBe(false)
  })

  it('renames the file a dm-file line named', async () => {
    const s = await setup()
    await ready(s)
    const { id, run } = await startJob(s)
    const other = path.join(s.downloads, 'other.mp4')
    await writeFile(other, Buffer.alloc(10))
    run.out(`dm-file|${other}`)
    run.end(0)
    await until(() => jobEvents(s).length > 0)
    const filePath = path.join(s.downloads, 'My clip.mp4')
    expect(jobEvents(s)).toEqual([{ type: 'done', jobId: id, filePath, totalBytes: 10 }])
    expect(existsSync(other)).toBe(false)
    expect(existsSync(filePath)).toBe(true)
  })

  it('ignores a dm-file line naming a file that is not there', async () => {
    const s = await setup()
    await ready(s)
    const { id, run } = await startJob(s)
    const filePath = path.join(s.downloads, 'My clip.mp4')
    await writeFile(filePath, Buffer.alloc(5))
    run.out(`dm-file|${path.join(s.downloads, 'gone.mp4')}`)
    run.end(0)
    await until(() => jobEvents(s).length > 0)
    expect(jobEvents(s)).toEqual([{ type: 'done', jobId: id, filePath, totalBytes: 5 }])
  })

  it('fails when there is no file', async () => {
    const s = await setup()
    await ready(s)
    const { id, run } = await startJob(s)
    run.end(0)
    await until(() => jobEvents(s).length > 0)
    expect(jobEvents(s)).toEqual([{ type: 'failed', jobId: id, reason: 'Video download failed' }])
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

  it('resolves for an id it does not know', async () => {
    const s = await setup()
    await ready(s)
    await expect(s.engine.pause('nope')).resolves.toBeUndefined()
    await expect(s.engine.resume('nope')).resolves.toBeUndefined()
    await expect(s.engine.cancel('nope')).resolves.toBeUndefined()
  })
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
      protected: true
    })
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
})
