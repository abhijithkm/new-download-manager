import { execFile } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync
} from 'node:fs'
import { writeFile } from 'node:fs/promises'
import type { IncomingHttpHeaders } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import type { EngineEvent, EngineJobSpec } from '../../src/main/engine/engine'
import {
  inspectArgs,
  madeFileFor,
  workFolderFor,
  type ToolPaths
} from '../../src/main/engine/ytdlp/args'
import { createYtdlpEngine, type YtdlpEngine } from '../../src/main/engine/ytdlp/engine'
import { collect, endTree, imageOf, startTool } from '../../src/main/engine/ytdlp/process'
import { foundIn, type Found } from '../../src/main/video/choices'
import type { SiteCookie } from '../../src/shared/capture'
import { joinSides, TAB_ID } from '../helpers/both-sides'
import { startMediaServer, type MediaServer, type OwnAnswer } from '../helpers/media-server'

/*
 * The video engine against the real yt-dlp, FFmpeg and Deno of resources\bin.
 *
 * Safety: every address given to yt-dlp is on 127.0.0.1 (a server of this file), or is a made-up
 * name under .test asked for through such a server as its proxy; the self-update is never run;
 * resources\bin is only read; everything written lies in one temporary folder that is removed at
 * the end; the only programs ended are the ones this file's engines started, by their process
 * numbers (engine.dispose, pause, cancel, and the second engine's init, which reads the first
 * one's jobs.json in this file's own folder).
 */

const BIN = resolve('resources/bin')
const EXE = join(BIN, 'yt-dlp.exe')
const FFMPEG = join(BIN, 'ffmpeg.exe')
const FFPROBE = join(BIN, 'ffprobe.exe')
const DENO = join(BIN, 'deno.exe')
const PRESENT = [EXE, FFMPEG, FFPROBE, DENO].every((file) => existsSync(file))

const CASE_MS = 90000
const SLOW_PIECE_MS = 400
/** Eight pieces at this pace take about 16 s: longer than a second engine's init plus 5000 ms. */
const SLOWER_PIECE_MS = 2000
/** The streams of the cases: eight pieces of one second, 25 pictures each. */
const PIECES = 8
const FRAMES = PIECES * 25
/** The single files of the cases: three seconds. */
const FILE_FRAMES = 75

type EventOf<T extends EngineEvent['type']> = Extract<EngineEvent, { type: T }>
type Outcome = EventOf<'done'> | EventOf<'failed'>

function run(exe: string, args: string[], cwd?: string): Promise<{ out: string; err: string }> {
  return new Promise((done, fail) => {
    execFile(
      exe,
      args,
      { cwd, windowsHide: true, maxBuffer: 16 * 1024 * 1024 },
      (error, out, err) => (error ? fail(new Error(`${exe} failed: ${err}`)) : done({ out, err }))
    )
  })
}

async function until(what: () => boolean | Promise<boolean>, ms: number): Promise<boolean> {
  const end = Date.now() + ms
  for (;;) {
    if (await what()) return true
    if (Date.now() > end) return false
    await new Promise((r) => setTimeout(r, 100))
  }
}

/** The test picture and tone, at a size, for a number of seconds. */
function source(size: string, seconds: number): string[] {
  return [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    `testsrc=duration=${seconds}:size=${size}:rate=25`,
    '-f',
    'lavfi',
    '-i',
    `sine=frequency=440:duration=${seconds}`,
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-g',
    '25',
    '-c:a',
    'aac'
  ]
}

function hls(folder: string, size: string): string[] {
  return [
    ...source(size, PIECES),
    '-f',
    'hls',
    '-hls_time',
    '1',
    '-hls_playlist_type',
    'vod',
    '-hls_segment_filename',
    join(folder, 'seg%d.ts'),
    join(folder, 'index.m3u8')
  ]
}

/** The picture (v) or the sound (a) of a stream alone, as a list of its own. */
function halfOf(list: string, half: 'v' | 'a', folder: string, name: string): string[] {
  return [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-i',
    list,
    '-map',
    `0:${half}`,
    '-c',
    'copy',
    '-f',
    'hls',
    '-hls_time',
    '1',
    '-hls_playlist_type',
    'vod',
    '-hls_segment_filename',
    join(folder, `${name}-%d.ts`),
    join(folder, `${name}.m3u8`)
  ]
}

/** A WebM file of FILE_FRAMES pictures without sound, in this encoding. */
function webm(encoder: string, file: string): string[] {
  return [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    'testsrc=duration=3:size=160x120:rate=25',
    '-c:v',
    encoder,
    '-deadline',
    'realtime',
    '-pix_fmt',
    'yuv420p',
    file
  ]
}

/** The page that shows this one file. Its name keeps vp8.webm and vp8.WEBM apart on Windows. */
function pageOf(video: string): string {
  return `${/[A-Z]$/.test(video) ? 'capitals' : 'small'}-${video}.html`
}

