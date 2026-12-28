import { execFile } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync
} from 'node:fs'
import { rm, truncate } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { win32 as path } from 'node:path'
import { promisify } from 'node:util'
import { createAria2Engine } from '../../src/main/engine/aria2/engine'
import type { Aria2Endpoint, TorrentSetup } from '../../src/main/engine/aria2/process'
import { connectAria2Rpc, type Aria2Rpc } from '../../src/main/engine/aria2/rpc'
import {
  JobRefused,
  type EngineEvent,
  type EngineJobSpec,
  type TorrentJob
} from '../../src/main/engine/engine'
import { holdFile } from '../helpers/held'
import { startRangeServer } from '../helpers/range-server'
import { makeTorrent, type MadeTorrent } from '../helpers/torrent'
import { pause } from '../helpers/wait'
import { ARIA2, filesIn, PATIENCE, startSeeder, startTracker, type Shared } from './torrent-lab'

/** The connections to an aria2, of the engine and of the lab. A test can listen in, and answer itself. */
const wire = vi.hoisted(() => ({
  calls: [] as { port: number; method: string; params: unknown[] }[],
  /** Called before a call goes out. What it returns is the answer; undefined lets aria2 answer. */
  before: undefined as ((method: string, params: unknown[]) => Promise<unknown> | void) | undefined
}))

vi.mock('../../src/main/engine/aria2/rpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/main/engine/aria2/rpc')>()
  return {
    ...real,
    connectAria2Rpc: vi.fn(async (endpoint: Aria2Endpoint): Promise<Aria2Rpc> => {
      const rpc = await real.connectAria2Rpc(endpoint)
      return {
        ...rpc,
        call<T>(method: string, ...params: unknown[]): Promise<T> {
          wire.calls.push({ port: endpoint.port, method, params })
          const answer = wire.before?.(method, params)
          return answer ? (answer as Promise<T>) : rpc.call<T>(method, ...params)
        }
      }
    })
  }
})

type EventOf<T extends EngineEvent['type']> = Extract<EngineEvent, { type: T }>

const CANNOT = 'This torrent cannot be downloaded'
const NOT_RUNNING = 'Download engine is not running'
const NOBODY_SHARES = 'Nobody is sharing this torrent right now. Try again later.'
const NOBODY = 'cd'.repeat(20)

const HARBOUR = {
  name: 'Harbour',
  files: [
    { parts: ['readme.txt'], data: randomBytes(1000) },
    { parts: ['video.mkv'], data: randomBytes(900000) },
    { parts: ['sub', 'extra.srt'], data: randomBytes(5000) },
    { parts: ['sample.mkv'], data: randomBytes(300000) }
  ]
}
/** The names the app gives those files, in the torrent's order. A name may begin with full stops. */
const NAMES = ['...readme.txt', 'a film.mkv', 'sub\\x, y=z.srt', 'sample.mkv']

const FILM = { name: 'theirs.mkv', files: randomBytes(100000) }

/** The hash of a torrent file in which nothing follows the info part, as aria2 writes one. */
function hashOf(torrent: Buffer): string {
  const info = torrent.subarray(torrent.indexOf('4:info') + 6, -1)
  return createHash('sha1').update(info).digest('hex')
}

/** What a process listens on, from Windows' own list. Only a line that listens has 0.0.0.0:0 as its other side. */
async function listeningOn(pid: number): Promise<string[]> {
  const { stdout } = await promisify(execFile)('netstat', ['-ano', '-p', 'TCP'])
  return stdout
    .split('\n')
    .map((line) => line.trim().split(/\s+/))
    .filter((parts) => parts.at(-1) === String(pid) && parts[2] === '0.0.0.0:0')
    .map((parts) => parts[1])
}

/** Whether a call makes aria2 list a torrent's files. Asked without names of what is wanted, it tells all. */
function asksForFiles({ method, params }: { method: string; params: unknown[] }): boolean {
  if (method === 'aria2.getFiles') return true
  if (!method.startsWith('aria2.tell')) return false
  const wanted = params.find((param) => Array.isArray(param)) as string[] | undefined
  return wanted === undefined || wanted.includes('files')
}

/** How a start ended, when it was to end in an error. */
function errorOf(started: Promise<unknown>): Promise<Error> {
  return started.then(
    (id) => new Error(`it started as ${id}`),
    (err: Error) => err
  )
}

