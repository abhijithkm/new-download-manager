import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { win32 as path } from 'node:path'
import type { TestContext } from 'vitest'
import { createAria2Engine } from '../../src/main/engine/aria2/engine'
import type { Aria2Endpoint } from '../../src/main/engine/aria2/process'
import type { Aria2Rpc } from '../../src/main/engine/aria2/rpc'
import {
  JobRefused,
  type EngineEvent,
  type EngineJobSpec,
  type TorrentJob
} from '../../src/main/engine/engine'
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

/** What the plain downloads fetch, in three seconds. */
const PLAIN = randomBytes(3000000)

/** An engine with everything a test needs, and nothing it shares with another test. */
interface Bench {
  engine: ReturnType<typeof createAria2Engine>
  downloads: string
  share(torrent: Shared): Promise<MadeTorrent>
  /** Starts a plain download, film.mkv in downloads unless told otherwise. */
  startPlain(over?: Partial<EngineJobSpec>): Promise<string>
  /** A job for the first file of a torrent, unless told otherwise. */
  torrentJob(
    fileName: string,
    made: MadeTorrent,
    torrent: Pick<TorrentJob, 'single' | 'places' | 'bytes'> & { select?: string }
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
  const server = await startRangeServer({ '/film': { body: PLAIN, throttleBps: 1000000 } })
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
    async share(torrent) {
      const seeder = await startSeeder(tracker, [torrent])
      stops.push(seeder.stop)
      return seeder.torrents[0]
    },
    startPlain(over) {
      const film = { url: server.url('/film'), folder: downloads, fileName: 'film.mkv' }
      return engine.start({ ...common, ...film, ...over })
    },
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

  it('carries on when the only control file there is for something else', async ({
    onTestFinished
  }) => {
    const bench = await openBench(onTestFinished)
    const { engine, downloads } = bench
    const made = await bench.share({ name: 'Slow', files, limit })
    mkdirSync(path.join(downloads, 'Pier'))
    writeFileSync(path.join(downloads, 'Pier', 'ours.bin'), BIG.subarray(0, 1000000))
    // Of a download whose file the owner has deleted.
    writeFileSync(path.join(downloads, 'Pier', 'old.mkv.aria2'), 'x')
    const id = await engine.start({ ...pier(bench, made), continuePartial: true })
    expect(await bench.ended(id)).toMatchObject({ type: 'done', doneBytes: BIG.length })
    expect(readFileSync(path.join(downloads, 'Pier', 'ours.bin')).equals(BIG)).toBe(true)
  })

  it('goes on when the only control file there is for something else', async ({
    onTestFinished
  }) => {
    const bench = await openBench(onTestFinished)
    const { engine, downloads } = bench
    const made = await bench.share({ name: 'Slow', files, limit })
    const id = await engine.start(pier(bench, made))
    await bench.passed(id, 400000)
    await engine.pause(id)
    await rm(path.join(downloads, 'Pier', 'Slow.aria2'))
    writeFileSync(path.join(downloads, 'Pier', 'old.mkv.aria2'), 'x')
    await engine.resume(id)
    expect(await bench.ended(id)).toMatchObject({ type: 'done', doneBytes: BIG.length })
    expect(readFileSync(path.join(downloads, 'Pier', 'ours.bin')).equals(BIG)).toBe(true)
  })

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

  describe('of which two files were chosen', () => {
    /** The second is empty, and nobody chose the third. */
    const three = [files[0], { parts: ['empty.txt'], data: Buffer.alloc(0) }, files[1]]
    const names = ['Pier\\ours.bin', 'Pier\\empty.txt', 'Pier\\other.bin']

    function twoOf({ downloads, torrentJob }: Bench, made: MadeTorrent): EngineJobSpec {
      const places = names.map((name) => path.join(downloads, name))
      return torrentJob('Pier', made, { single: false, select: '1-2', places, bytes: BIG.length })
    }

    /** What aria2 was told of a check at each resume. */
    function checks(id: string): unknown[] {
      return callsFor(id, 'aria2.changeOption').map(({ params }) => params[1])
    }

    it('is not checked when it goes on with both, whether or not the third is there', async ({
      onTestFinished
    }) => {
      const bench = await openBench(onTestFinished)
      const { engine, downloads } = bench
      const id = await engine.start(twoOf(bench, makeTorrent('Slow', three)))
      await vi.waitFor(() => expect(controlFilesIn(downloads)).toHaveLength(1), PATIENCE)
      await engine.pause(id)
      await engine.resume(id)
      await engine.pause(id)
      await rm(path.join(downloads, names[2]), { force: true })
      await engine.resume(id)
      expect(checks(id)).toEqual([{ 'check-integrity': 'false' }, { 'check-integrity': 'false' }])
    })

    it('is checked when one of them has gone', async ({ onTestFinished }) => {
      const bench = await openBench(onTestFinished)
      const { engine, downloads } = bench
      const made = await bench.share({ name: 'Slow', files: three, limit })
      const id = await engine.start(twoOf(bench, made))
      await bench.passed(id, 600000)
      await engine.pause(id)
      expect(controlFilesIn(downloads)).toEqual(['Pier\\Slow.aria2'])
      await rm(path.join(downloads, names[0]))

      /**
       * aria2 makes the file anew, empty, before it checks. Were the check cut off then, the old
       * control file would be believed the next time.
       */
      let kept: string[] | undefined
      function look(method: string, params: unknown[]): void {
        if (method === 'aria2.unpause' && params[0] === id) kept = controlFilesIn(downloads)
      }
      wire.before.add(look)
      onTestFinished(() => void wire.before.delete(look))
      await engine.resume(id)
      expect(await bench.ended(id)).toMatchObject({ type: 'done', doneBytes: BIG.length })
      expect(readFileSync(path.join(downloads, names[0])).equals(BIG)).toBe(true)
      expect(filesIn(downloads)).toEqual([names[1], names[0]])
      expect(checks(id)).toEqual([{ 'check-integrity': 'true' }])
      expect(kept).toEqual([])
    })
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
    const plain = await bench.startPlain({ folder: path.join(downloads, 'Pier') })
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
    expect(readFileSync(path.join(downloads, both[0])).equals(PLAIN)).toBe(true)
  })
})

