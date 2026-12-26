import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { win32 as path } from 'node:path'
import type { TestContext } from 'vitest'
import { createAria2Engine } from '../../src/main/engine/aria2/engine'
import type { Aria2Endpoint } from '../../src/main/engine/aria2/process'
import type { Aria2Rpc } from '../../src/main/engine/aria2/rpc'
import type { EngineEvent, EngineJobSpec, TorrentJob } from '../../src/main/engine/engine'
import { startRangeServer } from '../helpers/range-server'
import { makeTorrent, type MadeTorrent } from '../helpers/torrent'
import { ARIA2, filesIn, PATIENCE, startSeeder, startTracker, type Shared } from './torrent-lab'

type OnTestFinished = TestContext['onTestFinished']

/** A call to an aria2, with what came of it. */
interface Call {
  method: string
  params: unknown[]
  answer: Promise<unknown>
}

/**
 * Every call to every aria2 of these tests, which run side by side. A test knows its own by
 * the id of its job: aria2 draws those by lot.
 */
const wire = vi.hoisted(() => ({
  calls: [] as Call[],
  /** Called before a call goes out. */
  before: new Set<(method: string, params: unknown[]) => void>()
}))

vi.mock('../../src/main/engine/aria2/rpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/main/engine/aria2/rpc')>()
  return {
    ...real,
    connectAria2Rpc: async (endpoint: Aria2Endpoint): Promise<Aria2Rpc> => {
      const rpc = await real.connectAria2Rpc(endpoint)
      return {
        ...rpc,
        call<T>(method: string, ...params: unknown[]): Promise<T> {
          for (const listener of wire.before) listener(method, params)
          const answer = rpc.call<T>(method, ...params)
          wire.calls.push({ method, params, answer })
          return answer
        }
      }
    }
  }
})

function callsFor(id: string, method: string): Call[] {
  return wire.calls.filter((call) => call.method === method && call.params[0] === id)
}

/** What the plain downloads fetch. Their server sends a million bytes a second. */
const PLAIN = { 'film.mkv': randomBytes(3000000), 'small.bin': randomBytes(300000) }

/** An engine with everything a test needs, and nothing it shares with another test. */
interface Bench {
  engine: ReturnType<typeof createAria2Engine>
  downloads: string
  onTestFinished: OnTestFinished
  share(torrent: Shared): Promise<MadeTorrent>
  startPlain(fileName: keyof typeof PLAIN, folder?: string): Promise<string>
  /** A job for the first file of a torrent. */
  torrentJob(
    fileName: string,
    made: MadeTorrent,
    torrent: Pick<TorrentJob, 'single' | 'places' | 'bytes'>
  ): EngineJobSpec
  /** How the job ended, once it has. */
  ended(id: string): Promise<EngineEvent>
  /** Resolves once the job has more than so many bytes. */
  passed(id: string, bytes: number): Promise<void>
}

