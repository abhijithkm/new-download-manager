import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createAria2Engine } from '../../src/main/engine/aria2/engine'
import type { Engine, EngineEvent, JobDetails } from '../../src/main/engine/engine'
import { startRangeServer, type RangeServer } from '../helpers/range-server'
import { makeTorrent } from '../helpers/torrent'
import { ARIA2, PATIENCE, startSeeder, startTracker, type Seeder } from './torrent-lab'

const PIECE = 65536
const FILES = [
  { parts: ['film.mkv'], data: randomBytes(3000000) },
  { parts: ['readme.txt'], data: randomBytes(900) }
]
const SIZE = 3000900
const WEB_SIZE = 12 * 1024 * 1024
/** aria2 looks through this for a good part of a second. */
const CHECKED_SIZE = 256 * 1024 * 1024

/** The bytes the pieces hold that are there. */
function bytesIn({ pieces }: JobDetails): number {
  if (!pieces) return 0
  let sum = 0
  for (let n = 0; n < pieces.count; n++) {
    if (((pieces.bits[n >> 3] >> (7 - (n & 7))) & 1) === 0) continue
    sum += Math.min(pieces.bytes, SIZE - n * pieces.bytes)
  }
  return sum
}

describe.skipIf(!existsSync(ARIA2))('the details of a job', () => {
  let folder: string
  let engine: Engine
  let tracker: Awaited<ReturnType<typeof startTracker>>
  let seeders: Seeder[] = []
  let server: RangeServer
  const progress: Extract<EngineEvent, { type: 'progress' }>[] = []

  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), 'dm-details-'))
    tracker = await startTracker()
    const shared = { name: 'Harbour', files: FILES, limit: '120K' }
    seeders = await Promise.all([1, 2, 3].map(() => startSeeder(tracker, [shared])))
    server = await startRangeServer({
      '/disk.iso': { body: Buffer.alloc(WEB_SIZE, 7), throttleBps: 2000000 }
    })
    engine = createAria2Engine(ARIA2, {
      torrents: { folder: join(folder, 'torrents'), onlyThisComputer: true }
    })
    engine.on((e) => void (e.type === 'progress' && progress.push(e)))
    await engine.init()
  })

  afterAll(async () => {
    await engine?.dispose()
    await Promise.all([...seeders.map((seeder) => seeder.stop()), server?.close(), tracker?.stop()])
    await rm(folder, { recursive: true, force: true, maxRetries: 5 })
  })

  async function startTorrent(): Promise<string> {
    const { bytes, hash } = seeders[0].torrents[0]
    const file = join(folder, 'harbour.torrent')
    await writeFile(file, bytes)
    const root = join(folder, 'Harbour')
    await mkdir(root, { recursive: true })
    return engine.start({
      url: '',
      folder,
      fileName: 'Harbour',
      connections: 8,
      headers: {},
      continuePartial: false,
      videoFormat: null,
      torrent: {
        file,
        hash,
        single: false,
        select: '1-2',
        places: [join(root, 'film.mkv'), join(root, 'readme.txt')],
        bytes: SIZE
      }
    })
  }

  it('of a torrent: its peers, what they have and give, and its pieces', async () => {
    const job = await startTorrent()
    const details = await vi.waitFor(async () => {
      const now = await engine.details(job)
      expect(now?.peers).toHaveLength(3)
      expect(now?.peers?.some((peer) => peer.downBps > 0)).toBe(true)
      expect(bytesIn(now!)).toBeGreaterThan(0)
      return now!
    }, PATIENCE)
    for (const peer of details.peers!) {
      expect(peer).toEqual({
        address: '127.0.0.1',
        program: 'aria2 1.37.0',
        has: 100,
        downBps: expect.any(Number),
        upBps: 0
      })
    }
    expect(details.pieces).toMatchObject({ count: Math.ceil(SIZE / PIECE), bytes: PIECE })
    expect(details.sent).toEqual({ bytes: 0, bps: 0 })
    expect(details.servers).toBeNull()

    // The list counts the same peers. aria2's own number has attempts to connect in it: 6 here.
    await vi.waitFor(() => {
      expect(progress.filter((e) => e.jobId === job).at(-1)?.connections).toBe(3)
    }, PATIENCE)
    expect(Math.max(...progress.map((e) => (e.jobId === job ? e.connections : 0)))).toBe(3)

    await engine.pause(job)
    await vi.waitFor(async () => {
      const paused = await engine.details(job)
      expect(paused?.peers).toEqual([])
      expect(bytesIn(paused!)).toBeGreaterThanOrEqual(bytesIn(details))
    }, PATIENCE)
    await engine.cancel(job)
    expect(await engine.details(job)).toBeNull()
  })

  it('of a torrent that is being checked: that it is, and not that nothing is there', async () => {
    const data = Buffer.alloc(CHECKED_SIZE)
    const { bytes, hash } = makeTorrent('Big', [{ parts: ['zeros.bin'], data }], {
      announce: tracker.announce
    })
    const file = join(folder, 'big.torrent')
    const root = join(folder, 'Big')
    await mkdir(root)
    await Promise.all([writeFile(file, bytes), writeFile(join(root, 'zeros.bin'), data)])
    const ended = new Promise((resolve) => engine.on((e) => e.type === 'done' && resolve(e)))
    const job = await engine.start({
      url: '',
      folder,
      fileName: 'Big',
      connections: 8,
      headers: {},
      // All of it is there, and nothing beside it says so: aria2 has to look through it.
      continuePartial: true,
      videoFormat: null,
      torrent: {
        file,
        hash,
        single: false,
        select: '1-1',
        places: [join(root, 'zeros.bin')],
        bytes: CHECKED_SIZE
      }
    })
    const answers: JobDetails[] = []
    for (let now = await engine.details(job); now; now = await engine.details(job)) {
      answers.push(now)
    }
    expect(await ended).toMatchObject({ jobId: job })
    const checking = answers.filter((now) => now.checking)
    expect(checking.length).toBeGreaterThan(0)
    expect(checking.every((now) => now.pieces === null)).toBe(true)
    // Not once was it said that not a piece is there.
    const empty = answers.filter((now) => now.pieces?.bits.every((bits) => bits === 0))
    expect(empty).toHaveLength(0)
  })

  it('of a web download: its server with every connection, and nothing of an address', async () => {
    const job = await engine.start({
      url: server.url('/disk.iso?key=hidden'),
      folder,
      fileName: 'disk.iso',
      connections: 4,
      headers: {},
      continuePartial: false,
      videoFormat: null
    })
    const details = await vi.waitFor(async () => {
      const now = await engine.details(job)
      expect(now?.servers?.[0]?.connections).toBe(4)
      expect(now?.servers?.[0]?.speedBps).toBeGreaterThan(0)
      return now!
    }, PATIENCE)
    expect(details.servers).toEqual([
      { host: '127.0.0.1', connections: 4, speedBps: expect.any(Number) }
    ])
    expect(JSON.stringify(details)).not.toContain('hidden')
    expect(details.pieces).toMatchObject({ count: 12, bytes: 1024 * 1024 })
    expect(details.peers).toBeNull()
    expect(details.sent).toBeNull()

    await engine.pause(job)
    await vi.waitFor(async () => expect((await engine.details(job))?.servers).toEqual([]), PATIENCE)
    await engine.cancel(job)
  })

  it('of a job it does not know: nothing', async () => {
    expect(await engine.details('0123456789abcdef')).toBeNull()
  })
})
