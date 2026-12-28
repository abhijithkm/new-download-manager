import { mkdir, open, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { win32 as path } from 'node:path'
import type { AddResult, DownloadRow, TorrentOffer } from '../../shared/types'
import {
  pageAddress,
  refererFor,
  type NewTorrent,
  type TorrentLayout,
  type TorrentRow
} from '../downloads/manager'
import type { TorrentPart } from '../downloads/details'
import { TORRENT_REFUSED } from '../downloads/torrent-rows'
import type { TorrentSearch } from '../engine/aria2/engine'
import { cleanFileName, endingOf, startOf, withoutDirectionSigns } from '../files/names'
import { isNotThere, patiently } from '../files/patiently'
import type { fetchSmall, ProbeResult } from '../net/probe'
import { numbersOf, placesOf, selectWords, topNameOf } from './layout'
import {
  magnetHash,
  magnetToAsk,
  MAX_TORRENT_BYTES,
  readTorrent,
  writeTorrent,
  type TorrentFile,
  type TorrentMeta
} from './meta'

export type TorrentLook = { ok: true; offer: TorrentOffer } | { ok: false; message: string }

export interface TorrentService {
  /**
   * Once, at the start: removes kept torrent files that no row needs, and whatever a search
   * left.
   */
  sweep(hashesInUse: string[]): Promise<void>
  /** A torrent file on this computer. Never rejects. */
  fromFile(path: string): Promise<TorrentLook>
  /** Never rejects. A link for a torrent that is searched for already waits for the same answer. */
  fromMagnet(link: string): Promise<TorrentLook>
  /** Ends every search. Each answers with "Stopped looking". */
  stopLooking(): void
  /** For ManagerDeps.offerFor. null: the address is no torrent file. */
  offerFor(url: string, first: ProbeResult): Promise<AddResult | null>
  /**
   * A download a browser offers, which by its name or type may be a torrent file. null: it is
   * none.
   */
  fromBrowser(d: {
    url: string
    referrer: string | null
    cookie: string
    userAgent: string
  }): Promise<TorrentLook | null>
  /** The download an offer and the numbers of the chosen files stand for. */
  resolve(
    offerId: number,
    files: number[]
  ): { ok: true; torrent: NewTorrent } | { ok: false; message: string }
  /** For ManagerDeps.torrents. */
  layout(row: TorrentRow): Promise<TorrentLayout>
  /** The files chosen for a row, in the torrent's order. Rejects with an Error for the owner. */
  contents(row: WhichFiles): Promise<TorrentPart[]>
}

/** What of a row tells which files of which torrent it is. */
type WhichFiles = Pick<DownloadRow, 'torrentHash' | 'torrentFiles'>

const TOO_BIG = 'This torrent file is too big for this app (16 MB at most)'
const UNREADABLE = 'Could not read the torrent file'
const NOT_SAVED = 'Could not save the torrent file'
const BAD_LINK = 'This magnet link cannot be used'
const NOBODY_FOUND = 'Nobody who has this torrent could be found. Try again later.'
const STOPPED_LOOKING = 'Stopped looking'
const OUT_OF_DATE = 'That list is out of date. Add the torrent again.'
const CHOOSE = 'Choose at least one file'
const FILE_GONE = "This torrent's file is missing. Add the torrent again, then retry this download."

const LOOK_MS = 120_000
const BROWSER_FETCH_MS = 3000
/** An offer can be chosen from for this long. */
const OFFER_LIFE_MS = 30 * 60_000
const OFFERS_KEPT = 20
/** Characters of a torrent's name, and of the way to each of its files, that the window gets. */
const MAX_SHOWN = 300

const TORRENT_TYPE = 'application/x-bittorrent'
const TORRENT_NAME = /\.torrent$/i
const KEPT_NAME = /^([0-9a-f]{40})\.torrent$/i

/** What of a torrent a choice of its files needs later. */
interface Remembered {
  offer: TorrentOffer
  hash: string
  /** topNameOf */
  name: string
  single: boolean
  at: number
}

/** A search for the torrent of a magnet link. */
interface Search {
  answer: Promise<TorrentLook>
  /** Ends it at once with this answer. */
  end(message: string): void
}

/** What to tell the owner, whichever way it ends. Never rejects. */
function asLook(found: Promise<TorrentOffer>): Promise<TorrentLook> {
  return found.then(
    (offer) => ({ ok: true, offer }),
    (err: unknown) => ({
      ok: false,
      message: err instanceof Error && err.message ? err.message : UNREADABLE
    })
  )
}

function bytesOf(files: { bytes: number }[]): number {
  return files.reduce((sum, file) => sum + file.bytes, 0)
}

/** A file's bytes. null: it holds more than that, also when it grows only while it is read. */
async function readAtMost(file: string, most: number): Promise<Buffer | null> {
  const handle = await open(file, 'r')
  try {
    const about = await handle.stat()
    // A folder can be opened too, and a device can be read for ever.
    if (!about.isFile()) throw new Error('not a file')
    if (about.size > most) return null
    const parts: Buffer[] = []
    // end is the last byte it reads, the first being 0: so it reads one more than is allowed.
    const stream = handle.createReadStream({ end: most, autoClose: false })
    for await (const part of stream) parts.push(part)
    const bytes = Buffer.concat(parts)
    return bytes.length > most ? null : bytes
  } finally {
    await handle.close()
  }
}

/** A torrent file's bytes. Rejects with an Error for the owner. */
async function readFromDisk(file: string): Promise<Buffer> {
  const bytes = await readAtMost(file, MAX_TORRENT_BYTES).catch(() => {
    throw new Error(UNREADABLE)
  })
  if (bytes === null) throw new Error(TOO_BIG)
  return bytes
}

function shownName(meta: TorrentMeta): string {
  return startOf(withoutDirectionSigns(meta.name), MAX_SHOWN)
}

/**
 * The way to a file, for the window. One name can have millions of characters, and to draw them
 * holds the window up for a minute. The folders are cut first, and of the file's name what
 * stands before its ending. Two files can read the same then: the window tells them apart by
 * their numbers.
 */
function shownPath({ parts }: TorrentFile): string {
  const whole = withoutDirectionSigns(parts.join('/'))
  if (whole.length <= MAX_SHOWN) return whole
  const file = whole.slice(whole.lastIndexOf('/') + 1)
  if (file.length > MAX_SHOWN) {
    const ending = endingOf(file)
    return startOf(file, MAX_SHOWN - ending.length) + ending
  }
  const roomForFolders = MAX_SHOWN - file.length - 1
  return roomForFolders < 1 ? file : `${startOf(whole, roomForFolders)}/${file}`
}

/**
 * Reads torrents from files, magnet links and web addresses, keeps the torrent file of each
 * in the app's own folder, and remembers what it read as offers with a number each, so that
 * files can be chosen from one later.
 */
export function createTorrentService(deps: {
  /** <userData>\torrents */
  folder: string
  lookUp(link: string): TorrentSearch
  fetch: typeof fetchSmall
  /** isPublic, or isThisPc for tests and rehearsals: which addresses a torrent may name. */
  keep(address: string): boolean
  now(): Date
  /** How long a magnet link is searched for. Without it, 120000. */
  lookMs?: number
}): TorrentService {
  /** What is in there is swept away at the next start: also a file the app was cut off at. */
  const incoming = path.join(deps.folder, 'incoming')
  /** Oldest first. */
  let offers: Remembered[] = []
  let lastId = 0
  /** By the hash of the torrent. */
  const searches = new Map<string, Search>()
  /** The torrents whose files this service has written. */
  const written = new Set<string>()
  /** The last piece of work on the kept files. */
  let lastWork: Promise<void> = Promise.resolve()

  /**
   * Does one piece of work on the kept files after the other: a file is not replaced while
   * it is read here, and not swept away just as it is written.
   */
  function inTurn<T>(work: () => Promise<T>): Promise<T> {
    const next = lastWork.then(work)
    // Without what it gave: that can be 16 MB, and would stay until the next one.
    lastWork = next.then(
      () => {},
      () => {}
    )
    return next
  }

  function keptPath(hash: string): string {
    return path.join(deps.folder, `${hash}.torrent`)
  }

  /** Writes a torrent's file, over whatever is there. Rejects with an Error for the owner. */
  async function keepFile(meta: TorrentMeta): Promise<void> {
    // Nothing but fillers: an offer of it would be an empty list.
    if (meta.files.every((file) => file.padding)) throw new Error(TORRENT_REFUSED)
    await inTurn(async () => {
      // Under its own name the file is whole or not there, wherever the app is cut off.
      const beside = path.join(incoming, `${meta.hash}.torrent`)
      try {
        await mkdir(incoming, { recursive: true })
        await writeFile(beside, writeTorrent(meta, deps.keep), { flush: true })
        await patiently(() => rename(beside, keptPath(meta.hash)))
        written.add(meta.hash)
      } catch {
        await rm(beside, { force: true }).catch(() => {})
        throw new Error(NOT_SAVED)
      }
    })
  }

  /**
   * The kept torrent with this hash. null: its file is not there, damaged, or another's. Rejects
   * with an Error for the owner when it is there and cannot be read.
   */
  async function keptTorrent(hash: string): Promise<TorrentMeta | null> {
    let bytes: Buffer | null
    try {
      // Between two tries others have their turn.
      bytes = await patiently(() => inTurn(() => readAtMost(keptPath(hash), MAX_TORRENT_BYTES)))
    } catch (err) {
      if (isNotThere(err)) return null
      throw new Error(UNREADABLE, { cause: err })
    }
    try {
      const meta = bytes && readTorrent(bytes)
      return meta?.hash === hash ? meta : null
    } catch {
      return null
    }
  }

  /** The kept torrent of a row, with the numbers of its chosen files. */
  async function chosenOf(row: WhichFiles): Promise<{ meta: TorrentMeta; numbers: number[] }> {
    const meta = await keptTorrent(row.torrentHash ?? '')
    const numbers = numbersOf(row.torrentFiles ?? '')
    const isThere = (file: TorrentFile | undefined): boolean => file?.padding === false
    if (!meta || !numbers?.every((n) => isThere(meta.files[n - 1]))) throw new Error(FILE_GONE)
    return { meta, numbers }
  }

  function offerOf(meta: TorrentMeta): TorrentOffer {
    const files = meta.files.flatMap((file, at) =>
      file.padding ? [] : [{ n: at + 1, path: shownPath(file), bytes: file.bytes }]
    )
    const offer: TorrentOffer = { id: ++lastId, name: shownName(meta), files }
    offers = [
      ...offers,
      {
        offer,
        hash: meta.hash,
        name: topNameOf(meta),
        single: meta.single,
        at: deps.now().getTime()
      }
    ].slice(-OFFERS_KEPT)
    return offer
  }

  /** From a torrent file's bytes to an offer. Rejects with an Error for the owner. */
  async function lookAt(bytes: Buffer): Promise<TorrentOffer> {
    const meta = readTorrent(bytes)
    await keepFile(meta)
    return offerOf(meta)
  }

  /** The same for what an address gives. null: that is no torrent, or cannot be had. */
  async function lookAtAnswer(body: Promise<Buffer | null>): Promise<TorrentOffer | null> {
    try {
      const bytes = await body
      return bytes && (await lookAt(bytes))
    } catch {
      return null
    }
  }

  /** link: what magnetToAsk made. */
  function lookFor(hash: string, link: string): Search {
    /** Only ever rejects: with why the search is over before its time. */
    const cut = Promise.withResolvers<never>()
    let isCut = false
    let search: TorrentSearch | null = null
    let timer: NodeJS.Timeout | undefined

    function end(message: string): void {
      isCut = true
      cut.reject(new Error(message))
      clearTimeout(timer)
      search?.cancel()
    }

    async function ask(): Promise<TorrentMeta> {
      // Told to stop while the kept file was looked at: nobody is asked.
      if (isCut) return cut.promise
      search = deps.lookUp(link)
      timer = setTimeout(() => end(NOBODY_FOUND), deps.lookMs ?? LOOK_MS).unref()
      try {
        const meta = readTorrent(await search.torrent)
        if (meta.hash !== hash) throw new Error(BAD_LINK)
        return meta
      } finally {
        clearTimeout(timer)
      }
    }

    async function find(): Promise<TorrentMeta> {
      const meta = (await keptTorrent(hash)) ?? (await ask())
      // Told to stop just as it was found: then nothing is kept.
      if (isCut) return cut.promise
      await keepFile(meta)
      return meta
    }

    // An offer is made only of what was found in time: nobody would see another.
    return { answer: asLook(Promise.race([cut.promise, find()]).then(offerOf)), end }
  }

  return {
    async sweep(hashesInUse) {
      const inUse = new Set(hashesInUse.map((hash) => hash.toLowerCase()))
      const none = (): [] => []
      // A folder that is not there has nothing in it. What cannot be deleted now is deleted at
      // the next start.
      for (const entry of await readdir(deps.folder, { withFileTypes: true }).catch(none)) {
        const hash = KEPT_NAME.exec(entry.name)?.[1].toLowerCase()
        if (entry.isDirectory() && entry.name === 'incoming') {
          await inTurn(async () => {
            for (const name of await readdir(incoming).catch(none)) {
              await rm(path.join(incoming, name), { recursive: true, force: true }).catch(() => {})
            }
          })
        } else if (entry.isFile() && hash !== undefined && !inUse.has(hash)) {
          await inTurn(async () => {
            if (!written.has(hash)) await rm(keptPath(hash), { force: true }).catch(() => {})
          })
        }
      }
    },

    fromFile: (file) => asLook(readFromDisk(file).then(lookAt)),

    async fromMagnet(link) {
      const hash = magnetHash(link)
      const asked = magnetToAsk(link, deps.keep)
      if (hash === null || asked === null) return { ok: false, message: BAD_LINK }
      const running = searches.get(hash)
      if (running) return running.answer
      const search = lookFor(hash, asked)
      searches.set(hash, search)
      const answer = await search.answer
      // One that was stopped can have given its place to another by now.
      if (searches.get(hash) === search) searches.delete(hash)
      return answer
    },

    stopLooking() {
      for (const search of searches.values()) search.end(STOPPED_LOOKING)
      searches.clear()
    },

    async offerFor(url, first) {
      if (!first.ok || (first.totalBytes ?? 0) > MAX_TORRENT_BYTES) return null
      if (first.mimeType !== TORRENT_TYPE && !TORRENT_NAME.test(first.fileName)) return null
      const torrent = await lookAtAnswer(deps.fetch(url, {}, MAX_TORRENT_BYTES))
      return torrent && { ok: false, message: '', torrent }
    },

    async fromBrowser(d) {
      const target = pageAddress(d.url)
      if (target === null) return null
      const referer = refererFor(pageAddress(d.referrer), target)
      const headers = {
        ...(referer !== null && { Referer: referer }),
        ...(d.userAgent !== '' && { 'User-Agent': d.userAgent }),
        ...(d.cookie !== '' && { Cookie: d.cookie })
      }
      const offer = await lookAtAnswer(
        deps.fetch(d.url, headers, MAX_TORRENT_BYTES, BROWSER_FETCH_MS)
      )
      return offer && { ok: true, offer }
    },

    resolve(offerId, files) {
      const item = offers.find(({ offer }) => offer.id === offerId)
      if (!item || deps.now().getTime() - item.at > OFFER_LIFE_MS) {
        return { ok: false, message: OUT_OF_DATE }
      }
      const numbers = new Set(files)
      const chosen = item.offer.files.filter(({ n }) => numbers.has(n))
      // Fewer than were asked for, when a number came twice or is none of the offer's. No offer
      // has more than 5000 files.
      if (files.length === 0 || chosen.length !== files.length) {
        return { ok: false, message: CHOOSE }
      }
      const { hash, name, single } = item
      const torrent = { hash, name, single, select: selectWords(files), bytes: bytesOf(chosen) }
      return { ok: true, torrent }
    },

    async layout(row) {
      const { torrentHash: hash, torrentFiles: select } = row
      // Every name the app gives a row is clean. With "..", or with none at all, the row's place
      // would be a folder that is not its own, and what is empty in there would be deleted.
      if (cleanFileName(row.fileName) !== row.fileName) throw new Error(TORRENT_REFUSED)
      const { meta, numbers } = await chosenOf(row)
      const places = placesOf(meta, path.join(row.folder, row.fileName))
      const bytes = bytesOf(numbers.map((n) => meta.files[n - 1]))
      return {
        job: { file: keptPath(hash), hash, single: meta.single, select, places, bytes },
        all: places,
        chosen: numbers.map((n) => places[n - 1])
      }
    },

    async contents(row) {
      const { meta, numbers } = await chosenOf(row)
      const chosen = new Set(numbers)
      let start = 0
      return meta.files.flatMap((file, at) => {
        const from = start
        start += file.bytes
        return chosen.has(at + 1) ? [{ path: shownPath(file), bytes: file.bytes, start: from }] : []
      })
    }
  }
}