async function openBench(onTestFinished: OnTestFinished): Promise<Bench> {
  const root = mkdtempSync(path.join(tmpdir(), 'dm-torrent-'))
  const downloads = path.join(root, 'downloads')
  mkdirSync(downloads)
  const tracker = await startTracker()
  const routes = Object.entries(PLAIN).map(([name, body]) => {
    return [`/${name}`, { body, throttleBps: 1000000 }]
  })
  const server = await startRangeServer(Object.fromEntries(routes))
  const engine = createAria2Engine(ARIA2, {
    torrents: { folder: path.join(root, 'data'), onlyThisComputer: true }
  })
  const stops: (() => Promise<void>)[] = [tracker.stop, server.close]
  onTestFinished(async () => {
    await engine.dispose()
    await Promise.all(stops.map((stop) => stop()))
    await rm(root, { recursive: true, force: true, maxRetries: 5 })
  })
  const events: EngineEvent[] = []
  engine.on((e) => events.push(e))
  await engine.init()
  expect(engine.status()).toBe('ready')

  function seen(what: (e: EngineEvent) => boolean): Promise<EngineEvent> {
    return vi.waitFor(() => {
      const hit = events.find(what)
      if (!hit) throw new Error(`the last event is ${JSON.stringify(events.at(-1))}`)
      return hit
    }, PATIENCE)
  }
  const common = { connections: 4, headers: {}, continuePartial: false, videoFormat: null }
  return {
    engine,
    downloads,
    onTestFinished,
    async share(torrent) {
      const seeder = await startSeeder(tracker, [torrent])
      stops.push(seeder.stop)
      return seeder.torrents[0]
    },
    startPlain: (fileName, folder = downloads) =>
      engine.start({ ...common, url: server.url(`/${fileName}`), folder, fileName }),
    torrentJob(fileName, { bytes, hash }, torrent) {
      const file = path.join(root, `${hash}.torrent`)
      writeFileSync(file, bytes)
      const kept = { file, hash, select: '1', ...torrent }
      return { ...common, url: '', folder: downloads, fileName, torrent: kept }
    },
    ended: (id) => seen((e) => (e.type === 'done' || e.type === 'failed') && e.jobId === id),
    async passed(id, bytes) {
      await seen((e) => e.type === 'progress' && e.jobId === id && e.doneBytes > bytes)
    }
  }
}

