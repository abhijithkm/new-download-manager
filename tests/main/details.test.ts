import type { Mock } from 'vitest'
import { createDetails, type TorrentPart } from '../../src/main/downloads/details'
import type { JobDetails } from '../../src/main/engine/engine'
import type { DownloadDetails, DownloadRow, PeerDetails } from '../../src/shared/types'
import { createFakeEngine, type FakeEngine } from '../helpers/fake-engine'
import { row } from '../helpers/row'

const HASH = 'c12fe1c06bba254a9dc9f519b335aa7c1367a88a'

/** Pieces of 100 bytes, of which these are there: "1101". */
function pieces(which: string): NonNullable<JobDetails['pieces']> {
  const bits = new Uint8Array(Math.ceil(which.length / 8))
  for (const [n, there] of [...which].entries()) {
    if (there === '1') bits[n >> 3] |= 128 >> (n & 7)
  }
  return { bits, count: which.length, bytes: 100 }
}

function told(over: Partial<JobDetails> = {}): JobDetails {
  return { checking: false, pieces: null, sent: null, peers: null, servers: null, ...over }
}

let engine: FakeEngine
let videos: FakeEngine
let rows: DownloadRow[]
let contents: Mock<(row: DownloadRow) => Promise<TorrentPart[]>>
let details: (id: number) => Promise<DownloadDetails | null>

/** A torrent that runs as a job the engine tells this about. */
async function torrent(now: Partial<JobDetails>, over: Partial<DownloadRow> = {}): Promise<void> {
  const jobId = await engine.start({} as never)
  engine.told.set(jobId, told(now))
  const own = { torrentHash: HASH, torrentFiles: '1-3', status: 'running' } as const
  rows.push(row({ ...own, engineJobId: jobId, ...over }))
}

beforeEach(() => {
  engine = createFakeEngine()
  videos = createFakeEngine('ytdlp')
  rows = []
  contents = vi.fn(async () => [])
  details = createDetails({ rows: () => rows, engines: [engine, videos], contents })
})

it('has nothing to say of a row that is not there', async () => {
  expect(await details(1)).toBeNull()
})

it('has nothing but the empty answer for a download without a job', async () => {
  rows.push(row())
  const nothing = { pieces: null, sent: null, files: null, peers: null, servers: null }
  const empty = { checking: false, ...nothing }
  expect(await details(1)).toEqual(empty)
  expect(contents).not.toHaveBeenCalled()
})

it('passes on what is told of the servers, and of what was sent', async () => {
  const servers = [{ host: 'files.example', connections: 8, speedBps: 5000 }]
  await torrent({ servers, sent: { bytes: 70, bps: 7 } })
  expect(await details(1)).toMatchObject({ servers, sent: { bytes: 70, bps: 7 } })
})

it('tells of one that is being checked, and counts nothing of its files then', async () => {
  contents.mockResolvedValue([{ path: 'a.txt', bytes: 150, start: 0 }])
  await torrent({ checking: true })
  expect(await details(1)).toMatchObject({
    checking: true,
    pieces: null,
    files: [{ path: 'a.txt', bytes: 150, doneBytes: null }]
  })
})

