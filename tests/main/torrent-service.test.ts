import { existsSync } from 'node:fs'
import {
  mkdir,
  mkdtemp,
  open,
  readdir,
  readFile,
  rm,
  truncate,
  writeFile,
  type FileHandle
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { win32 as path } from 'node:path'
import type { TorrentSearch } from '../../src/main/engine/aria2/engine'
import type { TorrentRow } from '../../src/main/downloads/manager'
import { freePlace } from '../../src/main/downloads/torrent-rows'
import type { fetchSmall, ProbeResult } from '../../src/main/net/probe'
import { isPublic } from '../../src/main/torrent/addresses'
import { placesOf } from '../../src/main/torrent/layout'
import { magnetFor, magnetToAsk, readTorrent, writeTorrent } from '../../src/main/torrent/meta'
import {
  createTorrentService,
  type TorrentLook,
  type TorrentService
} from '../../src/main/torrent/service'
import { holdFile } from '../helpers/held'
import { makeTorrent, type MadeTorrent } from '../helpers/torrent'
import { pause, until } from '../helpers/wait'

const MINUTE = 60_000
const BIGGEST = 16777216
const PUBLIC_TRACKER = 'udp://tracker.example:6969/announce'
const HOME_TRACKER = 'http://192.168.1.1/a'

const CHOOSE = { ok: false, message: 'Choose at least one file' }
const OUT_OF_DATE = { ok: false, message: 'That list is out of date. Add the torrent again.' }
const STOPPED = { ok: false, message: 'Stopped looking' }
const BAD_LINK = { ok: false, message: 'This magnet link cannot be used' }
const NOBODY = {
  ok: false,
  message: 'Nobody who has this torrent could be found. Try again later.'
}
const UNREADABLE = { ok: false, message: 'Could not read the torrent file' }
const NOT_SAVED = { ok: false, message: 'Could not save the torrent file' }
const REFUSED = { ok: false, message: 'This torrent cannot be downloaded' }
const FILE_GONE = "This torrent's file is missing. Add the torrent again, then retry this download."

/** Three files, the second of them a filler. */
const HARBOUR = makeTorrent(
  'Harbour',
  [
    { parts: ['readme.txt'], data: Buffer.alloc(1000) },
    { parts: ['.pad', '64536'], data: Buffer.alloc(64536) },
    { parts: ['sub', 'film.mkv'], data: Buffer.alloc(70000) }
  ],
  { top: { 'announce-list': [[HOME_TRACKER, PUBLIC_TRACKER]] } }
)
const HARBOUR_FILES = [
  { n: 1, path: 'readme.txt', bytes: 1000 },
  { n: 3, path: 'sub/film.mkv', bytes: 70000 }
]
const LINK = magnetFor(HARBOUR.hash, 'Harbour')
/** Another one, of a single file. */
const PIER = makeTorrent('pier.mkv', Buffer.alloc(500))
/** A character that takes the place of two. */
const FILM = '\u{1F3AC}'
/** Names without end, of which two differ only at the very end. */
const ENDLESS = makeTorrent(
  't'.repeat(100_000),
  [1, 2].map((n) => ({
    parts: ['d'.repeat(100_000), `${'n'.repeat(100_000)}${n}.mkv`],
    data: Buffer.alloc(n * 1000)
  }))
)
const ENDLESS_OFFER = {
  name: 't'.repeat(300),
  files: [1, 2].map((n) => ({ n, path: `${'n'.repeat(296)}.mkv`, bytes: n * 1000 }))
}

/** What the app keeps of a torrent. */
function keptBytes(torrent: MadeTorrent): Buffer {
  return writeTorrent(readTorrent(torrent.bytes), isPublic)
}

/** Torrents that hold nothing anybody could want. */
const ONLY_FILLERS: [what: string, torrent: MadeTorrent][] = [
  [
    'two fillers',
    makeTorrent('Fillers', [
      { parts: ['.pad', '10'], data: Buffer.alloc(10) },
      { parts: ['.pad', '20'], data: Buffer.alloc(20) }
    ])
  ],
  ['a filler alone', makeTorrent('filler', Buffer.alloc(10), { info: { attr: 'p' } })]
]

/** A search that goes on until the test ends it. */
interface FakeSearch {
  link: string
  resolve(bytes: Buffer): void
  reject(err: Error): void
  cancelled: boolean
}

interface Rig {
  service: TorrentService
  searches: FakeSearch[]
  fetch: ReturnType<typeof vi.fn<typeof fetchSmall>>
  /** Moves the clock on. */
  later(ms: number): void
}

let base: string
let folder: string
const holds: FileHandle[] = []

beforeEach(async () => {
  base = await mkdtemp(path.join(tmpdir(), 'dm-torrents-'))
  folder = path.join(base, 'torrents')
})

afterEach(async () => {
  for (const held of holds.splice(0)) await held.close()
  await rm(base, { recursive: true, force: true })
})

function rig(lookMs?: number): Rig {
  let at = Date.parse('2026-12-26T10:00:00.000Z')
  const searches: FakeSearch[] = []
  const fetch = vi.fn<typeof fetchSmall>(async () => null)
  const service = createTorrentService({
    folder,
    lookUp(link): TorrentSearch {
      const { promise, resolve, reject } = Promise.withResolvers<Buffer>()
      const search: FakeSearch = { link, resolve, reject, cancelled: false }
      searches.push(search)
      return {
        torrent: promise,
        cancel() {
          search.cancelled = true
          // As the engine does it. What it says is not always why the service stopped it.
          reject(new Error('Stopped looking'))
        }
      }
    },
    fetch,
    keep: isPublic,
    now: () => new Date(at),
    ...(lookMs !== undefined && { lookMs })
  })
  return {
    service,
    searches,
    fetch,
    later(ms) {
      at += ms
    }
  }
}

function keptPath(hash: string): string {
  return path.join(folder, `${hash}.torrent`)
}

/** Puts a file where the service keeps the one of this torrent. */
async function putKept(hash: string, bytes: Buffer | string): Promise<void> {
  await mkdir(folder, { recursive: true })
  await writeFile(keptPath(hash), bytes)
}

/** Holds the kept file until the handle is closed, at the end of the test at the latest. */
async function hold(hash: string): Promise<FileHandle> {
  const held = await holdFile(keptPath(hash))
  holds.push(held)
  return held
}

/** A file somewhere on this computer. */
async function onDisk(bytes: Buffer | string, name = 'some.torrent'): Promise<string> {
  const file = path.join(base, name)
  await writeFile(file, bytes)
  return file
}

/** The number of the offer in an answer. */
function idOf(look: TorrentLook | null): number {
  if (!look?.ok) throw new Error(`no offer: ${look?.message}`)
  return look.offer.id
}

async function offered(service: TorrentService, torrent = HARBOUR): Promise<number> {
  return idOf(await service.fromFile(await onDisk(torrent.bytes)))
}

describe('fromFile', () => {
  it('offers the files of a torrent file, without its fillers, and keeps the file', async () => {
    const { service } = rig()
    expect(await service.fromFile(await onDisk(HARBOUR.bytes))).toEqual({
      ok: true,
      offer: { id: expect.any(Number), name: 'Harbour', files: HARBOUR_FILES }
    })
    const kept = await readFile(keptPath(HARBOUR.hash))
    expect(kept).toEqual(keptBytes(HARBOUR))
    expect(kept.includes(PUBLIC_TRACKER)).toBe(true)
    expect(kept.includes(HOME_TRACKER)).toBe(false)
  })

  it('writes the kept file anew over one that is damaged', async () => {
    const { service } = rig()
    await putKept(HARBOUR.hash, 'd8:announce')
    await offered(service)
    expect(await readFile(keptPath(HARBOUR.hash))).toEqual(keptBytes(HARBOUR))
  })

  it('says why a file is no torrent', async () => {
    const { service } = rig()
    expect(await service.fromFile(await onDisk('Dear reader,'))).toEqual({
      ok: false,
      message: 'This is not a torrent file'
    })
    expect(await service.fromFile(path.join(base, 'nowhere.torrent'))).toEqual(UNREADABLE)
    expect(existsSync(folder)).toBe(false)
  })

  it.each([
    ['a folder', () => base],
    ['a device', () => '\\\\.\\NUL'],
    ['no path at all', () => ''],
    ['a path with a zero in it', () => 'C:\\a\0b']
  ])('does not read %s', async (_, file) => {
    expect(await rig().service.fromFile(file())).toEqual(UNREADABLE)
  })

  it('does not take a file of more than 16 MB', async () => {
    const { service } = rig()
    const file = await onDisk(HARBOUR.bytes)
    await truncate(file, BIGGEST + 1)
    expect(await service.fromFile(file)).toEqual({
      ok: false,
      message: 'This torrent file is too big for this app (16 MB at most)'
    })
    // One byte less, and it is read: the zeros behind the torrent are what is wrong then.
    await truncate(file, BIGGEST)
    expect(await service.fromFile(file)).toEqual({
      ok: false,
      message: 'This is not a torrent file'
    })
  })

  it.each(ONLY_FILLERS)('refuses a torrent file of %s, and keeps nothing', async (_, torrent) => {
    const { service } = rig()
    expect(await service.fromFile(await onDisk(torrent.bytes))).toEqual(REFUSED)
    expect(existsSync(folder)).toBe(false)
  })

  it('shows names without the signs that turn the direction of writing, and not without end', async () => {
    const { service } = rig()
    const film = '\u{1F3AC}'
    const torrent = makeTorrent(`\u202Ea${film.repeat(200)}`, [
      { parts: ['sub\u2066', 'photo\u202Egpj.exe'], data: Buffer.alloc(1) }
    ])
    expect(await service.fromFile(await onDisk(torrent.bytes))).toMatchObject({
      ok: true,
      offer: {
        // 300 characters would end in the middle of one that takes two places.
        name: `a${film.repeat(149)}`,
        files: [{ n: 1, path: 'sub/photogpj.exe', bytes: 1 }]
      }
    })
  })

  it('hands on no name without end, and tells files apart that then look alike', async () => {
    const { service } = rig()
    const look = await service.fromFile(await onDisk(ENDLESS.bytes))
    expect(look).toMatchObject({ ok: true, offer: ENDLESS_OFFER })
    expect(service.resolve(idOf(look), [2])).toMatchObject({
      ok: true,
      torrent: { select: '2', bytes: 2000 }
    })
  })

  it.each<[what: string, parts: string[], shown: string]>([
    ['nothing of 300 characters', ['f'.repeat(291), 'film.mkv'], `${'f'.repeat(291)}/film.mkv`],
    [
      'the folders first',
      ['Season 1', 'f'.repeat(400), 'film.mkv'],
      `Season 1/${'f'.repeat(282)}/film.mkv`
    ],
    [
      'folders not through a character',
      [FILM.repeat(200), 'film.mkv'],
      `${FILM.repeat(145)}/film.mkv`
    ],
    ['folders there is no room for', ['sub', `${'n'.repeat(295)}.mkv`], `${'n'.repeat(295)}.mkv`],
    ['the name and not its ending', ['sub', `${'n'.repeat(400)}.mkv`], `${'n'.repeat(296)}.mkv`],
    [
      'a name not through a character',
      ['sub', `a${FILM.repeat(200)}.mkv`],
      `a${FILM.repeat(147)}.mkv`
    ],
    ['what only looks like an ending', [`a.${'b'.repeat(400)}`], `a.${'b'.repeat(298)}`],
    ['the space before an ending', [`${' '.repeat(400)}.exe`], `${' '.repeat(296)}.exe`],
    ['nothing that signs of direction made long', [`sub${'\u202E'.repeat(400)}`, 'a'], 'sub/a']
  ])('of a long path cuts %s', async (_, parts, shown) => {
    const { service } = rig()
    const torrent = makeTorrent('Harbour', [{ parts, data: Buffer.alloc(1) }])
    expect(await service.fromFile(await onDisk(torrent.bytes))).toMatchObject({
      offer: { files: [{ n: 1, path: shown, bytes: 1 }] }
    })
  })

  it('says so when the file cannot be kept, and leaves the one that is there as it was', async () => {
    const { service } = rig()
    await putKept(HARBOUR.hash, 'what was there')
    // A file where the service wants a folder: nothing can be written.
    await writeFile(path.join(folder, 'incoming'), '')
    expect(await service.fromFile(await onDisk(HARBOUR.bytes))).toEqual(NOT_SAVED)
    expect(await readFile(keptPath(HARBOUR.hash), 'utf8')).toBe('what was there')
  })

  it('waits for a program that reads the kept file, and changes nothing under its hands', async () => {
    const { service } = rig()
    await putKept(HARBOUR.hash, 'what was there')
    // As the engine does when it starts a row. Windows replaces no file that is open.
    const reader = await open(keptPath(HARBOUR.hash), 'r')
    const look = service.fromFile(await onDisk(HARBOUR.bytes))
    await until(() => existsSync(path.join(folder, 'incoming', `${HARBOUR.hash}.torrent`)))
    await pause(100)
    expect(await reader.readFile('utf8')).toBe('what was there')
    await reader.close()
    expect((await look).ok).toBe(true)
    expect(await readFile(keptPath(HARBOUR.hash))).toEqual(keptBytes(HARBOUR))
    expect(await readdir(path.join(folder, 'incoming'))).toEqual([])
  })

  it('takes one torrent several times at the same moment', async () => {
    const { service } = rig()
    const file = await onDisk(HARBOUR.bytes)
    const looks = await Promise.all(Array.from({ length: 8 }, () => service.fromFile(file)))
    expect(new Set(looks.map(idOf)).size).toBe(8)
    expect(await readFile(keptPath(HARBOUR.hash))).toEqual(keptBytes(HARBOUR))
    expect(await readdir(path.join(folder, 'incoming'))).toEqual([])
  })
})

describe('resolve', () => {
  it('turns chosen files into a download', async () => {
    const { service } = rig()
    const id = await offered(service)
    const download = {
      ok: true,
      torrent: {
        hash: HARBOUR.hash,
        name: 'Harbour',
        single: false,
        select: '1,3',
        bytes: 71000
      }
    }
    expect(service.resolve(id, [3, 1])).toEqual(download)
    expect(service.resolve(id, [3, 1])).toEqual(download)
  })

  it('names a torrent of one file as that file', async () => {
    const { service } = rig()
    expect(service.resolve(await offered(service, PIER), [1])).toEqual({
      ok: true,
      torrent: { hash: PIER.hash, name: 'pier.mkv', single: true, select: '1', bytes: 500 }
    })
  })

  it('refuses a choice it cannot use', async () => {
    const { service } = rig()
    const id = await offered(service)
    const tooMany = Array.from({ length: 5001 }, (_, i) => i + 1)
    for (const files of [[], [2], [9], [1, 1], [0], [1.5], tooMany]) {
      expect(service.resolve(id, files)).toEqual(CHOOSE)
    }
    expect(service.resolve(id + 1, [1])).toEqual(OUT_OF_DATE)
  })

  it('keeps the newest 20 offers', async () => {
    const { service } = rig()
    const ids: number[] = []
    for (let i = 0; i < 21; i++) ids.push(await offered(service))
    expect(new Set(ids).size).toBe(21)
    expect(service.resolve(ids[0], [1])).toEqual(OUT_OF_DATE)
    expect(service.resolve(ids[1], [1]).ok).toBe(true)
    expect(service.resolve(ids[20], [1]).ok).toBe(true)
  })

  it('forgets an offer after 30 minutes', async () => {
    const { service, later } = rig()
    const id = await offered(service)
    later(29 * MINUTE)
    expect(service.resolve(id, [1]).ok).toBe(true)
    later(2 * MINUTE)
    expect(service.resolve(id, [1])).toEqual(OUT_OF_DATE)
  })
})

describe('fromMagnet', () => {
  it("finds a magnet link's torrent", async () => {
    const { service, searches } = rig()
    const link = `${LINK}&tr=${encodeURIComponent(PUBLIC_TRACKER)}&tr=${encodeURIComponent(HOME_TRACKER)}`
    const look = service.fromMagnet(link)
    await until(() => searches.length === 1)
    expect(searches[0].link).toBe(magnetToAsk(link, isPublic))
    expect(searches[0].link).not.toContain('192.168')
    searches[0].resolve(HARBOUR.bytes)
    expect(await look).toMatchObject({ ok: true, offer: { name: 'Harbour', files: HARBOUR_FILES } })
    expect(service.resolve(idOf(await look), [1]).ok).toBe(true)
    expect(await readFile(keptPath(HARBOUR.hash))).toEqual(keptBytes(HARBOUR))
  })

  it('hands on no name without end', async () => {
    const { service, searches } = rig()
    const look = service.fromMagnet(magnetFor(ENDLESS.hash, 'Harbour'))
    await until(() => searches.length === 1)
    searches[0].resolve(ENDLESS.bytes)
    expect(await look).toMatchObject({ ok: true, offer: ENDLESS_OFFER })
  })

  it('gives up after two minutes', async () => {
    const { service, searches } = rig(50)
    expect(await service.fromMagnet(LINK)).toEqual(NOBODY)
    expect(searches.map((search) => search.cancelled)).toEqual([true])
  })

  it('asks once for a torrent that is asked for twice', async () => {
    const { service, searches } = rig()
    const first = service.fromMagnet(LINK)
    await until(() => searches.length === 1)
    const second = service.fromMagnet(
      `magnet:?xt=urn:btih:${HARBOUR.hash.toUpperCase()}&tr=${encodeURIComponent(PUBLIC_TRACKER)}`
    )
    searches[0].resolve(HARBOUR.bytes)
    expect(idOf(await second)).toBe(idOf(await first))
    expect(await second).toEqual(await first)
    expect(searches).toHaveLength(1)
  })

  it('asks once for two links of the same moment', async () => {
    const { service, searches } = rig()
    const both = Promise.all([service.fromMagnet(LINK), service.fromMagnet(LINK)])
    await until(() => searches.length > 0)
    searches[0].resolve(HARBOUR.bytes)
    const [first, second] = await both
    expect(idOf(second)).toBe(idOf(first))
    expect(searches).toHaveLength(1)
  })

  it('stops looking when told to', async () => {
    const { service, searches } = rig()
    const looks = [service.fromMagnet(LINK), service.fromMagnet(magnetFor(PIER.hash, 'pier'))]
    await until(() => searches.length === 2)
    service.stopLooking()
    expect(await Promise.all(looks)).toEqual([STOPPED, STOPPED])
    expect(searches.map((search) => search.cancelled)).toEqual([true, true])
  })

  it('asks nobody when it is stopped before the search has begun', async () => {
    const { service, searches } = rig()
    const look = service.fromMagnet(LINK)
    service.stopLooking()
    expect(await look).toEqual(STOPPED)
    await pause(50)
    expect(searches).toEqual([])
  })

  it('looks anew for a link that comes right after the stop', async () => {
    const { service, searches } = rig()
    const stopped = service.fromMagnet(LINK)
    await until(() => searches.length === 1)
    service.stopLooking()
    const next = service.fromMagnet(LINK)
    expect(await stopped).toEqual(STOPPED)
    await until(() => searches.length === 2)
    // The end of the first search does not make this one forgotten.
    const joined = service.fromMagnet(LINK)
    searches[1].resolve(HARBOUR.bytes)
    expect(idOf(await joined)).toBe(idOf(await next))
    expect(searches).toHaveLength(2)
  })

  it('takes a torrent that comes in the moment it is told to stop for not found', async () => {
    const { service, searches } = rig()
    const look = service.fromMagnet(LINK)
    await until(() => searches.length === 1)
    searches[0].resolve(HARBOUR.bytes)
    service.stopLooking()
    expect(await look).toEqual(STOPPED)
    await pause(50)
    expect(existsSync(keptPath(HARBOUR.hash))).toBe(false)
  })

  it('looks for two minutes, when nothing else is said', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const { service, searches } = rig()
      const look = service.fromMagnet(LINK)
      while (searches.length === 0) await new Promise((resolve) => setImmediate(resolve))
      vi.advanceTimersByTime(119_999)
      expect(searches[0].cancelled).toBe(false)
      vi.advanceTimersByTime(1)
      expect(searches[0].cancelled).toBe(true)
      expect(await look).toEqual(NOBODY)
    } finally {
      vi.useRealTimers()
    }
  })

  it('leaves no timer behind, whichever way a search ends', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const { service, searches } = rig()
      const begun = async (count: number): Promise<void> => {
        while (searches.length < count) await new Promise((resolve) => setImmediate(resolve))
        expect(vi.getTimerCount()).toBe(1)
      }
      const stopped = service.fromMagnet(LINK)
      await begun(1)
      service.stopLooking()
      // At once, and not only when the engine has ended its search.
      expect(vi.getTimerCount()).toBe(0)
      await stopped

      const failed = service.fromMagnet(LINK)
      await begun(2)
      searches[1].reject(new Error('Download engine is not running'))
      await failed
      expect(vi.getTimerCount()).toBe(0)

      const found = service.fromMagnet(LINK)
      await begun(3)
      searches[2].resolve(HARBOUR.bytes)
      await found
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it("refuses a link it cannot use, and bytes that are another torrent's", async () => {
    const { service, searches } = rig()
    expect(await service.fromMagnet('magnet:?xt=urn:btih:123')).toEqual(BAD_LINK)
    expect(await service.fromMagnet('https://a.example/x.torrent')).toEqual(BAD_LINK)
    expect(searches).toEqual([])
    const look = service.fromMagnet(LINK)
    await until(() => searches.length === 1)
    searches[0].resolve(PIER.bytes)
    expect(await look).toEqual(BAD_LINK)
    expect(existsSync(keptPath(PIER.hash))).toBe(false)
  })

  it('passes on why a search ended', async () => {
    const { service, searches } = rig()
    const look = service.fromMagnet(LINK)
    await until(() => searches.length === 1)
    searches[0].reject(new Error('Download engine is not running'))
    expect(await look).toEqual({ ok: false, message: 'Download engine is not running' })
  })

  it('says what is wrong with a torrent that was found', async () => {
    const { service, searches } = rig()
    const look = service.fromMagnet(LINK)
    await until(() => searches.length === 1)
    searches[0].resolve(Buffer.from('<html>'))
    expect(await look).toEqual({ ok: false, message: 'This is not a torrent file' })
  })

  it.each(ONLY_FILLERS)('refuses a link to a torrent of %s, and keeps nothing', async (_, made) => {
    const { service, searches } = rig()
    const look = service.fromMagnet(magnetFor(made.hash, 'x'))
    await until(() => searches.length === 1)
    searches[0].resolve(made.bytes)
    expect(await look).toEqual(REFUSED)
    expect(existsSync(folder)).toBe(false)
  })

  it('waits for a program that holds the kept file for a moment', async () => {
    const { service, searches } = rig(50)
    await putKept(HARBOUR.hash, keptBytes(HARBOUR))
    const held = await hold(HARBOUR.hash)
    const look = service.fromMagnet(LINK)
    await pause(150)
    await held.close()
    expect(await look).toMatchObject({ ok: true, offer: { files: HARBOUR_FILES } })
    expect(searches).toEqual([])
  })

  it('asks nobody for a torrent whose kept file stays held', async () => {
    const { service, searches } = rig(50)
    await putKept(HARBOUR.hash, keptBytes(HARBOUR))
    await hold(HARBOUR.hash)
    expect(await service.fromMagnet(LINK)).toEqual(UNREADABLE)
    expect(searches).toEqual([])
  })

  it('reads a kept torrent instead of searching', async () => {
    const { service, searches } = rig()
    await putKept(HARBOUR.hash, keptBytes(HARBOUR))
    expect(await service.fromMagnet(LINK)).toMatchObject({
      ok: true,
      offer: { name: 'Harbour', files: HARBOUR_FILES }
    })
    expect(searches).toEqual([])
  })

  it.each([
    ['damaged', 'd8:announce'],
    ["another torrent's", keptBytes(PIER)]
  ])('searches when the kept file is %s', async (_, bytes) => {
    const { service, searches } = rig()
    await putKept(HARBOUR.hash, bytes)
    const look = service.fromMagnet(LINK)
    await until(() => searches.length === 1)
    searches[0].resolve(HARBOUR.bytes)
    expect((await look).ok).toBe(true)
    expect(await readFile(keptPath(HARBOUR.hash))).toEqual(keptBytes(HARBOUR))
  })
})