describe.skipIf(!existsSync(ARIA2)).concurrent('a paused torrent', () => {
  const BIG = randomBytes(2000000)
  const files = [
    { parts: ['big.bin'], data: BIG },
    { parts: ['other.bin'], data: randomBytes(100000) }
  ]
  const limit = '500K'

  /** The job for the big file of a torrent with these files, in the folder Pier. */
  function pier({ downloads, torrentJob }: Bench, made: MadeTorrent): EngineJobSpec {
    const places = ['ours.bin', 'other.bin'].map((name) => path.join(downloads, 'Pier', name))
    return torrentJob('Pier', made, { single: false, places, bytes: BIG.length })
  }

  function controlFilesIn(folder: string): string[] {
    return filesIn(folder).filter((name) => name.endsWith('.aria2'))
  }

  it.for([
    ['is gone', 'Slow'],
    // aria2 writes no control file at a path as long as this one gets.
    ['could not be written', 'S'.repeat(200)]
  ])('goes on where its control file %s', async ([, name], { onTestFinished }) => {
    const bench = await openBench(onTestFinished)
    const { engine, downloads } = bench
    const made = await bench.share({ name, files, limit })
    const id = await engine.start(pier(bench, made))
    await bench.passed(id, 400000)
    await engine.pause(id)
    if (name === 'Slow') await rm(path.join(downloads, 'Pier', 'Slow.aria2'))
    expect(controlFilesIn(downloads)).toEqual([])

    await engine.resume(id)
    expect(await bench.ended(id)).toMatchObject({ type: 'done', doneBytes: BIG.length })
    // Whether the other file is gone is not asked: where aria2 cannot write its control file, it
    // stops tidying up there, and the part it has of a file nobody chose stays.
    expect(controlFilesIn(downloads)).toEqual([])
    expect(readFileSync(path.join(downloads, 'Pier', 'ours.bin')).equals(BIG)).toBe(true)
  })

  it('is not checked again when it has its control file', async ({ onTestFinished }) => {
    const bench = await openBench(onTestFinished)
    const { engine, downloads } = bench
    // Named like its own file: its control file stands beside that, as a plain download's does.
    const made = await bench.share({ name: 'ours.bin', files, limit })
    mkdirSync(path.join(downloads, 'Pier'))
    writeFileSync(path.join(downloads, 'Pier', 'ours.bin'), BIG.subarray(0, 1000000))
    const id = await engine.start({ ...pier(bench, made), continuePartial: true })
    // What was there has been checked, and more has come.
    await bench.passed(id, 1100000)
    await engine.pause(id)
    expect(controlFilesIn(downloads)).toEqual(['Pier\\ours.bin.aria2'])
    const file = { folder: downloads, fileName: 'Pier', torrentHash: made.hash }
    expect(engine.hasLeftovers(file)).toBe(true)

    await engine.resume(id)
    expect(callsFor(id, 'aria2.changeOption').map(({ params }) => params[1])).toEqual([
      { 'check-integrity': 'false' }
    ])
    expect(await bench.ended(id)).toMatchObject({ type: 'done', doneBytes: BIG.length })
    expect(filesIn(downloads)).toEqual(['Pier\\ours.bin'])
    expect(readFileSync(path.join(downloads, 'Pier', 'ours.bin')).equals(BIG)).toBe(true)
  })

  it('goes when it is cancelled right behind a resume', async ({ onTestFinished }) => {
    const bench = await openBench(onTestFinished)
    const { engine } = bench
    const id = await engine.start(pier(bench, makeTorrent('Slow', files)))
    await engine.pause(id)
    const resumed = engine.resume(id)
    await engine.cancel(id)
    await resumed
    const methods = wire.calls.filter(({ params }) => params[0] === id).map(({ method }) => method)
    const from = methods.indexOf('aria2.changeOption')
    expect(methods.slice(from, from + 3)).toEqual([
      'aria2.changeOption',
      'aria2.unpause',
      'aria2.forceRemove'
    ])
    expect(engine.has(id)).toBe(false)
  })

  it('is not resumed when aria2 ends in the middle', async ({ onTestFinished }) => {
    const bench = await openBench(onTestFinished)
    const { engine } = bench
    const id = await engine.start(pier(bench, makeTorrent('Slow', files)))
    await engine.pause(id)
    function end(method: string, params: unknown[]): void {
      if (method === 'aria2.unpause' && params[0] === id) process.kill(engine.pid()!)
    }
    wire.before.add(end)
    onTestFinished(() => void wire.before.delete(end))
    await expect(engine.resume(id)).rejects.toThrow('aria2 connection closed')
    await vi.waitFor(() => {
      expect(engine.has(id)).toBe(false)
      expect(engine.status()).toBe('ready')
    }, PATIENCE)
  })

  it('of one file keeps its control file beside that file', async ({ onTestFinished }) => {
    const bench = await openBench(onTestFinished)
    const { engine, downloads } = bench
    const made = await bench.share({ name: 'theirs.mkv', files: BIG, limit })
    const places = [path.join(downloads, 'ours (1).mkv')]
    const job = bench.torrentJob('ours (1).mkv', made, { single: true, places, bytes: BIG.length })
    const id = await engine.start(job)
    await bench.passed(id, 400000)
    await engine.pause(id)
    const file = { folder: downloads, fileName: 'ours (1).mkv', torrentHash: made.hash }
    expect(filesIn(downloads)).toEqual(['ours (1).mkv', 'ours (1).mkv.aria2'])
    expect(engine.hasLeftovers(file)).toBe(true)

    await engine.resume(id)
    expect(await bench.ended(id)).toMatchObject({ type: 'done' })
    expect(filesIn(downloads)).toEqual(['ours (1).mkv'])
    expect(engine.hasLeftovers(file)).toBe(false)
    expect(readFileSync(places[0]).equals(BIG)).toBe(true)
  })

  it('leaves a paused download in its folder what that needs', async ({ onTestFinished }) => {
    const bench = await openBench(onTestFinished)
    const { engine, downloads } = bench
    const plain = await bench.startPlain('film.mkv', path.join(downloads, 'Pier'))
    await bench.passed(plain, 100000)
    await engine.pause(plain)
    const both = ['Pier\\film.mkv', 'Pier\\film.mkv.aria2']
    expect(filesIn(downloads)).toEqual(both)

    const made = await bench.share({ name: 'Slow', files, limit })
    const job = pier(bench, made)
    const file = { folder: downloads, fileName: 'Pier', torrentHash: made.hash }
    expect(engine.hasLeftovers(file)).toBe(false)
    const first = await engine.start(job)
    await bench.passed(first, 400000)
    await engine.pause(first)
    expect(controlFilesIn(downloads)).toEqual(['Pier\\Slow.aria2', both[1]])
    await engine.cancel(first)
    await engine.discard(file)
    expect(controlFilesIn(downloads)).toEqual([both[1]])

    // Nor is it one for the torrent to carry on from: aria2 has to check what is there.
    const second = await engine.start({ ...job, continuePartial: true })
    // What stands at a place of the torrent's own does go with it.
    writeFileSync(path.join(downloads, 'Pier', 'ours.bin.aria2'), 'x')
    expect(await bench.ended(second)).toMatchObject({ type: 'done' })
    expect(filesIn(downloads)).toEqual([...both, 'Pier\\ours.bin'])
    expect(readFileSync(path.join(downloads, 'Pier', 'ours.bin')).equals(BIG)).toBe(true)

    await engine.resume(plain)
    expect(await bench.ended(plain)).toMatchObject({ type: 'done' })
    expect(readFileSync(path.join(downloads, both[0])).equals(PLAIN['film.mkv'])).toBe(true)
  })
})