describe.skipIf(!existsSync(ARIA2))('with aria2c.exe present', () => {
  /** Everything a test writes. Below it the downloads, and the folder the engine is given for torrents. */
  let root: string
  let downloads: string
  let incoming: string
  let tracker: Awaited<ReturnType<typeof startTracker>>
  let engine: ReturnType<typeof createAria2Engine>
  /** The engine's own aria2. */
  let endpoint: Aria2Endpoint
  let events: EngineEvent[]
  const stops: (() => Promise<void>)[] = []

  /** Starts an engine. The one before, if there was one, has been disposed of. */
  async function launch(setup: Partial<TorrentSetup> = {}): Promise<void> {
    const seen: EngineEvent[] = []
    engine = createAria2Engine(ARIA2, {
      torrents: { folder: path.join(root, 'data'), onlyThisComputer: true, ...setup }
    })
    engine.on((e) => seen.push(e))
    events = seen
    await engine.init()
    expect(engine.status()).toBe('ready')
    endpoint = vi.mocked(connectAria2Rpc).mock.lastCall![0]
  }

  async function share(...torrents: Shared[]): Promise<MadeTorrent[]> {
    const seeder = await startSeeder(tracker, torrents)
    stops.push(seeder.stop)
    return seeder.torrents
  }

  /** Asks the engine's aria2 over a connection of the test's own. */
  async function ask<T>(method: string, ...params: unknown[]): Promise<T> {
    const rpc = await connectAria2Rpc(endpoint)
    try {
      return await rpc.call<T>(method, ...params)
    } finally {
      rpc.close()
    }
  }

  function eventOf<T extends EngineEvent['type']>(type: T, jobId?: string): Promise<EventOf<T>> {
    return vi.waitFor(() => {
      const hit = allOf(type).find(
        (e) => jobId === undefined || ('jobId' in e && e.jobId === jobId)
      )
      if (!hit) throw new Error(`no "${type}" event yet`)
      return hit
    }, PATIENCE)
  }

  function allOf<T extends EngineEvent['type']>(type: T): EventOf<T>[] {
    return events.filter((e): e is EventOf<T> => e.type === type)
  }

  /** The kept torrent file of a job. */
  function keep(torrent: Buffer): string {
    const file = path.join(root, `${randomBytes(4).toString('hex')}.torrent`)
    writeFileSync(file, torrent)
    return file
  }

  function spec(fileName: string, torrent: TorrentJob): EngineJobSpec {
    return {
      url: '',
      folder: downloads,
      fileName,
      connections: 4,
      headers: {},
      continuePartial: false,
      videoFormat: null,
      torrent
    }
  }

  /** The film and the subtitles of Harbour. */
  function harbour(made: MadeTorrent, over: Partial<TorrentJob> = {}): EngineJobSpec {
    return spec('Harbour', {
      file: keep(made.bytes),
      hash: made.hash,
      single: false,
      select: '2-3',
      places: NAMES.map((name) => path.join(downloads, 'Harbour', name)),
      bytes: 905000,
      ...over
    })
  }

  function film(made: MadeTorrent, over: Partial<TorrentJob> = {}): EngineJobSpec {
    return spec('ours (1).mkv', {
      file: keep(made.bytes),
      hash: made.hash,
      single: true,
      select: '1',
      places: [path.join(downloads, 'ours (1).mkv')],
      bytes: FILM.files.length,
      ...over
    })
  }

  function linkFor(hash: string): string {
    return `magnet:?xt=urn:btih:${hash}&tr=${encodeURIComponent(tracker.announce)}`
  }

  /** The folder a search has made for itself, once it is there. */
  function searchFolder(): Promise<string> {
    return vi.waitFor(() => {
      const [name] = readdirSync(incoming)
      if (name === undefined) throw new Error('no search has a folder yet')
      return path.join(incoming, name)
    }, PATIENCE)
  }

  /** aria2's id for the search that goes on, once it has one. */
  function runningSearch(): Promise<string> {
    return vi.waitFor(async () => {
      const [job] = await ask<{ gid: string }[]>('aria2.tellActive', ['gid'])
      if (!job) throw new Error('no search yet')
      return job.gid
    }, PATIENCE)
  }

  beforeEach(async () => {
    root = mkdtempSync(path.join(tmpdir(), 'dm-torrent-'))
    downloads = path.join(root, 'downloads')
    incoming = path.join(root, 'data', 'incoming')
    mkdirSync(downloads)
    tracker = await startTracker()
    wire.calls.length = 0
    wire.before = undefined
    await launch()
  })

  afterEach(async () => {
    wire.before = undefined
    await engine.dispose()
    await Promise.all(stops.splice(0).map((stop) => stop()))
    await tracker.stop()
    await rm(root, { recursive: true, force: true, maxRetries: 5 })
  })

  it('downloads the chosen files to the places it was given, and leaves nothing else', async () => {
    const [made] = await share({ ...HARBOUR, limit: '500K' })
    const id = await engine.start(harbour(made))
    expect(engine.has(id)).toBe(true)
    expect(await eventOf('done', id)).toEqual({
      type: 'done',
      jobId: id,
      filePath: path.join(downloads, 'Harbour'),
      doneBytes: 905000,
      totalBytes: 905000
    })
    expect(engine.has(id)).toBe(false)

    const progress = allOf('progress')
    expect(progress.length).toBeGreaterThan(0)
    for (const p of progress) {
      expect(p.totalBytes).toBe(905000)
      expect(p.doneBytes).toBeLessThanOrEqual(905000)
    }
    // Not always one: two that find each other at the same moment are connected twice.
    expect(progress.some((p) => p.connections > 0)).toBe(true)

    expect(filesIn(downloads)).toEqual(['Harbour\\a film.mkv', 'Harbour\\sub\\x, y=z.srt'])
    const [, video, extra] = HARBOUR.files
    expect(readFileSync(path.join(downloads, 'Harbour', NAMES[1])).equals(video.data)).toBe(true)
    expect(readFileSync(path.join(downloads, 'Harbour', NAMES[2])).equals(extra.data)).toBe(true)
  })

  it('saves a torrent of one file under the name it was given', async () => {
    const [made] = await share(FILM)
    const id = await engine.start(film(made))
    expect(await eventOf('done', id)).toMatchObject({
      filePath: path.join(downloads, 'ours (1).mkv'),
      doneBytes: 100000,
      totalBytes: 100000
    })
    expect(filesIn(downloads)).toEqual(['ours (1).mkv'])
    expect(readFileSync(path.join(downloads, 'ours (1).mkv')).equals(FILM.files)).toBe(true)
  })

  describe('stopped in the middle', () => {
    const BIG = {
      name: 'Slow',
      files: [
        { parts: ['big.bin'], data: randomBytes(3000000) },
        { parts: ['other.bin'], data: randomBytes(100000) }
      ],
      limit: '400K'
    }
    const CONTROL_FILE = 'Pier\\Slow.aria2'

    /** Downloads a part of it, stops the engine, and starts the same job on a new one. */
    async function stopAndCarryOn(between: () => Promise<void>): Promise<string> {
      const [made] = await share(BIG)
      const job = spec('Pier', {
        file: keep(made.bytes),
        hash: made.hash,
        single: false,
        select: '1',
        places: ['ours.bin', 'other.bin'].map((name) => path.join(downloads, 'Pier', name)),
        bytes: 3000000
      })
      await engine.start(job)
      await vi.waitFor(
        () => expect(allOf('progress').at(-1)?.doneBytes).toBeGreaterThan(600000),
        PATIENCE
      )
      await engine.dispose()
      expect(filesIn(downloads)).toContain(CONTROL_FILE)
      await between()
      await launch()
      return engine.start({ ...job, continuePartial: true })
    }

    /** What aria2 was told at the last start. */
    function lastOptions(): Record<string, unknown> {
      const { params } = wire.calls.findLast(
        ({ port, method }) => port === endpoint.port && method === 'aria2.addTorrent'
      )!
      return params[2] as Record<string, unknown>
    }

    async function expectTheRest(id: string): Promise<void> {
      expect((await eventOf('progress', id)).doneBytes).toBeGreaterThan(0)
      await expectAllOfIt(id)
    }

    async function expectAllOfIt(id: string): Promise<void> {
      expect((await eventOf('done', id)).doneBytes).toBe(3000000)
      expect(filesIn(downloads)).toEqual(['Pier\\ours.bin'])
      const [big] = BIG.files
      expect(readFileSync(path.join(downloads, 'Pier', 'ours.bin')).equals(big.data)).toBe(true)
    }

    it('carries on after the engine was stopped', async () => {
      const id = await stopAndCarryOn(async () => {})
      expect(lastOptions()).not.toHaveProperty('check-integrity')
      await expectTheRest(id)
    })

    it('checks what is on disk when its control file is gone', async () => {
      const id = await stopAndCarryOn(() => rm(path.join(downloads, CONTROL_FILE)))
      expect(lastOptions()).toHaveProperty('check-integrity', 'true')
      await expectTheRest(id)
    })

    it('checks what is on disk when its file is gone, and its control file is not', async () => {
      const id = await stopAndCarryOn(() => rm(path.join(downloads, 'Pier\\ours.bin')))
      await expectAllOfIt(id)
      expect(lastOptions()).toHaveProperty('check-integrity', 'true')
    })
  })

  const PIECE = 4194304

  /**
   * A job that carries on with a file of zeros, as many pieces long. aria2 has to check it, and
   * finds that all of it fits but for the last piece.
   */
  async function zeros(fileName: string, count: number): Promise<EngineJobSpec> {
    const fits = createHash('sha1').update(Buffer.alloc(PIECE)).digest()
    const pieces = Buffer.concat([...Array<Buffer>(count - 1).fill(fits), Buffer.alloc(20)])
    const bytes = count * PIECE
    const made = makeTorrent(fileName, Buffer.alloc(1), {
      info: { length: bytes, 'piece length': PIECE, pieces }
    })
    const places = [path.join(downloads, fileName)]
    writeFileSync(places[0], '')
    await truncate(places[0], bytes)
    const job = { file: keep(made.bytes), hash: made.hash, single: true, select: '1' }
    return { ...spec(fileName, { ...job, places, bytes }), continuePartial: true }
  }

  describe('a torrent whose check waits for that of another', () => {
    let id: string

    beforeEach(async () => {
      // A gigabyte: about two seconds.
      await engine.start(await zeros('big.bin', 256))
      id = await engine.start(await zeros('small.bin', 16))
      // aria2 pauses it only when its turn comes, and until then it cannot be told to go on.
      void engine.pause(id)
      expect(await ask('aria2.tellStatus', id, ['status', 'verifyIntegrityPending'])).toEqual({
        status: 'active',
        verifyIntegrityPending: 'true'
      })
    })

    it('goes on after a pause and a resume', async () => {
      await engine.resume(id)
      expect(engine.has(id)).toBe(true)
      expect((await eventOf('progress', id)).doneBytes).toBe(15 * PIECE)
    })

    it('is not resumed when aria2 cannot be told whether to check it', async () => {
      wire.before = (method) =>
        method === 'aria2.changeOption' ? Promise.reject(new Error('no such option')) : undefined
      await expect(engine.resume(id)).rejects.toThrow('no such option')
    })

    it('stays paused when it is paused once more', async () => {
      await engine.resume(id)
      await engine.pause(id).catch(() => {})
      await vi.waitFor(
        async () =>
          expect(await ask('aria2.tellStatus', id, ['status'])).toEqual({ status: 'paused' }),
        PATIENCE
      )
      await pause(1500)
      expect(await ask('aria2.tellStatus', id, ['status'])).toEqual({ status: 'paused' })
      expect(allOf('progress').filter(({ jobId }) => jobId === id)).toEqual([])
    })
  })

  it('counts nothing until what is on disk has been checked', async () => {
    const job = await zeros('big.bin', 16)
    // The engine asks how far its jobs are once a second. Here it asks as often as it can.
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    try {
      await engine.dispose()
      await launch()
      const id = await engine.start(job)
      wire.calls.length = 0
      const end = Date.now() + PATIENCE.timeout
      while (allOf('progress').length === 0 && Date.now() < end) {
        vi.advanceTimersByTime(1000)
        await pause(1)
      }
      expect(allOf('progress')[0]).toMatchObject({ jobId: id, doneBytes: 15 * PIECE })
      // It did ask while the check went on.
      const asked = wire.calls.filter(({ method }) => method === 'aria2.tellActive')
      expect(asked.length).toBeGreaterThan(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('pause holds it and resume lets it go on', async () => {
    const [made] = await share({ ...HARBOUR, limit: '400K' })
    const id = await engine.start(harbour(made))
    await eventOf('progress', id)
    await engine.pause(id)
    // The engine reports running jobs only, once a second. The size of a file tells
    // nothing: pieces arrive in any order, and it is nearly whole early.
    const before = allOf('progress').length
    await pause(1500)
    expect(allOf('progress')).toHaveLength(before)
    expect(engine.has(id)).toBe(true)
    await engine.resume(id)
    await eventOf('done', id)
    const [, video] = HARBOUR.files
    expect(readFileSync(path.join(downloads, 'Harbour', NAMES[1])).equals(video.data)).toBe(true)
  })

  it('discard takes the control file and nothing else', async () => {
    const [made] = await share({ ...HARBOUR, limit: '400K' })
    const file = { folder: downloads, fileName: 'Harbour', torrentHash: made.hash }
    const id = await engine.start(harbour(made))
    await eventOf('progress', id)
    await engine.pause(id)
    expect(engine.hasLeftovers(file)).toBe(true)
    await engine.cancel(id)
    const before = filesIn(downloads)
    await engine.discard(file)
    expect(engine.hasLeftovers(file)).toBe(false)
    expect(before).toContain('Harbour\\Harbour.aria2')
    expect(before).toContain('Harbour\\a film.mkv')
    expect(filesIn(downloads)).toEqual(before.filter((name) => name !== 'Harbour\\Harbour.aria2'))
  })

  it('the same torrent a second time ends in plain words', async () => {
    const [made] = await share({ ...HARBOUR, limit: '400K' })
    const job = harbour(made)
    const first = await engine.start(job)
    await eventOf('progress', first)
    const second = await engine.start(job).then(
      async (id) => (await eventOf('failed', id)).reason,
      (err: Error) => {
        expect(err).toBeInstanceOf(JobRefused)
        return err.message
      }
    )
    expect(second).toBe('This torrent is already downloading')
    await eventOf('done', first)
    expect(filesIn(downloads)).toEqual(['Harbour\\a film.mkv', 'Harbour\\sub\\x, y=z.srt'])
  })

  it('refuses a torrent that aria2 reads as another', async () => {
    const made = makeTorrent('Harbour', HARBOUR.files, { announce: tracker.announce })
    const refusal = await errorOf(engine.start(harbour(made, { hash: '0'.repeat(40) })))
    expect(refusal).toBeInstanceOf(JobRefused)
    expect(refusal.message).toBe(CANNOT)
    expect(await ask('aria2.tellActive', ['gid'])).toEqual([])
    expect(await ask('aria2.tellWaiting', 0, 100, ['gid'])).toEqual([])
    expect(readdirSync(downloads)).toEqual([])
  })

  it("refuses a place outside the torrent's own", async () => {
    const several = makeTorrent('Harbour', HARBOUR.files)
    const own = (name: string): string => path.join(downloads, 'Harbour', name)
    const outside = [
      path.join(downloads, 'up.bin'),
      path.join(downloads, 'Harbour'),
      downloads,
      path.join(downloads, 'Harbour 2', 'a.bin'),
      `${downloads}\\Harbour\\..\\up.bin`,
      path.dirname(downloads),
      'Q:\\up.bin',
      '\\\\server\\share\\up.bin'
    ]
    const jobs = [
      ...outside.map((place) =>
        harbour(several, { places: [own('a.txt'), own('b.mkv'), own('c.srt'), place] })
      ),
      // No place at all would leave aria2 to its own names.
      harbour(several, { places: [] }),
      ...[
        [path.join(downloads, 'theirs.mkv')],
        [path.join(downloads, 'ours (1).mkv', 'inside.mkv')],
        [path.join(downloads, 'ours (1).mkv'), path.join(downloads, 'ours (1).mkv')],
        []
      ].map((places) => film(makeTorrent(FILM.name, FILM.files), { places }))
    ]
    for (const job of jobs) {
      const refusal = await errorOf(engine.start(job))
      expect(refusal, String(job.torrent!.places.at(-1))).toBeInstanceOf(JobRefused)
      expect(refusal.message).toBe(CANNOT)
    }
    expect(wire.calls.filter(({ method }) => method === 'aria2.addTorrent')).toEqual([])
    expect(readdirSync(downloads)).toEqual([])
  })

  it('asks no torrent for its files', async () => {
    const [slow, quick] = await share({ ...HARBOUR, limit: '400K' }, FILM)
    const cancelled = await engine.start(harbour(slow))
    await eventOf('progress', cancelled)
    await engine.cancel(cancelled)
    expect(engine.has(cancelled)).toBe(false)

    const search = engine.fetchTorrent(linkFor(NOBODY))
    await searchFolder()
    search.cancel()
    await expect(search.torrent).rejects.toThrow('Stopped looking')

    await eventOf('done', await engine.start(film(quick)))
    const asked = wire.calls.filter(({ port }) => port === endpoint.port)
    // aria2 tells of the end of all three, and the engine asks what became of each.
    expect(asked.filter(({ method }) => method === 'aria2.tellStatus').length).toBeGreaterThan(3)
    expect(asked.filter(asksForFiles)).toEqual([])
  })

  it('refuses for good a torrent that ends aria2, and comes back', async () => {
    const [made] = await share(FILM)
    // A key written twice inside the info part. The app's own reader refuses such a file.
    const deadly = Buffer.from(
      `d4:infod6:lengthi5e6:lengthi5e4:name1:a12:piece lengthi16384e6:pieces20:${'x'.repeat(20)}ee`
    )
    const refusal = await errorOf(engine.start(film({ bytes: deadly, hash: NOBODY })))
    expect(refusal).toBeInstanceOf(JobRefused)
    expect(refusal.message).toBe(CANNOT)
    await eventOf('restarted')
    await eventOf('done', await engine.start(film(made)))
    expect(filesIn(downloads)).toEqual(['ours (1).mkv'])
  })

  it.each(['aria2.addTorrent', 'aria2.tellStatus', 'aria2.unpause'])(
    'refuses for good a torrent when aria2 ends during %s',
    async (step) => {
      wire.before = (method) => {
        if (method !== step) return
        wire.before = undefined
        process.kill(engine.pid()!)
      }
      const made = makeTorrent(FILM.name, FILM.files)
      const refusal = await errorOf(engine.start(film(made)))
      expect(refusal).toBeInstanceOf(JobRefused)
      expect(refusal.message).toBe(CANNOT)
      await eventOf('restarted')
    }
  )

  it('blames no torrent for an aria2 that is not there', async () => {
    const job = film(makeTorrent(FILM.name, FILM.files))
    const started = new Promise<Error>((resolve) => {
      engine.on((e) => {
        if (e.type === 'status' && e.status === 'restarting') resolve(errorOf(engine.start(job)))
      })
    })
    process.kill(engine.pid()!)
    const refusal = await started
    expect(refusal.message).toBe(NOT_RUNNING)
    expect(refusal).not.toBeInstanceOf(JobRefused)
    await eventOf('restarted')
  })

  it.each([
    ['blames no torrent that aria2 never got', 'aria2.addTorrent', NOT_RUNNING, false],
    ['refuses for good one that aria2 had got', 'aria2.tellStatus', CANNOT, true]
  ])(
    '%s when the connection closes, and nobody has noticed yet',
    async (_, step, words, forGood) => {
      const line: Aria2Rpc = await vi.mocked(connectAria2Rpc).mock.results.at(-1)!.value
      wire.before = (method) => {
        if (method === step) line.close()
      }
      const refusal = await errorOf(engine.start(film(makeTorrent(FILM.name, FILM.files))))
      expect(engine.status()).toBe('ready')
      expect(refusal.message).toBe(words)
      expect(refusal instanceof JobRefused).toBe(forGood)
    }
  )

  it.each([
    ['a file that is no torrent', 'aria2.addTorrent', null, CANNOT],
    [
      'a job that shows an error at once',
      'aria2.tellStatus',
      () => Promise.resolve({ status: 'error', errorCode: '26', errorMessage: 'raw words' }),
      'This torrent file is damaged'
    ],
    [
      'a job aria2 says nothing of',
      'aria2.tellStatus',
      () => Promise.reject(new Error('raw words')),
      CANNOT
    ],
    ['a job aria2 does not let go', 'aria2.unpause', () => Promise.reject(new Error('raw')), CANNOT]
  ])('refuses %s, and leaves nothing of it in aria2', async (_, step, answer, words) => {
    const made = makeTorrent(FILM.name, FILM.files)
    const torrent = answer === null ? { ...made, bytes: Buffer.from('no torrent') } : made
    wire.before = (method) => {
      if (method !== step || answer === null) return
      wire.before = undefined
      return answer()
    }
    const refusal = await errorOf(engine.start(film(torrent)))
    expect(wire.calls.some(({ method }) => method === step)).toBe(true)
    expect(refusal).toBeInstanceOf(JobRefused)
    expect(refusal.message).toBe(words)
    expect(await ask('aria2.tellActive', ['gid'])).toEqual([])
    expect(await ask('aria2.tellWaiting', 0, 100, ['gid'])).toEqual([])
    expect(readdirSync(downloads)).toEqual([])
    expect(events.filter((e) => 'jobId' in e)).toEqual([])
  })

  describe('a start when the engine is disposed of', () => {
    /** Whether any of these has been answered, one way or the other, after a while. */
    async function anyAnswered(...started: Promise<unknown>[]): Promise<boolean> {
      const answered = started.map((start) =>
        start.then(
          () => true,
          () => true
        )
      )
      return Promise.race([...answered, pause(500).then(() => false)])
    }

    it.each(['aria2.addTorrent', 'aria2.tellStatus', 'aria2.unpause'])(
      'is never answered when it is cut off during %s',
      async (step) => {
        const made = makeTorrent(FILM.name, FILM.files)
        const disposed = new Promise<void>((resolve) => {
          wire.before = (method) => {
            if (method !== step) return
            wire.before = undefined
            void engine.dispose().then(resolve)
          }
        })
        const started = engine.start(film(made))
        await Promise.race([disposed, started])
        expect(await anyAnswered(started)).toBe(false)
      }
    )

    it('is never answered when it comes later, whatever is wrong with it', async () => {
      const made = makeTorrent(FILM.name, FILM.files)
      const disposing = engine.dispose()
      const during = engine.start(film(made))
      await disposing
      const after = [
        engine.start(film(made)),
        engine.start(film(made, { places: [path.join(downloads, 'up.bin')] })),
        engine.start(film(made, { file: path.join(root, 'gone.torrent') }))
      ]
      expect(await anyAnswered(during, ...after)).toBe(false)
    })
  })

  it('reports no torrent as done once it is disposed of', async () => {
    const [made] = await share(FILM)
    const disposed = new Promise<void>((resolve) => {
      // The engine's last word to aria2 on a job that has ended.
      wire.before = (method) => {
        if (method !== 'aria2.removeDownloadResult') return
        wire.before = undefined
        void engine.dispose().then(resolve)
      }
    })
    await engine.start(film(made))
    await disposed
    expect(filesIn(downloads)).toEqual(['ours (1).mkv'])
    expect(allOf('done')).toEqual([])
  })

  it('stops a torrent nobody shares', async () => {
    await engine.dispose()
    await launch({ stopAfterPolls: 3 })
    const made = makeTorrent(FILM.name, FILM.files, { announce: tracker.announce })
    const from = Date.now()
    const id = await engine.start(film(made))
    expect(await eventOf('failed', id)).toEqual({
      type: 'failed',
      jobId: id,
      reason: NOBODY_SHARES
    })
    expect(Date.now() - from).toBeLessThan(10000)
    expect(engine.has(id)).toBe(false)
    // It is gone from aria2 too: the same torrent can start again.
    await expect(ask('aria2.tellStatus', id, ['status'])).rejects.toThrow('is not found')
    const again = await engine.start(film(made))
    expect(engine.has(again)).toBe(true)
    expect(allOf('failed')).toHaveLength(1)
  })

  describe('a torrent of which no byte comes', () => {
    let id: string

    /** The engine asks how its jobs are only when a test has it ask. Three in a row end a job. */
    beforeEach(async () => {
      await engine.dispose()
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
      await launch({ stopAfterPolls: 3 })
      id = await engine.start(film(makeTorrent(FILM.name, FILM.files)))
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    /**
     * The engine asks once. aria2's answer is made up: this one job, with these values, and one
     * more for each speed of another download. So is the one about the job's peers: while the
     * engine waits for aria2 it does not ask again, and a test would count one time too many.
     */
    async function poll(over: Record<string, string> = {}, others: number[] = []): Promise<void> {
      const quiet = { completedLength: '0', totalLength: '100000', downloadSpeed: '0' }
      const beside = others.map((speed, at) => ({
        gid: `other${at}`,
        connections: '8',
        completedLength: '1',
        totalLength: '100000',
        downloadSpeed: String(speed)
      }))
      wire.before = (method) =>
        method === 'aria2.tellActive'
          ? Promise.resolve([...beside, { gid: id, connections: '0', ...quiet, ...over }])
          : method === 'aria2.getPeers'
            ? Promise.resolve([])
            : undefined
      vi.advanceTimersByTime(1000)
      await pause(0)
    }

    async function pollTimes(
      times: number,
      over?: Record<string, string>,
      others?: number[]
    ): Promise<void> {
      for (let n = 0; n < times; n++) await poll(over, others)
    }

    /** aria2 needs a moment to let a job go: about 20 ms. */
    async function expectToGoOn(): Promise<void> {
      await pause(300)
      expect(allOf('failed')).toEqual([])
      expect(engine.has(id)).toBe(true)
    }

    async function expectToBeOver(): Promise<void> {
      const end = Date.now() + PATIENCE.timeout
      while (allOf('failed').length === 0 && Date.now() < end) await pause(PATIENCE.interval)
      expect(allOf('failed')).toEqual([{ type: 'failed', jobId: id, reason: NOBODY_SHARES }])
      expect(engine.has(id)).toBe(false)
    }

    it('is stopped, and said to be so once', async () => {
      // The first answer has none before it that it could be the same as.
      await pollTimes(3)
      await expectToGoOn()
      // aria2 can still name it as running while it is being taken out.
      await pollTimes(3)
      await expectToBeOver()
      await poll()
      expect(allOf('failed')).toHaveLength(1)
      const takenOut = wire.calls.filter(({ method }) => method === 'aria2.forceRemove')
      expect(takenOut.map(({ params }) => params)).toEqual([[id]])
    })

    it('is not stopped for the time in which the PC sleeps', async () => {
      await pollTimes(3)
      // The PC sleeps: there are no polls. aria2's own limit would go on counting.
      await pause(4500)
      await expectToGoOn()
      await poll()
      await expectToBeOver()
    })

    it('begins to count anew with a byte', async () => {
      await pollTimes(3)
      await pollTimes(3, { completedLength: '1' })
      await expectToGoOn()
      await poll({ completedLength: '1' })
      await expectToBeOver()
    })

    it('begins to count anew when something is on its way', async () => {
      await pollTimes(3)
      await poll({ downloadSpeed: '1' })
      await pollTimes(2)
      await expectToGoOn()
      await poll()
      await expectToBeOver()
    })

    it.each(['verifiedLength', 'verifyIntegrityPending'])(
      'does not count while it is checked, and begins anew then: %s',
      async (key) => {
        await pollTimes(3)
        await pollTimes(5, { [key]: '0' })
        await pollTimes(3)
        await expectToGoOn()
        await poll()
        await expectToBeOver()
      }
    )

    it('does not count while it is paused, and begins anew then', async () => {
      await pollTimes(3)
      await engine.pause(id)
      // aria2 does not name it any more.
      wire.before = undefined
      vi.advanceTimersByTime(1000)
      await engine.resume(id)
      await pollTimes(3)
      await expectToGoOn()
      await poll()
      await expectToBeOver()
    })

    it('is not taken out when it has just been paused', async () => {
      await pollTimes(3)
      const paused = engine.pause(id)
      // aria2 can still name it as running, with the poll that would be one too many.
      await poll()
      await paused
      await engine.resume(id)
      await pollTimes(3)
      await expectToGoOn()
      expect(wire.calls.map(({ method }) => method)).not.toContain('aria2.forceRemove')
    })

    describe('while a speed limit is on', () => {
      beforeEach(async () => {
        await engine.setSpeedLimit(50000)
      })

      // Without a peer too: aria2 calls nobody for it in the meantime.
      it.each(['0', '1'])(
        'does not count while the others use the limit up, and begins anew then: %s peers',
        async (connections) => {
          await pollTimes(3)
          await pollTimes(5, { connections }, [30000, 10000])
          await pollTimes(3)
          await expectToGoOn()
          await poll()
          await expectToBeOver()
        }
      )

      it.each([
        ['the others leave enough of the limit', [30000, 9000]],
        ['there is no other download', []]
      ])('counts when %s', async (_, others) => {
        await pollTimes(3, {}, others)
        await expectToGoOn()
        await poll({}, others)
        await expectToBeOver()
      })

      it('counts beside a fast download once the limit is off', async () => {
        await engine.setSpeedLimit(null)
        await pollTimes(4, {}, [50000])
        await expectToBeOver()
      })
    })
  })

  it('goes on beside a download that takes the whole of a low speed limit', async () => {
    await engine.dispose()
    await launch({ stopAfterPolls: 6 })
    await tracker.stop()
    tracker = await startTracker({ onlyTheAppCalls: true })
    const [made] = await share(FILM)
    const server = await startRangeServer({ '/big.zip': { body: randomBytes(3000000) } })
    stops.push(server.close)
    await engine.setSpeedLimit(20 * 1024)
    const first = await engine.start({
      ...film(made),
      url: server.url('/big.zip'),
      fileName: 'big.zip',
      torrent: undefined
    })
    await eventOf('progress', first)
    const id = await engine.start(film(made))
    // aria2 knows who has it, and does not call while the limit is used up.
    const heard = (): EventOf<'progress'>[] => allOf('progress').filter((e) => e.jobId === id)
    await vi.waitFor(() => expect(heard().length).toBeGreaterThan(10), PATIENCE)
    expect(allOf('failed')).toEqual([])
    expect(heard().filter((e) => e.doneBytes > 0 || e.connections > 0)).toEqual([])
    // With the other one gone the limit is the torrent's.
    await engine.cancel(first)
    await engine.setSpeedLimit(null)
    expect((await eventOf('done', id)).doneBytes).toBe(FILM.files.length)
  })

  it('says the same when a server the torrent names does not have the file either', async () => {
    const server = await startRangeServer({})
    stops.push(server.close)
    await engine.dispose()
    await launch({ stopAfterPolls: 3 })
    const made = makeTorrent(FILM.name, FILM.files, {
      top: { 'url-list': [server.url('/theirs.mkv')] }
    })
    const id = await engine.start(film(made))
    // That server says: not found. It is no refusal: others who have the file may turn up.
    expect(await eventOf('failed', id)).toEqual({
      type: 'failed',
      jobId: id,
      reason: NOBODY_SHARES
    })
    expect(server.requests('/theirs.mkv').length).toBeGreaterThan(0)
  })

  it("says so when the torrent's file is gone", async () => {
    const made = makeTorrent(FILM.name, FILM.files)
    const refusal = await errorOf(
      engine.start(film(made, { file: path.join(root, 'gone.torrent') }))
    )
    expect(refusal).toBeInstanceOf(JobRefused)
    expect(refusal.message).toBe(
      "This torrent's file is missing. Add the torrent again, then retry this download."
    )
  })

  it("waits when another program holds the torrent's file for a moment", async () => {
    const [made] = await share(FILM)
    const job = film(made)
    const held = await holdFile(job.torrent!.file)
    const started = engine.start(job)
    started.catch(() => {})
    await pause(150)
    await held.close()
    await eventOf('done', await started)
  })

  it("does not call the torrent's file missing when another program keeps holding it", async () => {
    const job = film(makeTorrent(FILM.name, FILM.files))
    const held = await holdFile(job.torrent!.file)
    const refusal = await errorOf(engine.start(job))
    await held.close()
    expect(refusal).toBeInstanceOf(JobRefused)
    expect(refusal.message).toBe('Could not read the torrent file')
  })

  it('waits when another program holds the file a search has found', async () => {
    const made = makeTorrent(FILM.name, FILM.files)
    const search = engine.fetchTorrent(linkFor(made.hash)).torrent
    search.catch(() => {})
    // aria2 saves nothing over a file that is there: the engine finds this one.
    const file = path.join(await searchFolder(), `${made.hash}.torrent`)
    writeFileSync(file, made.bytes)
    const held = await holdFile(file)
    const gid = await runningSearch()
    await share(FILM)
    await vi.waitFor(
      async () =>
        expect(await ask('aria2.tellStatus', gid, ['status'])).toEqual({ status: 'complete' }),
      PATIENCE
    )
    await pause(150)
    await held.close()
    expect(hashOf(await search)).toBe(made.hash)
    expect(readdirSync(incoming)).toEqual([])
  })

  it('fetches the torrent file a magnet link names', async () => {
    const [made] = await share(HARBOUR)
    const torrent = await engine.fetchTorrent(linkFor(made.hash)).torrent
    expect(hashOf(torrent)).toBe(made.hash)
    expect(readdirSync(incoming)).toEqual([])
    expect(events.filter((e) => 'jobId' in e)).toEqual([])
    expect(readdirSync(downloads)).toEqual([])
  })

  it('keeps two searches apart, and touches no folder it did not make', async () => {
    const left = path.join(incoming, '1', 'left.torrent')
    mkdirSync(path.dirname(left), { recursive: true })
    writeFileSync(left, 'of an earlier run')
    const made = await share(HARBOUR, FILM)
    const found = await Promise.all(
      made.map(({ hash }) => engine.fetchTorrent(linkFor(hash)).torrent)
    )
    expect(found.map(hashOf)).toEqual(made.map(({ hash }) => hash))
    expect(filesIn(incoming)).toEqual(['1\\left.torrent'])
  })

  it('ends a search when told to', async () => {
    const search = engine.fetchTorrent(linkFor(NOBODY))
    expect(engine.has(await runningSearch())).toBe(false)
    search.cancel()
    await expect(search.torrent).rejects.toThrow('Stopped looking')
    expect(readdirSync(incoming)).toEqual([])
    expect(await ask('aria2.tellActive', ['gid'])).toEqual([])
    // Told again, or told late, it does nothing.
    search.cancel()
    expect(events.filter((e) => 'jobId' in e)).toEqual([])
  })

  it('ends a search that is told to stop before aria2 has heard of it', async () => {
    const search = engine.fetchTorrent(linkFor(NOBODY))
    search.cancel()
    await expect(search.torrent).rejects.toThrow('Stopped looking')
    // Heard of it, aria2 would ask the link's trackers at once.
    expect(wire.calls.map(({ method }) => method)).not.toContain('aria2.addUri')
    expect(readdirSync(incoming)).toEqual([])
  })

  it('ends a search when aria2 ends', async () => {
    const search = engine.fetchTorrent(linkFor(NOBODY))
    const ended = expect(search.torrent).rejects.toThrow(NOT_RUNNING)
    await searchFolder()
    process.kill(engine.pid()!)
    await ended
    expect(readdirSync(incoming)).toEqual([])
    await eventOf('restarted')
  })

  it('ends a search when the engine is disposed of, and leaves no folder of it behind', async () => {
    const search = engine.fetchTorrent(linkFor(NOBODY))
    const ended = expect(search.torrent).rejects.toThrow(NOT_RUNNING)
    await searchFolder()
    await engine.dispose()
    expect(readdirSync(incoming)).toEqual([])
    await ended
  })

  it('says a link that aria2 cannot use cannot be used', async () => {
    await expect(engine.fetchTorrent('magnet:?dn=x').torrent).rejects.toThrow(
      'This magnet link cannot be used'
    )
    expect(readdirSync(incoming)).toEqual([])
  })

  it('says so of a search that ends in aria2 without a torrent', async () => {
    const ended = expect(engine.fetchTorrent(linkFor(NOBODY)).torrent).rejects.toThrow(
      'This magnet link cannot be used'
    )
    await ask('aria2.forceRemove', await runningSearch())
    await ended
    expect(readdirSync(incoming)).toEqual([])
  })

  it('does not read a torrent file that is too big', async () => {
    const { hash } = makeTorrent(FILM.name, FILM.files)
    // Of a file that was read after all, only the size: Vitest would print all of it.
    const search = engine.fetchTorrent(linkFor(hash)).torrent.then((torrent) => torrent.length)
    const ended = expect(search).rejects.toThrow(
      'This torrent file is too big for this app (16 MB at most)'
    )
    // aria2 saves nothing over a file that is there: the engine finds this one.
    const file = path.join(await searchFolder(), `${hash}.torrent`)
    writeFileSync(file, '')
    await truncate(file, 16777217)
    await share(FILM)
    await ended
    expect(readdirSync(incoming)).toEqual([])
  })

  it('looks for nothing without a set-up', async () => {
    await engine.dispose()
    engine = createAria2Engine(ARIA2)
    await engine.init()
    // This aria2 is not kept on this computer: a link must not reach it.
    wire.before = (method) =>
      method === 'aria2.addUri' ? Promise.reject(new Error('it was asked')) : undefined
    await expect(engine.fetchTorrent(linkFor(NOBODY)).torrent).rejects.toThrow(NOT_RUNNING)
    expect(wire.calls.map(({ method }) => method)).not.toContain('aria2.addUri')
  })

  it('listens for nobody until a torrent comes, and then on this computer only', async () => {
    const pid = engine.pid()!
    expect(await listeningOn(pid)).toEqual([`127.0.0.1:${endpoint.port}`])
    const made = makeTorrent(FILM.name, FILM.files, { announce: tracker.announce })
    await engine.start(film(made))
    const all = await vi.waitFor(async () => {
      const now = await listeningOn(pid)
      expect(now.length).toBeGreaterThan(1)
      return now
    }, PATIENCE)
    for (const address of all) expect(address).toMatch(/^127\.0\.0\.1:/)
  })
})

it('looks for nothing before it has started', async () => {
  const folder = mkdtempSync(path.join(tmpdir(), 'dm-torrent-'))
  try {
    const engine = createAria2Engine('C:\\nope\\aria2c.exe', {
      torrents: { folder, onlyThisComputer: true }
    })
    const link = `magnet:?xt=urn:btih:${NOBODY}`
    await expect(engine.fetchTorrent(link).torrent).rejects.toThrow(NOT_RUNNING)
    await engine.init()
    await expect(engine.fetchTorrent(link).torrent).rejects.toThrow(NOT_RUNNING)
    expect(readdirSync(folder)).toEqual([])
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
})

describe('what aria2 keeps to carry on with a torrent', () => {
  const engine = createAria2Engine('C:\\nope\\aria2c.exe')
  /** It ends in zeros, as what is missing of a head that was cut off may look. */
  const torrentHash = `${'ab'.repeat(19)}00`
  /** The head of a control file of this torrent, as aria2 writes it. */
  const OURS = headOf(torrentHash)
  const ANOTHER = headOf(NOBODY)
  /** That of a plain download: no hash, then the length of its pieces, and more. */
  const PLAIN = Buffer.from(`0001${'0'.repeat(16)}${'00100000'.repeat(9)}`, 'hex')
  let folder: string

  beforeEach(() => {
    folder = mkdtempSync(path.join(tmpdir(), 'dm-torrent-'))
  })

  afterEach(() => rm(folder, { recursive: true, force: true }))

  function headOf(hash: string): Buffer {
    return Buffer.from(`00010000000100000014${hash}${'0'.repeat(40)}`, 'hex')
  }

  function put(names: string[], content: string | Buffer = 'x'): void {
    for (const name of names) {
      mkdirSync(path.dirname(path.join(folder, name)), { recursive: true })
      writeFileSync(path.join(folder, name), content)
    }
  }

  it.each([
    ['nothing at all', [], false],
    ['a control file beside it', ['Harbour.aria2'], true],
    ["a control file of the torrent's own name in it", ['Harbour\\Harbour.aria2'], true],
    ['a control file of another name in it', ['Harbour\\Theirs, before.aria2'], true],
    ['its files alone', ['Harbour\\film.mkv', 'Harbour\\aria2'], false],
    ['a file with such an ending further down', ['Harbour\\sub\\film.aria2'], false],
    ['a folder with such an ending', ['Harbour\\film.aria2\\a.txt'], false],
    ['a control file of another download', ['Harbour 2.aria2', 'Harbour 2\\Harbour.aria2'], false]
  ])('finds it with %s: %j %s', (_, names, found) => {
    put(names)
    expect(engine.hasLeftovers({ folder, fileName: 'Harbour', torrentHash })).toBe(found)
  })

  it.each([
    ['of a plain download', PLAIN, false],
    ['of another torrent', ANOTHER, false],
    ['that cannot be told', OURS.subarray(0, 29), false],
    // The torrent has a file of its own name.
    ['of the torrent itself', OURS, true]
  ])('knows a control file beside its file, one %s', async (_, content, own) => {
    put(['Harbour\\Film.mkv'])
    put(['Harbour\\film.mkv.aria2'], content)
    const file = { folder, fileName: 'Harbour', torrentHash }
    expect(engine.hasLeftovers(file)).toBe(own)
    await engine.discard(file)
    const left = own ? [] : ['Harbour\\film.mkv.aria2']
    expect(filesIn(folder)).toEqual(['Harbour\\Film.mkv', ...left])
  })

  it.each([undefined, null])('looks into no folder for a plain download: %s', async (noTorrent) => {
    const file = { folder, fileName: 'Harbour', torrentHash: noTorrent }
    put(['Harbour\\Harbour.aria2'], OURS)
    expect(engine.hasLeftovers(file)).toBe(false)
    put(['Harbour.aria2'], PLAIN)
    expect(engine.hasLeftovers(file)).toBe(true)
    await engine.discard(file)
    expect(filesIn(folder)).toEqual(['Harbour\\Harbour.aria2'])
  })

  it('waits when another program holds a control file for a moment', async () => {
    put(['Harbour\\Harbour.aria2', 'Harbour\\film.mkv'])
    const held = await holdFile(path.join(folder, 'Harbour\\Harbour.aria2'))
    const discarded = engine.discard({ folder, fileName: 'Harbour', torrentHash })
    discarded.catch(() => {})
    await pause(150)
    await held.close()
    await discarded
    expect(filesIn(folder)).toEqual(['Harbour\\film.mkv'])
  })

  it('takes its control files away, and never a folder or another file', async () => {
    const others = [
      'Harbour 2.aria2',
      'Harbour\\Harbour.aria2__temp',
      'Harbour\\film.aria2\\a.txt',
      'Harbour\\film.mkv',
      'Harbour\\sub\\film.aria2'
    ]
    put(['Harbour.aria2', 'Harbour\\Harbour.aria2', 'Harbour\\x.aria2', ...others])
    await engine.discard({ folder, fileName: 'Harbour', torrentHash })
    expect(filesIn(folder)).toEqual(others.toSorted())
    expect(engine.hasLeftovers({ folder, fileName: 'Harbour', torrentHash })).toBe(false)
  })

  it('leaves the folder of a torrent when nothing else is in it', async () => {
    put(['Harbour\\Harbour.aria2'])
    await engine.discard({ folder, fileName: 'Harbour', torrentHash })
    expect(readdirSync(folder, { recursive: true })).toEqual(['Harbour'])
    await engine.discard({ folder, fileName: 'Not there', torrentHash })
  })
})