describe('offerFor', () => {
  const ASKED = 'https://a.example/get?id=1'

  function first(over: Partial<Extract<ProbeResult, { ok: true }>> = {}): ProbeResult {
    return {
      ok: true,
      finalUrl: 'https://cdn.example/f/1',
      fileName: 'get',
      totalBytes: null,
      resumable: false,
      mimeType: 'application/x-bittorrent',
      validator: null,
      viaOtherSite: true,
      ...over
    }
  }

  it.each([
    ['by its type', first()],
    ['by its name', first({ mimeType: 'application/octet-stream', fileName: 'x.TORRENT' })],
    ['of just 16 MB', first({ totalBytes: BIGGEST })]
  ])('opens a web address that answers with a torrent file, known %s', async (_, answer) => {
    const { service, fetch } = rig()
    fetch.mockResolvedValue(HARBOUR.bytes)
    expect(await service.offerFor(ASKED, answer)).toEqual({
      ok: false,
      message: '',
      torrent: { id: expect.any(Number), name: 'Harbour', files: HARBOUR_FILES }
    })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledWith(ASKED, {}, BIGGEST)
    expect(existsSync(keptPath(HARBOUR.hash))).toBe(true)
  })

  it.each<[string, ProbeResult]>([
    ['a zip', first({ mimeType: 'application/zip', fileName: 'x.torrent.zip' })],
    ['an answer that is a refusal', { ok: false, reason: 'Server answered 403', refused: true }],
    ['17 MB', first({ totalBytes: 17 * 1024 * 1024 })]
  ])('leaves %s alone, and fetches nothing', async (_, answer) => {
    const { service, fetch } = rig()
    fetch.mockResolvedValue(HARBOUR.bytes)
    expect(await service.offerFor(ASKED, answer)).toBeNull()
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each([
    ['is no torrent', Buffer.from('<html>')],
    ['cannot be had', null]
  ])('leaves an address alone whose body %s', async (_, body) => {
    const { service, fetch } = rig()
    fetch.mockResolvedValue(body)
    expect(await service.offerFor(ASKED, first())).toBeNull()
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})

describe('fromBrowser', () => {
  const DOWNLOAD = {
    url: 'https://a.example/get?id=1',
    referrer: 'https://a.example/list?page=2#top',
    cookie: 'sid=1',
    userAgent: 'UA/1'
  }

  it("asks for a browser's torrent as the browser would", async () => {
    const { service, fetch } = rig()
    fetch.mockResolvedValue(HARBOUR.bytes)
    expect(await service.fromBrowser(DOWNLOAD)).toMatchObject({
      ok: true,
      offer: { name: 'Harbour', files: HARBOUR_FILES }
    })
    expect(fetch).toHaveBeenLastCalledWith(
      DOWNLOAD.url,
      { Referer: 'https://a.example/list?page=2', 'User-Agent': 'UA/1', Cookie: 'sid=1' },
      BIGGEST,
      3000
    )
    await service.fromBrowser({ ...DOWNLOAD, url: 'https://b.example/x.torrent' })
    expect(fetch).toHaveBeenLastCalledWith(
      'https://b.example/x.torrent',
      { Referer: 'https://a.example/', 'User-Agent': 'UA/1', Cookie: 'sid=1' },
      BIGGEST,
      3000
    )
  })

  it('sends no header it has nothing for', async () => {
    const { service, fetch } = rig()
    await service.fromBrowser({ url: DOWNLOAD.url, referrer: null, cookie: '', userAgent: '' })
    expect(fetch).toHaveBeenLastCalledWith(DOWNLOAD.url, {}, BIGGEST, 3000)
  })

  it.each([
    ['is no torrent', Buffer.from('<html>')],
    ['cannot be had', null]
  ])('answers nothing for a download that %s', async (_, body) => {
    const { service, fetch } = rig()
    fetch.mockResolvedValue(body)
    expect(await service.fromBrowser(DOWNLOAD)).toBeNull()
  })

  it.each(['blob:https://a.example/1', 'data:text/plain,x', 'no address'])(
    'does not ask for %s',
    async (url) => {
      const { service, fetch } = rig()
      expect(await service.fromBrowser({ ...DOWNLOAD, url })).toBeNull()
      expect(fetch).not.toHaveBeenCalled()
    }
  )
})

/** Of a row in the list, what tells where its torrent's files go. */
function row(over: Partial<TorrentRow> = {}): TorrentRow {
  return {
    torrentHash: HARBOUR.hash,
    torrentFiles: '1,3',
    folder: 'C:\\Dl\\Torrents',
    fileName: 'Harbour (1)',
    ...over
  }
}

describe('layout', () => {
  it("lays a row's torrent out", async () => {
    const { service } = rig()
    await offered(service)
    const root = 'C:\\Dl\\Torrents\\Harbour (1)'
    const places = placesOf(readTorrent(HARBOUR.bytes), root)
    expect(await service.layout(row())).toEqual({
      job: {
        file: keptPath(HARBOUR.hash),
        hash: HARBOUR.hash,
        single: false,
        select: '1,3',
        places,
        bytes: 71000
      },
      all: places,
      chosen: [`${root}\\readme.txt`, `${root}\\sub\\film.mkv`]
    })
    expect(places).toHaveLength(3)
  })

  it('lays a torrent of one file out', async () => {
    const { service } = rig()
    await offered(service, PIER)
    const place = 'C:\\Dl\\Torrents\\pier (1).mkv'
    expect(
      await service.layout(
        row({ torrentHash: PIER.hash, torrentFiles: '1', fileName: 'pier (1).mkv' })
      )
    ).toMatchObject({
      job: { single: true, places: [place], bytes: 500 },
      all: [place],
      chosen: [place]
    })
  })

  it("says so when a row's torrent file is gone or is another's", async () => {
    const { service } = rig()
    await expect(service.layout(row())).rejects.toThrow(new Error(FILE_GONE))
    await putKept(HARBOUR.hash, keptBytes(PIER))
    await expect(service.layout(row())).rejects.toThrow(new Error(FILE_GONE))
    await putKept(HARBOUR.hash, keptBytes(HARBOUR))
    // Numbers it does not have, a filler, and words that say nothing.
    for (const torrentFiles of ['1-9', '1-3', '2', '', 'x', '3,1']) {
      await expect(service.layout(row({ torrentFiles }))).rejects.toThrow(new Error(FILE_GONE))
    }
    expect(await service.layout(row())).toBeDefined()
  })

  it('waits for a program that holds the torrent file for a moment', async () => {
    const { service } = rig()
    await putKept(HARBOUR.hash, keptBytes(HARBOUR))
    const held = await hold(HARBOUR.hash)
    const laidOut = service.layout(row())
    const settled = vi.fn()
    laidOut.then(settled, settled)
    await pause(150)
    expect(settled).not.toHaveBeenCalled()
    await held.close()
    expect((await laidOut).chosen).toHaveLength(2)
  })

  it('does not call a torrent file missing that another program holds', async () => {
    const { service } = rig()
    await putKept(HARBOUR.hash, keptBytes(HARBOUR))
    await hold(HARBOUR.hash)
    await expect(service.layout(row())).rejects.toThrow(new Error(UNREADABLE.message))
  })

  it.each([
    ['a second Harbour', 'Harbour', false, 1, 'Harbour (1)'],
    ['a second one with a full stop', 'Ubuntu 24.04', false, 1, 'Ubuntu 24.04 (1)'],
    ['a long name', 'x'.repeat(300), false, 0, 'x'.repeat(120)],
    ['a third long one', 'x'.repeat(300), false, 2, `${'x'.repeat(120)} (2)`],
    ['a second long file', `${'x'.repeat(300)}.mkv`, true, 1, `${'x'.repeat(116)} (1).mkv`],
    ['a device', 'con', false, 0, '_con'],
    ['a second device file', 'nul.txt', true, 1, '_nul (1).txt'],
    ['a control file', 'x.aria2', false, 1, 'x.aria2_ (1)']
  ])('lays out %s under the name its row gets', async (_, name, single, taken, fileName) => {
    const { service } = rig()
    const data = Buffer.alloc(1)
    const made = makeTorrent(name, single ? data : [{ parts: ['a.txt'], data }])
    const chosen = service.resolve(await offered(service, made), [1])
    if (!chosen.ok) throw new Error(chosen.message)
    // As the manager finds a place for it, where so many of that name stand already.
    let left = taken
    const place = freePlace('C:\\Dl\\Torrents', chosen.torrent, () => left-- > 0)
    expect(path.basename(place)).toBe(fileName)
    const laidOut = await service.layout(
      row({ torrentHash: made.hash, torrentFiles: '1', fileName })
    )
    expect(laidOut.all).toEqual([single ? place : `${place}\\a.txt`])
  })

  it.each(['..', '..\\..\\x', '', '.', 'a/b'])(
    'lays nothing out for a row whose name is %j: it would lie elsewhere',
    async (fileName) => {
      const { service } = rig()
      await offered(service)
      await expect(service.layout(row({ fileName }))).rejects.toThrow(new Error(REFUSED.message))
    }
  )

  it('passes on that the path of the folder is too long', async () => {
    const { service } = rig()
    await offered(service)
    await expect(service.layout(row({ folder: `C:\\${'r'.repeat(200)}` }))).rejects.toThrow(
      'The path of the Torrents folder is too long for this torrent'
    )
  })
})

describe('contents', () => {
  it('tells where each chosen file lies in the torrent, fillers counted', async () => {
    const { service } = rig()
    await offered(service)
    expect(await service.contents(row())).toEqual([
      { path: 'readme.txt', bytes: 1000, start: 0 },
      { path: 'sub/film.mkv', bytes: 70000, start: 65536 }
    ])
    expect(await service.contents(row({ torrentFiles: '3' }))).toEqual([
      { path: 'sub/film.mkv', bytes: 70000, start: 65536 }
    ])
  })

  it('cuts names without end as an offer does', async () => {
    const { service } = rig()
    await offered(service, ENDLESS)
    const parts = await service.contents(row({ torrentHash: ENDLESS.hash, torrentFiles: '1-2' }))
    expect(parts.map((part) => part.path)).toEqual(ENDLESS_OFFER.files.map((file) => file.path))
  })

  it('says so when the torrent file is gone', async () => {
    const { service } = rig()
    await expect(service.contents(row())).rejects.toThrow(new Error(FILE_GONE))
  })
})

describe('sweep', () => {
  it('sweeps what no row needs', async () => {
    const { service } = rig()
    const mine = 'a'.repeat(40)
    const old = 'b'.repeat(40)
    const files = [
      `${mine}.torrent`,
      `${old}.torrent`,
      'dht.dat',
      'notes.txt',
      'b.torrent',
      `${old}.torrent.txt`
    ]
    await mkdir(path.join(folder, 'incoming', '3'), { recursive: true })
    await mkdir(path.join(folder, `${'c'.repeat(40)}.torrent`))
    for (const file of files) await writeFile(path.join(folder, file), '')
    await writeFile(path.join(folder, 'incoming', '3', 'x.torrent'), '')
    await writeFile(path.join(folder, 'incoming', 'rest'), '')
    await offered(service)

    await service.sweep([mine])
    expect((await readdir(folder)).sort()).toEqual(
      [
        `${HARBOUR.hash}.torrent`,
        `${'c'.repeat(40)}.torrent`,
        ...files.filter((file) => file !== `${old}.torrent`),
        'incoming'
      ].sort()
    )
    expect(await readdir(path.join(folder, 'incoming'))).toEqual([])
  })

  it('leaves a torrent alone that is handed over while it sweeps', async () => {
    const { service } = rig()
    // It is there from an earlier day, and no row needs it.
    await putKept(HARBOUR.hash, keptBytes(HARBOUR))
    const file = await onDisk(HARBOUR.bytes)
    const looks = [service.fromFile(file), service.fromFile(file)]
    const swept = service.sweep([])
    looks.push(service.fromFile(file), service.fromMagnet(LINK))
    await swept
    for (const look of looks) expect((await look).ok).toBe(true)
    expect(await readFile(keptPath(HARBOUR.hash))).toEqual(keptBytes(HARBOUR))
  })

  it('knows a hash that is in use in whatever letters it is given', async () => {
    const { service } = rig()
    await putKept(HARBOUR.hash, keptBytes(HARBOUR))
    await service.sweep([HARBOUR.hash.toUpperCase()])
    expect(await readdir(folder)).toEqual([`${HARBOUR.hash}.torrent`])
  })

  it('has nothing to do before the folder is there', async () => {
    await rig().service.sweep([])
    expect(existsSync(folder)).toBe(false)
  })
})