describe
  .skipIf(!existsSync(ARIA2))
  .concurrent("a call that fails with aria2's answer to another call", () => {
    /**
     * Has calls for a job fail so. aria2 cannot read a file name with half a character in it,
     * and does not say which call it could not read: each that waits fails.
     */
    function spoil(
      { engine, downloads, onTestFinished }: Bench,
      id: string,
      hits: (method: string, params: unknown[]) => boolean
    ): void {
      const unreadable = {
        url: 'http://127.0.0.1:9/x',
        folder: downloads,
        fileName: 'half a \ud800',
        connections: 1,
        headers: {},
        continuePartial: false,
        videoFormat: null
      }
      function listener(method: string, params: unknown[]): void {
        if (params[0] === id && hits(method, params)) engine.start(unreadable).catch(() => {})
      }
      wire.before.add(listener)
      onTestFinished(() => void wire.before.delete(listener))
    }

    /** Whether the engine asks here if the job has stopped. When it has ended, it asks for more. */
    function isLook(method: string, params: unknown[]): boolean {
      return method === 'aria2.tellStatus' && String(params[1]) === 'status'
    }

    /** What aria2 said the last time it was asked that. */
    function lastLook(id: string): Promise<unknown> | undefined {
      const looks = callsFor(id, 'aria2.tellStatus').filter((c) => isLook(c.method, c.params))
      return looks.at(-1)?.answer
    }

    it('hides no end of a download', async ({ onTestFinished }) => {
      const bench = await openBench(onTestFinished)
      const id = await bench.startPlain('small.bin')
      // The first try of every question fails, and the second is answered.
      let asked = 0
      spoil(bench, id, (method) => method === 'aria2.tellStatus' && asked++ % 2 === 0)
      expect(await bench.ended(id)).toMatchObject({ type: 'done', doneBytes: 300000 })
      expect(asked).toBe(4)
    })

    it('cuts no wait for a pause short', async ({ onTestFinished }) => {
      const bench = await openBench(onTestFinished)
      const id = await bench.startPlain('film.mkv')
      await bench.passed(id, 0)
      let looks = 0
      spoil(bench, id, (...call) => isLook(...call) && looks++ === 0)
      await bench.engine.pause(id)
      expect(await lastLook(id)).toMatchObject({ status: 'paused' })
    })

    it('cuts no wait for the end of a cancelled download short', async ({ onTestFinished }) => {
      const bench = await openBench(onTestFinished)
      const id = await bench.startPlain('film.mkv')
      await bench.passed(id, 0)
      let looks = 0
      spoil(bench, id, (method, params) => {
        return method === 'aria2.forceRemove' || (isLook(method, params) && looks++ === 0)
      })
      await bench.engine.cancel(id)
      expect(await lastLook(id)).toMatchObject({ status: 'removed' })
    })
  })