/** Makes every file the cases ask for, with the bundled ffmpeg. */
async function makeMedia(media: string): Promise<void> {
  for (const name of ['v240', 'v120', 'dash', 'halves'])
    mkdirSync(join(media, name), { recursive: true })
  await Promise.all([
    // MP4 can hold the picture of the first and not of the second.
    run(FFMPEG, webm('libvpx-vp9', join(media, 'vp9.webm'))),
    run(FFMPEG, webm('libvpx', join(media, 'vp8.webm'))),
    run(FFMPEG, hls(join(media, 'v240'), '320x240')),
    run(FFMPEG, hls(join(media, 'v120'), '160x120')),
    // The DASH muxer writes its pieces beside a Windows path only when it is given a bare name.
    run(
      FFMPEG,
      [...source('320x240', 8), '-f', 'dash', '-seg_duration', '1', 'manifest.mpd'],
      join(media, 'dash')
    ),
    run(FFMPEG, [...source('320x240', 3), '-movflags', '+faststart', join(media, 'clip.mp4')]),
    run(FFMPEG, [...source('320x240', 3), join(media, 'IMG_1.MOV')])
  ])
  await writeFile(
    join(media, 'master.m3u8'),
    '#EXTM3U\n' +
      '#EXT-X-STREAM-INF:BANDWIDTH=400000,RESOLUTION=320x240\nv240/index.m3u8\n' +
      '#EXT-X-STREAM-INF:BANDWIDTH=200000,RESOLUTION=160x120\nv120/index.m3u8\n'
  )
  // The same stream with its sound in a list of its own: the list of each quality is silent.
  const halves = join(media, 'halves')
  const [large, small] = ['v240', 'v120'].map((name) => join(media, name, 'index.m3u8'))
  await Promise.all([
    run(FFMPEG, halfOf(large, 'v', halves, 'p240')),
    run(FFMPEG, halfOf(small, 'v', halves, 'p120')),
    run(FFMPEG, halfOf(large, 'a', halves, 'sound'))
  ])
  await writeFile(
    join(halves, 'master.m3u8'),
    '#EXTM3U\n' +
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="snd",NAME="One",DEFAULT=YES,URI="sound.m3u8"\n' +
      '#EXT-X-STREAM-INF:BANDWIDTH=400000,RESOLUTION=320x240,CODECS="avc1.64000d,mp4a.40.2",AUDIO="snd"\n' +
      'p240.m3u8\n' +
      '#EXT-X-STREAM-INF:BANDWIDTH=200000,RESOLUTION=160x120,CODECS="avc1.64000a,mp4a.40.2",AUDIO="snd"\n' +
      'p120.m3u8\n'
  )
  // The pieces of v240 in a playlist that does not end: a live stream to yt-dlp.
  const pieces = readFileSync(join(media, 'v240', 'index.m3u8'), 'utf8')
    .split('\n')
    .filter((line) => line !== '#EXT-X-ENDLIST' && !line.startsWith('#EXT-X-PLAYLIST-TYPE'))
  await writeFile(join(media, 'v240', 'live.m3u8'), pieces.join('\n'))
  await writeFile(
    join(media, 'page.html'),
    '<!DOCTYPE html>\n<html><body><video src="clip.mp4" controls></video></body></html>\n'
  )
  // Windows finds vp8.webm under the address in capitals too.
  for (const name of ['vp8.webm', 'vp8.WEBM', 'vp9.webm', 'IMG_1.MOV']) {
    await writeFile(
      join(media, pageOf(name)),
      `<!DOCTYPE html>\n<html><body><video src="${name}" controls></video></body></html>\n`
    )
  }
  await writeFile(
    join(media, 'empty.html'),
    '<!DOCTYPE html>\n<html><body><p>A page with a line of text.</p></body></html>\n'
  )
}

/** The kinds of stream in a file, read by ffprobe: ['video', 'audio'] for picture and sound. */
async function streamsOf(file: string): Promise<string[]> {
  const { out } = await run(FFPROBE, [
    '-v',
    'error',
    '-show_entries',
    'stream=codec_type',
    '-of',
    'csv=p=0',
    file
  ])
  return out
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '')
}

/** How many pictures a file really holds, counted by ffprobe. A whole stream of the cases has FRAMES. */
async function framesOf(file: string): Promise<number> {
  const { out } = await run(FFPROBE, [
    '-v',
    'error',
    '-count_frames',
    '-select_streams',
    'v',
    '-show_entries',
    'stream=nb_read_frames',
    '-of',
    'csv=p=0',
    file
  ])
  return parseInt(out, 10)
}

function isMp4(file: string): boolean {
  return readFileSync(file).subarray(4, 8).toString('latin1') === 'ftyp'
}

/** The process numbers the engine noted in its jobs.json. */
function notedPids(dataFolder: string): number[] {
  try {
    const { pids } = JSON.parse(readFileSync(join(dataFolder, 'jobs.json'), 'utf8')) as {
      pids: number[]
    }
    return pids
  } catch {
    return []
  }
}

/** The process numbers a process started, read from Windows (only read, nothing is ended). */
async function childrenOf(pid: number): Promise<number[]> {
  const { out } = await run('powershell.exe', [
    '-NoProfile',
    '-NonInteractive',
    '-Command',
    `Get-CimInstance Win32_Process -Filter 'ParentProcessId=${pid}' | ForEach-Object { $_.ProcessId }`
  ])
  return out
    .split(/\r?\n/)
    .map((line) => Number(line.trim()))
    .filter((n) => Number.isInteger(n) && n > 0)
}

async function noneRuns(pids: number[]): Promise<boolean> {
  const images = await Promise.all(pids.map((pid) => imageOf(pid)))
  return images.every((image) => image !== 'yt-dlp.exe' && image !== 'ffmpeg.exe')
}