describe.skipIf(!existsSync(ARIA2)).concurrent('a download aria2 cannot read', () => {
  /** With half a character in it. aria2 answers such a call without saying which it was. */
  const HALF = 'half a \ud800'

  it('is refused alone, whatever else waits for an answer', async ({ onTestFinished }) => {
    const bench = await openBench(onTestFinished)
    const { engine, downloads } = bench
    const plain = await bench.startPlain()
    await bench.passed(plain, 0)
    const places = [path.join(downloads, 'ours.bin')]
    const made = makeTorrent('theirs.bin', randomBytes(1000))
    const job = bench.torrentJob('ours.bin', made, { single: true, places, bytes: 1000 })
    const kept = made.bytes.toString('base64')
    const beside: Promise<unknown>[] = []
    /** Right before the torrent goes out, two more calls do: no answer has come by then. */
    function join(method: string, params: unknown[]): void {
      if (method !== 'aria2.addTorrent' || params[0] !== kept) return
      wire.before.delete(join)
      beside.push(bench.startPlain({ fileName: HALF }).catch((err: unknown) => err))
      beside.push(engine.pause(plain))
    }
    wire.before.add(join)
    onTestFinished(() => void wire.before.delete(join))

    const torrent = await engine.start(job)
    const [refusal] = await Promise.all(beside)
    expect(refusal).toBeInstanceOf(JobRefused)
    expect(refusal).toMatchObject({ message: 'That file name cannot be used' })
    expect(engine.has(torrent)).toBe(true)
    const looks = callsFor(plain, 'aria2.tellStatus').map(({ answer }) => answer)
    expect(await looks.at(-1)).toMatchObject({ status: 'paused' })
  })

  it('is not told that its name is wrong when it is not', async ({ onTestFinished }) => {
    const bench = await openBench(onTestFinished)
    const folder = path.join(bench.downloads, HALF)
    const refusal = await bench.startPlain({ folder }).catch((err: unknown) => err)
    expect(refusal).toBeInstanceOf(JobRefused)
    expect(refusal).toMatchObject({ message: 'Download failed' })
  })
})