describe('the files of a torrent', () => {
  it('have what is there of each, also where two share a piece', async () => {
    contents.mockResolvedValue([
      { path: 'a.txt', bytes: 150, start: 0 },
      { path: 'sub/b.txt', bytes: 200, start: 150 },
      // Behind a filler: it begins with a piece of its own.
      { path: 'c.txt', bytes: 30, start: 400 }
    ])
    await torrent({ pieces: pieces('01001') })
    expect((await details(1))?.files).toEqual([
      { path: 'a.txt', bytes: 150, doneBytes: 50 },
      { path: 'sub/b.txt', bytes: 200, doneBytes: 50 },
      { path: 'c.txt', bytes: 30, doneBytes: 30 }
    ])
  })

  it('count an empty file as there', async () => {
    contents.mockResolvedValue([{ path: 'empty', bytes: 0, start: 100 }])
    await torrent({ pieces: pieces('00') })
    expect((await details(1))?.files).toEqual([{ path: 'empty', bytes: 0, doneBytes: 0 }])
  })

  it('are all whole once the torrent is done', async () => {
    contents.mockResolvedValue([{ path: 'a.txt', bytes: 150, start: 0 }])
    rows.push(row({ torrentHash: HASH, torrentFiles: '1', status: 'done' }))
    expect((await details(1))?.files).toEqual([{ path: 'a.txt', bytes: 150, doneBytes: 150 }])
  })

  it('have no count while there is no job to ask', async () => {
    contents.mockResolvedValue([{ path: 'a.txt', bytes: 150, start: 0 }])
    rows.push(row({ torrentHash: HASH, torrentFiles: '1', status: 'paused' }))
    expect((await details(1))?.files).toEqual([{ path: 'a.txt', bytes: 150, doneBytes: null }])
  })

  it('are read once for many looks, and again for another torrent or choice', async () => {
    contents.mockImplementation(async (of) => [{ path: of.torrentFiles!, bytes: 1, start: 0 }])
    await torrent({ pieces: pieces('1') })
    for (let look = 0; look < 3; look++) await details(1)
    expect(contents).toHaveBeenCalledTimes(1)
    rows[0].torrentFiles = '2'
    expect((await details(1))?.files?.[0].path).toBe('2')
    rows[0].torrentHash = 'd'.repeat(40)
    await details(1)
    expect(contents).toHaveBeenCalledTimes(3)
  })

  it('are missing when the torrent file is, and looked for again', async () => {
    contents.mockRejectedValueOnce(new Error('gone'))
    contents.mockResolvedValue([{ path: 'a.txt', bytes: 1, start: 0 }])
    const peers: PeerDetails[] = []
    await torrent({ pieces: pieces('1'), peers })
    expect(await details(1)).toMatchObject({ files: null, peers })
    expect((await details(1))?.files).toHaveLength(1)
  })
})

describe('the map of the pieces', () => {
  it('has a square for each piece while there are few', async () => {
    await torrent({ pieces: pieces('10110') })
    expect((await details(1))?.pieces).toEqual({
      have: 3,
      total: 5,
      bytes: 100,
      map: [100, 0, 100, 100, 0]
    })
  })

  it('has 528 squares at most, each as full as its pieces', async () => {
    await torrent({ pieces: pieces('1'.repeat(1000) + '0'.repeat(1112)) })
    const { map, have, total } = (await details(1))!.pieces!
    expect({ have, total, squares: map.length }).toEqual({ have: 1000, total: 2112, squares: 528 })
    expect(map.slice(0, 250)).toEqual(Array(250).fill(100))
    expect(map.slice(250)).toEqual(Array(278).fill(0))
  })

  it('leaves out no piece where they do not come out even', async () => {
    await torrent({ pieces: pieces(`${'0'.repeat(528)}1`) })
    const { map } = (await details(1))!.pieces!
    expect(map).toHaveLength(528)
    expect(map.at(-1)).toBe(50)
    expect(map.slice(0, -1).every((full) => full === 0)).toBe(true)
  })

  it('is empty in no square that has something, and full in none that lacks something', async () => {
    const one = `1${'0'.repeat(999)}`
    const all = `0${'1'.repeat(999)}`
    await torrent({ pieces: pieces((one + all).repeat(264)) })
    const { map } = (await details(1))!.pieces!
    expect(map[0]).toBeGreaterThan(0)
    expect(map[1]).toBeLessThan(100)
  })
})

it('names the peers that give most first', async () => {
  const peer = (address: string, downBps: number, has: number): PeerDetails => ({
    address,
    program: null,
    has,
    downBps,
    upBps: 0
  })
  const peers = [peer('c', 0, 10), peer('b', 0, 90), peer('a', 5, 50), peer('d', 900, 1)]
  await torrent({ peers })
  expect((await details(1))?.peers?.map((one) => one.address)).toEqual(['d', 'a', 'b', 'c'])
})

it('is quick also for the biggest torrent there can be', async () => {
  const files = Array.from({ length: 5000 }, (_, n) => ({
    path: `folder/${n}`,
    bytes: 16000,
    start: n * 16000
  }))
  contents.mockResolvedValue(files)
  await torrent({ pieces: pieces('10'.repeat(400000)) })
  await details(1)
  const took: number[] = []
  for (let look = 0; look < 5; look++) {
    const from = performance.now()
    await details(1)
    took.push(performance.now() - from)
  }
  // Measured: 3 ms. A busy computer gets its time from the best of five.
  expect(Math.min(...took)).toBeLessThan(50)
})