interface Seen {
  all<T extends EngineEvent['type']>(type: T): EventOf<T>[]
  first<T extends EngineEvent['type']>(type: T, jobId: string): Promise<EventOf<T>>
  outcome(jobId: string): Promise<Outcome>
}

function watch(engine: YtdlpEngine): Seen {
  const seen: EngineEvent[] = []
  const waiting = new Set<() => void>()
  engine.on((e) => {
    seen.push(e)
    for (const check of [...waiting]) check()
  })
  function when<E extends EngineEvent>(test: (e: EngineEvent) => e is E): Promise<E> {
    return new Promise((done) => {
      const check = (): void => {
        const found = seen.find(test)
        if (found) {
          waiting.delete(check)
          done(found)
        }
      }
      waiting.add(check)
      check()
    })
  }
  return {
    all: <T extends EngineEvent['type']>(type: T) =>
      seen.filter((e): e is EventOf<T> => e.type === type),
    first: <T extends EngineEvent['type']>(type: T, jobId: string) =>
      when((e): e is EventOf<T> => e.type === type && 'jobId' in e && e.jobId === jobId),
    outcome: (jobId) =>
      when((e): e is Outcome => (e.type === 'done' || e.type === 'failed') && e.jobId === jobId)
  }
}

describe.skipIf(!PRESENT)('the video engine with the real yt-dlp, FFmpeg and Deno', () => {
  let root: string
  let media: string
  let server: MediaServer
  let slow: MediaServer
  let slower: MediaServer
  /** Servers a case opened for itself. */
  const ownServers: MediaServer[] = []
  let engines: YtdlpEngine[] = []
  /** One engine for the cases that need no engine of their own: each start of yt-dlp.exe costs seconds. */
  let shared: { engine: YtdlpEngine; seen: Seen }
  /** What the shared engine's ask of master.m3u8 found. */
  let master: Found
  /** The format of the 240 choice; the slow server serves the same files, so it is the same there. */
  let format240: string
  let caseNumber = 0
  let data: string
  let downloads: string

  function toolsIn(dataFolder: string): ToolPaths {
    return { ffmpegFolder: BIN, deno: DENO, cacheFolder: join(dataFolder, 'cache') }
  }

  function makeEngine(dataFolder = data): YtdlpEngine {
    const engine = createYtdlpEngine({
      exe: EXE,
      tools: toolsIn(dataFolder),
      dataFolder,
      start: startTool,
      endTree,
      imageOf
    })
    engines.push(engine)
    return engine
  }

  async function ready(dataFolder = data): Promise<{ engine: YtdlpEngine; seen: Seen }> {
    const engine = makeEngine(dataFolder)
    const seen = watch(engine)
    await engine.init()
    expect(engine.status()).toBe('ready')
    expect(engine.version()).toBe('2026.12.12')
    return { engine, seen }
  }

  /** A server of the same files that gives some answers of its own. Closed after the case. */
  async function serverAnswering(answer: (path: string) => OwnAnswer | null): Promise<MediaServer> {
    const own = await startMediaServer(media, { answer })
    ownServers.push(own)
    return own
  }

  async function choicesAt(engine: YtdlpEngine, url: string): Promise<Found> {
    const asked = await engine.ask(url)
    if (!asked.ok) throw new Error(`ask(${url}) answered ${asked.reason}`)
    const found = foundIn(asked.answer)
    if (found === null) throw new Error(`ask(${url}) found nothing`)
    return found
  }

  function spec(url: string, fileName: string, format: string, connections = 4): EngineJobSpec {
    return {
      url,
      folder: downloads,
      fileName,
      connections,
      headers: {},
      continuePartial: false,
      videoFormat: format
    }
  }

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'dm-ytdlp-'))
    media = join(root, 'media')
    await makeMedia(media)
    server = await startMediaServer(media)
    slow = await startMediaServer(media, { segmentDelayMs: SLOW_PIECE_MS })
    slower = await startMediaServer(media, { segmentDelayMs: SLOWER_PIECE_MS })
    shared = await ready(join(root, 'shared'))
    engines = []
    master = await choicesAt(shared.engine, server.url + 'master.m3u8')
    format240 = master.choices.find((c) => c.height === 240)?.format ?? ''
  }, CASE_MS)

  afterAll(async () => {
    await shared?.engine.dispose()
    await Promise.all([server?.close(), slow?.close(), slower?.close()])
    if (root) rmSync(root, { recursive: true, force: true })
  })

  beforeEach(() => {
    caseNumber++
    data = join(root, `engine-${caseNumber}`)
    downloads = join(root, `downloads-${caseNumber}`)
    mkdirSync(downloads, { recursive: true })
  })

  afterEach(async () => {
    // Ends only what these engines started and still runs.
    await Promise.all(engines.splice(0).map((engine) => engine.dispose()))
    await Promise.all(ownServers.splice(0).map((own) => own.close()))
  })

  it(
    'asks about a master playlist and offers its two sizes, the larger first',
    () => {
      // The shared engine asked before the cases.
      expect(master.live).toBe(false)
      expect(master.choices.map((c) => c.height)).toEqual([240, 120])
    },
    CASE_MS
  )

  it(
    'reads an ordinary page with a <video> element as a page of no known site',
    async () => {
      const body = '<!DOCTYPE html>\n<html><body><video src="/clip.mp4"></video></body></html>\n'
      const own = await serverAnswering((path) =>
        path === '/watch' ? { status: 200, headers: { 'Content-Type': 'text/html' }, body } : null
      )
      const { engine } = await ready()
      expect(await choicesAt(engine, own.url + 'watch')).toMatchObject({
        generic: true,
        several: false
      })
    },
    CASE_MS
  )

  it(
    'tells that a page has more than the one video it is asked about',
    async () => {
      const videos = [1, 2, 3].map((n) => `<video src="/clip-${n}.mp4"></video>`)
      const body = `<!DOCTYPE html>\n<html><body>${videos.join('\n')}</body></html>\n`
      const own = await serverAnswering((path) =>
        path === '/feed' ? { status: 200, headers: { 'Content-Type': 'text/html' }, body } : null
      )
      const { engine } = await ready()
      expect(await choicesAt(engine, own.url + 'feed')).toMatchObject({
        generic: true,
        several: true
      })
    },
    CASE_MS
  )

  it(
    'gives a browser the whole stream, with its sound, after the player went to other qualities',
    async () => {
      const { engine, seen } = shared
      const page = server.url + 'empty.html'
      const own = (name: string): string => `${server.url}halves/${name}.m3u8`
      const browser = joinSides(page, (url, extra) => engine.ask(url, extra))
      await browser.media.loaded(TAB_ID, page)
      for (const name of ['master', 'sound']) await browser.stream(own(name))
      // Each after a change of the address: the main list is not among the first two asked about.
      await browser.media.moved(TAB_ID, `${page}?t=9`)
      await browser.stream(own('p120'))
      await browser.media.moved(TAB_ID, `${page}?t=95`)
      await browser.stream(own('p240'))

      const button = { frameId: 0, frameUrl: page, src: null, player: 'one' } as const
      const list = await browser.find(button)

      expect(list.ok && list.lines.map((line) => line.split(' ')[0])).toEqual(['240p', '120p'])
      expect(await browser.pick(list)).toBe(own('master'))
      const { url, format, headers } = browser.picked[0]
      const id = await engine.start({ ...spec(url, 'whole.mp4', format ?? ''), headers })
      expect(await seen.outcome(id)).toMatchObject({ type: 'done' })
      const file = join(downloads, 'whole.mp4')
      expect((await streamsOf(file)).sort()).toEqual(['audio', 'video'])
      expect(await framesOf(file)).toBe(FRAMES)
    },
    CASE_MS
  )

  it(
    'downloads the 240 choice over 4 connections into one MP4 and clears its work folder',
    async () => {
      const { engine, seen } = shared
      const id = await engine.start(spec(server.url + 'master.m3u8', 'big.mp4', format240, 4))
      const end = await seen.outcome(id)
      expect(end).toMatchObject({ type: 'done', filePath: join(downloads, 'big.mp4') })
      const file = join(downloads, 'big.mp4')
      expect(isMp4(file)).toBe(true)
      expect((end as EventOf<'done'>).totalBytes).toBe(statSync(file).size)
      const shown = seen.all('progress').filter((p) => p.jobId === id)
      expect(shown.some((p) => p.doneBytes > 0)).toBe(true)
      expect(shown.some((p) => p.totalBytes !== null)).toBe(true)
      expect(shown.some((p) => p.connections === 4)).toBe(true)
      expect(existsSync(workFolderFor(file))).toBe(false)
    },
    CASE_MS
  )

  it(
    'offers picture and sound of a DASH manifest as one choice and joins them into an MP4',
    async () => {
      const { engine, seen } = shared
      const url = server.url + 'dash/manifest.mpd'
      const found = await choicesAt(engine, url)
      const choice = found.choices.find((c) => c.format.includes('+'))
      expect(choice).toBeDefined()
      const id = await engine.start(spec(url, 'dash.mp4', choice!.format))
      expect(await seen.outcome(id)).toMatchObject({ type: 'done' })
      const file = join(downloads, 'dash.mp4')
      expect(isMp4(file)).toBe(true)
      expect((await streamsOf(file)).sort()).toEqual(['audio', 'video'])
      // Both sizes are known by the end, so the row can show how far the pair is.
      const last = seen.all('progress').findLast((p) => p.jobId === id)
      expect(last?.totalBytes).toEqual(expect.any(Number))
    },
    CASE_MS
  )

  it(
    'pauses by ending the program and what it started, keeps the work folder, and resumes to the end',
    async () => {
      const { engine, seen } = await ready()
      const url = slow.url + 'master.m3u8'
      const id = await engine.start(spec(url, 'paused.mp4', format240, 1))
      await seen.first('progress', id)
      const pids = notedPids(data)
      expect(pids.length).toBe(1)
      const started = [...pids, ...(await childrenOf(pids[0]))]
      expect(started.length).toBeGreaterThan(1)
      await engine.pause(id)
      expect(await until(() => noneRuns(started), 5000)).toBe(true)
      const file = join(downloads, 'paused.mp4')
      expect(existsSync(file)).toBe(false)
      expect(existsSync(workFolderFor(file))).toBe(true)
      expect(engine.busy()).toBe(false)
      await engine.resume(id)
      expect(await seen.outcome(id)).toMatchObject({ type: 'done' })
      expect(isMp4(file)).toBe(true)
      expect(existsSync(workFolderFor(file))).toBe(false)
    },
    CASE_MS
  )

  it(
    'holds a stream of several pieces to the speed limit',
    async () => {
      const { engine, seen } = shared
      const bytes = Array.from(
        { length: PIECES },
        (_, i) => statSync(join(media, 'v240', `seg${i}.ts`)).size
      ).reduce((sum, size) => sum + size, 0)
      // The pieces take five seconds at this limit, and an eighth of that when each gets it for itself.
      await engine.setSpeedLimit(bytes / 5)
      try {
        const id = await engine.start(spec(server.url + 'v240/index.m3u8', 'held.mp4', '0', 8))
        await seen.first('progress', id)
        const from = Date.now()
        expect(await seen.outcome(id)).toMatchObject({ type: 'done' })
        const seconds = (Date.now() - from) / 1000
        expect(seconds).toBeGreaterThan(3)
        expect(seconds).toBeLessThan(15)
        const shown = seen.all('progress').filter((p) => p.jobId === id)
        expect(shown.map((p) => p.connections)).toEqual(shown.map(() => 1))
      } finally {
        await engine.setSpeedLimit(null)
      }
    },
    CASE_MS
  )

  it(
    'loses no piece when the program is ended with its note ahead of the file',
    async () => {
      const { engine, seen } = await ready()
      const id = await engine.start(spec(slow.url + 'master.m3u8', 'ahead.mp4', format240, 1))
      await seen.first('progress', id)
      await engine.pause(id)
      const file = join(downloads, 'ahead.mp4')
      const folder = workFolderFor(file)
      const name = readdirSync(folder).find((n) => n.endsWith('.ytdl'))
      expect(name).toBeDefined()
      // yt-dlp's own note of how many pieces are joined. Now it counts three that never were.
      const note = JSON.parse(readFileSync(join(folder, name!), 'utf8')) as {
        downloader: { current_fragment: { index: number } }
      }
      note.downloader.current_fragment.index += 3
      await writeFile(join(folder, name!), JSON.stringify(note))
      await engine.resume(id)
      expect(await seen.outcome(id)).toMatchObject({ type: 'done' })
      expect(await framesOf(file)).toBe(FRAMES)
    },
    CASE_MS
  )

  it(
    'fails when pieces of a stream cannot be had, and a retry brings the whole video',
    async () => {
      const { engine, seen } = shared
      let ill = true
      const own = await serverAnswering((path) =>
        ill && /seg[4-7]\.ts$/.test(path) ? { status: 403 } : null
      )
      // One at a time: with several, yt-dlp may stumble over the hole by itself and hide the fault.
      const job = spec(own.url + 'v240/index.m3u8', 'holes.mp4', '0', 1)
      const file = join(downloads, 'holes.mp4')
      const first = await engine.start(job)
      expect(await seen.outcome(first)).toMatchObject({
        type: 'failed',
        reason: 'The site refused the download'
      })
      expect(existsSync(file)).toBe(false)
      ill = false
      const second = await engine.start({ ...job, connections: 4, continuePartial: true })
      expect(await seen.outcome(second)).toMatchObject({ type: 'done', filePath: file })
      expect(await framesOf(file)).toBe(FRAMES)
    },
    CASE_MS
  )

  it(
    'never touches a file that a page names in its address',
    async () => {
      const { engine, seen } = shared
      const marker = join(root, 'marker.txt')
      await writeFile(marker, 'a file of the owner')
      const live = readFileSync(join(media, 'v240', 'live.m3u8'), 'utf8')
      let downloading = false
      // An ordinary page when it is asked. At the download it leads to a live stream whose
      // address, printed by yt-dlp, makes a line of the page's choice.
      const own = await serverAnswering((path) => {
        if (path === '/watch' && downloading) {
          const line = encodeURIComponent(`\ndm-file|${marker}\n`)
          return { status: 302, headers: { Location: `/x${line}.m3u8` } }
        }
        if (path === '/watch') {
          return {
            status: 200,
            headers: { 'Content-Type': 'text/html' },
            body: '<html><head><title>Holiday film</title></head><body><video src="v240/index.m3u8"></video></body></html>'
          }
        }
        if (!path.includes('dm-file')) return null
        return {
          status: 200,
          headers: { 'Content-Type': 'application/vnd.apple.mpegurl' },
          body: live.replace(/^seg/gm, '/v240/seg')
        }
      })
      const found = await choicesAt(engine, own.url + 'watch')
      expect(found.live).toBe(false)
      downloading = true
      const id = await engine.start(
        spec(own.url + 'watch', 'Holiday film.mp4', found.choices[0].format)
      )
      expect(await seen.outcome(id)).toEqual({
        type: 'failed',
        jobId: id,
        reason: 'Live streams are not supported'
      })
      expect(readFileSync(marker, 'utf8')).toBe('a file of the owner')
      expect(existsSync(join(downloads, 'Holiday film.mp4'))).toBe(false)
    },
    CASE_MS
  )

  it(
    'joins no piece twice when the program was ended just before it named the joined file',
    async () => {
      const { engine, seen } = shared
      const file = join(downloads, 'twice.mp4')
      mkdirSync(workFolderFor(file), { recursive: true })
      const part = `${madeFileFor(file)}.part`
      const pieces = Array.from({ length: PIECES }, (_, i) =>
        readFileSync(join(media, 'v240', `seg${i}.ts`))
      )
      await writeFile(part, Buffer.concat(pieces))
      for (const [i, piece] of pieces.entries()) await writeFile(`${part}-Frag${i + 1}`, piece)
      const id = await engine.start({
        ...spec(server.url + 'v240/index.m3u8', 'twice.mp4', '0'),
        continuePartial: true
      })
      expect(await seen.outcome(id)).toMatchObject({ type: 'done' })
      expect(await framesOf(file)).toBe(FRAMES)
    },
    CASE_MS
  )

  it(
    'makes an MP4 of a stream whose program was ended before it could',
    async () => {
      const { engine, seen } = shared
      const file = join(downloads, 'raw.mp4')
      mkdirSync(workFolderFor(file), { recursive: true })
      // All pieces joined, as they came: what stands there just before the last step.
      const pieces = Array.from({ length: PIECES }, (_, i) =>
        readFileSync(join(media, 'v240', `seg${i}.ts`))
      )
      await writeFile(madeFileFor(file), Buffer.concat(pieces))
      const id = await engine.start({
        ...spec(server.url + 'v240/index.m3u8', 'raw.mp4', '0'),
        continuePartial: true
      })
      expect(await seen.outcome(id)).toMatchObject({ type: 'done' })
      expect(isMp4(file)).toBe(true)
      expect(await framesOf(file)).toBe(FRAMES)
    },
    CASE_MS
  )

  it.each(['webm', 'WEBM'])(
    'fails each time for a file MP4 cannot hold, and keeps what it fetched (.%s)',
    async (ending) => {
      const { engine, seen } = shared
      const url = server.url + pageOf(`vp8.${ending}`)
      const found = await choicesAt(engine, url)
      const job = spec(url, 'vp8.mp4', found.choices[0].format)
      const file = join(downloads, 'vp8.mp4')
      const original = madeFileFor(file).replace(/mp4$/, ending)
      for (const continuePartial of [false, true]) {
        const id = await engine.start({ ...job, continuePartial })
        expect(await seen.outcome(id)).toEqual({
          type: 'failed',
          jobId: id,
          reason: 'Could not turn the video into an MP4 file'
        })
        expect(existsSync(file)).toBe(false)
        expect(statSync(original).size).toBe(statSync(join(media, 'vp8.webm')).size)
      }
    },
    CASE_MS
  )

  it(
    'makes an MP4 of a file whose address ends in capitals',
    async () => {
      const { engine, seen } = shared
      const url = server.url + pageOf('IMG_1.MOV')
      const found = await choicesAt(engine, url)
      const id = await engine.start(spec(url, 'phone.mp4', found.choices[0].format))
      const file = join(downloads, 'phone.mp4')
      expect(await seen.outcome(id)).toEqual({
        type: 'done',
        jobId: id,
        filePath: file,
        totalBytes: statSync(file).size
      })
      expect(isMp4(file)).toBe(true)
      expect(await framesOf(file)).toBe(FILE_FRAMES)
      expect(readdirSync(downloads)).toEqual(['phone.mp4'])
    },
    CASE_MS
  )

  it.each([
    ['half made', 'vp9.webm', 'mp4', 0.5],
    ['whole', 'vp9.webm', 'mp4', 1],
    ['half made', 'IMG_1.MOV', 'MOV.mp4', 0.5]
  ])(
    'makes a whole MP4 when the program was ended with one that is %s beside the original %s',
    async (_, video, ending, share) => {
      const { engine, seen } = shared
      const url = server.url + pageOf(video)
      const found = await choicesAt(engine, url)
      const file = join(downloads, 'again.mp4')
      const stem = madeFileFor(file).slice(0, -'.mp4'.length)
      const original = stem + extname(video)
      const made = `${stem}.${ending}`
      mkdirSync(workFolderFor(file), { recursive: true })
      await writeFile(original, readFileSync(join(media, video)))
      await run(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-i', original, '-c', 'copy', made])
      const mp4 = readFileSync(made)
      await writeFile(made, mp4.subarray(0, mp4.length * share))
      const id = await engine.start({
        ...spec(url, 'again.mp4', found.choices[0].format),
        continuePartial: true
      })
      expect(await seen.outcome(id)).toMatchObject({ type: 'done', filePath: file })
      expect(await framesOf(file)).toBe(FILE_FRAMES)
      expect(existsSync(workFolderFor(file))).toBe(false)
    },
    CASE_MS
  )

  it(
    'leaves neither a work folder nor a file after cancel and discard',
    async () => {
      const { engine, seen } = shared
      const id = await engine.start(spec(slow.url + 'master.m3u8', 'gone.mp4', format240, 1))
      await seen.first('progress', id)
      await engine.cancel(id)
      await engine.discard({ folder: downloads, fileName: 'gone.mp4' })
      const file = join(downloads, 'gone.mp4')
      expect(existsSync(workFolderFor(file))).toBe(false)
      expect(existsSync(file)).toBe(false)
      expect(readdirSync(downloads)).toEqual([])
    },
    CASE_MS
  )

  it(
    'saves a file under a name in Cyrillic and Japanese with a dash, exactly',
    async () => {
      const { engine, seen } = shared
      const name = 'Видео 日本語 – проба.mp4'
      const id = await engine.start(spec(server.url + 'master.m3u8', name, format240))
      expect(await seen.outcome(id)).toMatchObject({
        type: 'done',
        filePath: join(downloads, name)
      })
      expect(readdirSync(downloads)).toEqual([name])
      expect(isMp4(join(downloads, name))).toBe(true)
    },
    CASE_MS
  )

  it(
    'saves a file under a name and in a folder that look like variables, exactly',
    async () => {
      const { engine, seen } = shared
      const name = "~ $OS ${OS} %OS% it's.mp4"
      const folder = join(downloads, "it's $OS 100%")
      const id = await engine.start({
        ...spec(server.url + 'master.m3u8', name, format240),
        folder
      })
      expect(await seen.outcome(id)).toMatchObject({ type: 'done', filePath: join(folder, name) })
      expect(readdirSync(downloads)).toEqual(["it's $OS 100%"])
      expect(readdirSync(folder)).toEqual([name])
      expect(isMp4(join(folder, name))).toBe(true)
    },
    CASE_MS
  )

  it(
    'finds the video of a page with a video tag and downloads it as an MP4',
    async () => {
      const { engine, seen } = shared
      const url = server.url + 'page.html'
      const found = await choicesAt(engine, url)
      expect(found.choices.length).toBeGreaterThanOrEqual(1)
      const id = await engine.start(spec(url, 'page.mp4', found.choices[0].format))
      expect(await seen.outcome(id)).toMatchObject({ type: 'done' })
      expect(isMp4(join(downloads, 'page.mp4'))).toBe(true)
    },
    CASE_MS
  )

  describe('with what a browser adds', () => {
    const HEADERS = { Referer: 'https://ref.test/', 'User-Agent': 'UA-test/1' }
    const SID: SiteCookie = {
      domain: '127.0.0.1',
      hostOnly: true,
      path: '/',
      secure: false,
      httpOnly: false,
      expires: null,
      name: 'sid',
      value: 'abc'
    }
    let own: MediaServer

    beforeEach(async () => {
      own = await serverAnswering(() => null)
    })

    /** What stands in the folder for logins of the engine with this data folder. */
    function loginsIn(dataFolder: string): string[] {
      return readdirSync(join(dataFolder, 'cookies'))
    }

    /** The headers of the requests for paths that begin like this. There must be one at least. */
    function asked(start: string): IncomingHttpHeaders[] {
      const found = own.requests.filter((r) => r.path.startsWith(start)).map((r) => r.headers)
      expect(found.length).toBeGreaterThan(0)
      return found
    }

    it(
      'asks with the headers and the login, and leaves no login behind',
      async () => {
        const answer = await shared.engine.ask(own.url + 'master.m3u8', {
          headers: HEADERS,
          cookies: [SID]
        })
        expect(answer.ok).toBe(true)
        for (const headers of asked('/master.m3u8')) {
          expect(headers).toMatchObject({
            referer: 'https://ref.test/',
            'user-agent': 'UA-test/1',
            cookie: 'sid=abc'
          })
        }
        expect(loginsIn(join(root, 'shared'))).toEqual([])
        // yt-dlp repeats the login in its answer. What the app takes out of it has none of it.
        const found = foundIn(answer.ok ? answer.answer : null)
        expect(found?.choices).toHaveLength(2)
        expect(JSON.stringify(found)).not.toContain('abc')
      },
      CASE_MS
    )

    it(
      'downloads with the headers and the login, and leaves no login behind',
      async () => {
        const { engine, seen } = shared
        const id = await engine.start({
          ...spec(own.url + 'master.m3u8', 'login.mp4', format240),
          headers: HEADERS,
          cookies: [SID]
        })
        expect(await seen.outcome(id)).toMatchObject({ type: 'done' })
        for (const headers of asked('/v240/seg')) {
          expect(headers).toMatchObject({ referer: 'https://ref.test/', cookie: 'sid=abc' })
        }
        expect(loginsIn(join(root, 'shared'))).toEqual([])
      },
      CASE_MS
    )

    it(
      'keeps a login for another site to itself',
      async () => {
        const answer = await shared.engine.ask(own.url + 'master.m3u8', {
          headers: HEADERS,
          cookies: [{ ...SID, domain: 'other.test' }]
        })
        expect(answer.ok).toBe(true)
        expect(asked('/').filter((headers) => headers.cookie !== undefined)).toEqual([])
        expect(loginsIn(join(root, 'shared'))).toEqual([])
      },
      CASE_MS
    )

    it(
      'does not lend the login of one host to its subdomains, for a question or a download',
      async () => {
        // The server stands in for every host: yt-dlp takes it for its proxy, so no name is
        // looked up and nothing leaves this computer.
        for (const name of ['http_proxy', 'https_proxy', 'all_proxy']) vi.stubEnv(name, own.url)
        vi.stubEnv('no_proxy', '')
        const { engine, seen } = await ready().finally(() => vi.unstubAllEnvs())
        const at = 'http://users.site.test/master.m3u8'
        const cookies = [
          { ...SID, domain: 'site.test', name: 'parent' },
          { ...SID, domain: 'site.test', hostOnly: false, name: 'wide' },
          { ...SID, domain: 'users.site.test', name: 'own' }
        ]
        /** The names of the cookies in every request to that host since the last look; each way once. */
        const namesSent = (host = 'users.site.test'): string[] => {
          const sent = asked(`http://${host}/`).map((headers) => headers.cookie ?? '')
          own.requests.length = 0
          const names = sent.map((cookie) => cookie.match(/\w+(?==)/g) ?? [])
          return [...new Set(names.map((list) => list.sort().join(' ')))]
        }

        expect(await engine.ask(at, { cookies })).toMatchObject({ ok: true })
        expect(namesSent()).toEqual(['own wide'])
        const id = await engine.start({ ...spec(at, 'below.mp4', format240), cookies })
        expect(await seen.outcome(id)).toMatchObject({ type: 'done' })
        expect(namesSent()).toEqual(['own wide'])
        expect(await engine.ask(at, { cookies: [cookies[0]] })).toMatchObject({ ok: true })
        expect(namesSent()).toEqual([''])
        // On its own host it is sent.
        const home = 'http://site.test/master.m3u8'
        expect(await engine.ask(home, { cookies: [cookies[0]] })).toMatchObject({ ok: true })
        expect(namesSent('site.test')).toEqual(['parent'])
      },
      CASE_MS
    )

    // In the path of the cookie file yt-dlp puts in the value of $OS and makes %% one sign. (In a
    // folder with %TEMP% in its name yt-dlp.exe does not start: its own loader puts in that value.)
    it(
      'finds the login in a folder whose name looks like variables',
      async () => {
        const folder = join(data, 'da$OS 100%% x')
        const { engine } = await ready(folder)
        const answer = await engine.ask(own.url + 'master.m3u8', { cookies: [SID] })
        expect(answer.ok).toBe(true)
        for (const headers of asked('/master.m3u8')) expect(headers.cookie).toBe('sid=abc')
        expect(loginsIn(folder)).toEqual([])
      },
      CASE_MS
    )

    it(
      'sends a cookie in another script as a browser does',
      async () => {
        const answer = await shared.engine.ask(own.url + 'master.m3u8', {
          cookies: [{ ...SID, value: 'Å日本' }]
        })
        expect(answer.ok).toBe(true)
        // Node reads a header byte by byte.
        const bytes = Buffer.from('sid=Å日本', 'utf8').toString('latin1')
        for (const headers of asked('/master.m3u8')) expect(headers.cookie).toBe(bytes)
      },
      CASE_MS
    )
  })

  it(
    'says a page without video has none, and an address that answers 404 is not found',
    async () => {
      const { engine } = shared
      expect(await engine.ask(server.url + 'empty.html')).toEqual({
        ok: false,
        reason: 'No video found on this page'
      })
      expect(await engine.ask(server.url + 'missing.html')).toEqual({
        ok: false,
        reason: 'Video not found'
      })
    },
    CASE_MS
  )

  it(
    'refuses a live stream and leaves no file under the final name',
    async () => {
      const { engine, seen } = shared
      const id = await engine.start(spec(server.url + 'v240/live.m3u8', 'live.mp4', '0'))
      expect(await seen.outcome(id)).toEqual({
        type: 'failed',
        jobId: id,
        reason: 'Live streams are not supported'
      })
      expect(existsSync(join(downloads, 'live.mp4'))).toBe(false)
    },
    CASE_MS
  )

  it(
    'ends the program a first engine left running when a second one starts on the same folder',
    async () => {
      const { engine, seen } = await ready()
      // So slow that the job cannot end by itself before the case has looked.
      const id = await engine.start(spec(slower.url + 'master.m3u8', 'left.mp4', format240, 1))
      await seen.first('progress', id)
      const [pid] = notedPids(data)
      expect(await imageOf(pid)).toBe('yt-dlp.exe')
      const second = makeEngine(data)
      await second.init()
      expect(await until(async () => (await imageOf(pid)) !== 'yt-dlp.exe', 5000)).toBe(true)
      // Ended by the second engine, not finished: an ended job only waits for a restart try.
      expect(seen.all('done').filter((e) => e.jobId === id)).toEqual([])
      expect(existsSync(join(downloads, 'left.mp4'))).toBe(false)
      await Promise.all(engines.splice(0).map((e) => e.dispose()))
    },
    CASE_MS
  )

  it(
    'leaves no _MEI folder in its temp folder after dispose',
    async () => {
      const { engine, seen } = await ready()
      const id = await engine.start(spec(slow.url + 'master.m3u8', 'cut.mp4', format240, 1))
      await seen.first('progress', id)
      const temp = join(data, 'temp')
      expect(readdirSync(temp).some((name) => name.startsWith('_MEI'))).toBe(true)
      await engine.dispose()
      expect(readdirSync(temp).filter((name) => name.startsWith('_MEI'))).toEqual([])
    },
    CASE_MS
  )

  it(
    'names Deno as its JS runtime when run with --verbose',
    async () => {
      mkdirSync(join(data, 'temp'), { recursive: true })
      const args = inspectArgs(server.url + 'master.m3u8', toolsIn(data))
      args.splice(args.indexOf('--'), 0, '--verbose')
      const temp = join(data, 'temp')
      const result = await collect(
        startTool(EXE, args, { ...process.env, TEMP: temp, TMP: temp }),
        { timeoutMs: 60000, maxBytes: 52428800 }
      )
      expect(result.code).toBe(0)
      const lines = (result.out + result.err).split('\n')
      expect(lines.some((line) => line.includes('JS runtimes') && line.includes('deno'))).toBe(true)
    },
    CASE_MS
  )
})
