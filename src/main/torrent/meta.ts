import { createHash } from 'node:crypto'

export const MAX_TORRENT_BYTES = 16 * 1024 * 1024
export const MAX_TORRENT_FILES = 5000
export const MAX_PIECE_BYTES = 256 * 1024 * 1024

/** Lists and dictionaries inside one another. aria2 gives up at about 50. */
const MAX_DEPTH = 40
/** Texts, numbers, lists and dictionaries together: a file of 16 MB could hold eight million. */
const MAX_VALUES = 1000000
/** The SHA-1 of a piece. */
const PIECE_HASH_BYTES = 20
const MAX_TRACKERS = 100
const MAX_WEB_SEEDS = 20
const MAX_LINK_LENGTH = 8192

// Control characters are exactly what these two patterns are for.
// eslint-disable-next-line no-control-regex
const UNUSABLE_IN_NAME = /[/\u0000-\u001f\u007f]/
// eslint-disable-next-line no-control-regex
const SPACE_OR_CONTROL = /[ \u0000-\u001f\u007f]/
const MAGNET_START = /^magnet:\?/i
const HASH_IN_LINK = /^urn:btih:(?:([0-9A-Fa-f]{40})|([A-Za-z2-7]{32}))$/
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

/** A torrent the app cannot use. The message is in plain words, for the owner. */
export class TorrentError extends Error {}

export interface TorrentFile {
  /** As the torrent names it, part by part. Never used as a path. */
  parts: string[]
  bytes: number
  /** A filler between files. Never shown, never chosen. */
  padding: boolean
}

export interface TorrentMeta {
  /** 40 small hex characters: the SHA-1 of the info part as it stands in the file. */
  hash: string
  name: string
  /**
   * One file, saved under the torrent's own name. files then has that one entry, with parts
   * [name].
   */
  single: boolean
  files: TorrentFile[]
  /** The bytes of the info part, as they stand in the file. */
  info: Uint8Array
  /** Where to ask who has it, group by group, as the file gives it. Not yet looked at. */
  trackers: string[][]
  /** Web addresses that hold the files too. Not yet looked at. */
  webSeeds: string[]
}

/** What a torrent file is made of. A text can hold any bytes: here each is one character. */
type Value = string | number | Value[] | Dictionary
type Dictionary = Map<Key, Value>
type Key = `=${string}`

/**
 * A key as a Dictionary holds it. The V8 of Electron files a text that looks like a whole number
 * under a hash anyone can work out, so a small file could have all its keys land in one place
 * and freeze the app for minutes. With a sign in front no key looks like a number.
 */
function keyFor(text: string): Key {
  return `=${text}`
}

const ZERO = '0'.charCodeAt(0)
const NINE = '9'.charCodeAt(0)
const MINUS = '-'.charCodeAt(0)
const COLON = ':'.charCodeAt(0)
const NUMBER = 'i'.charCodeAt(0)
const LIST = 'l'.charCodeAt(0)
const DICTIONARY = 'd'.charCodeAt(0)
const END = 'e'.charCodeAt(0)

function noTorrent(): TorrentError {
  return new TorrentError('This is not a torrent file')
}

/**
 * Reads a whole file as one dictionary. aria2 reads such files more loosely: it passes over
 * letters before the digits of a number, and takes a torrent's hash from the info part as it
 * would write it again, with the keys in order and no zeros in front of a number. Of a key that
 * stands there twice it dies. So this reader takes only what both read the same.
 */
function dictionaryOf(bytes: Uint8Array): { top: Dictionary; info: Uint8Array } {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length)
  let info = { from: 0, to: 0 }
  let at = 0
  let values = 0
  // Told only at the end: a file that is no torrent file at all is not a damaged one.
  let damaged = false

  /** Past 2^53 it no longer counts exactly, but what it gives is still past every limit here. */
  function digits(inInfo: boolean): number {
    const from = at
    let number = 0
    while (bytes[at] >= ZERO && bytes[at] <= NINE) number = number * 10 + (bytes[at++] - ZERO)
    if (at === from) throw noTorrent()
    if (inInfo && bytes[from] === ZERO && at - from > 1) damaged = true
    return number
  }

  function number(inInfo: boolean): number {
    at++
    const negative = bytes[at] === MINUS
    if (negative) at++
    const size = digits(inInfo)
    if (bytes[at++] !== END) throw noTorrent()
    if (inInfo && negative && size === 0) damaged = true
    return negative ? -size : size
  }

  function text(inInfo: boolean): string {
    const length = digits(inInfo)
    const from = at + 1
    if (bytes[at] !== COLON || length > bytes.length - from) throw noTorrent()
    at = from + length
    return buffer.toString('latin1', from, at)
  }

  function list(depth: number, inInfo: boolean): Value[] {
    const entries: Value[] = []
    at++
    while (bytes[at] !== END) entries.push(value(depth + 1, inInfo))
    at++
    return entries
  }

  function dictionary(depth: number, inInfo: boolean): Dictionary {
    const entries: Dictionary = new Map()
    let last = ''
    at++
    while (bytes[at] !== END) {
      const name = value(depth + 1, inInfo)
      if (typeof name !== 'string') throw noTorrent()
      const key = keyFor(name)
      if (entries.has(key) || (inInfo && name < last)) damaged = true
      last = name
      const isInfo = depth === 1 && name === 'info'
      const from = at
      entries.set(key, value(depth + 1, inInfo || isInfo))
      if (isInfo) info = { from, to: at }
    }
    at++
    return entries
  }

  /** depth: how many lists and dictionaries this one would be, with those around it. */
  function value(depth: number, inInfo: boolean): Value {
    if (++values > MAX_VALUES) throw noTorrent()
    const first = bytes[at]
    if (first === NUMBER) return number(inInfo)
    if (first !== LIST && first !== DICTIONARY) return text(inInfo)
    if (depth > MAX_DEPTH) throw noTorrent()
    return first === LIST ? list(depth, inInfo) : dictionary(depth, inInfo)
  }

  const top = value(1, false)
  if (!(top instanceof Map) || at !== bytes.length) throw noTorrent()
  if (damaged) throw new TorrentError('This torrent file is damaged')
  // A copy: what was read stays as it was, and does not keep the rest of the file in memory.
  return { top, info: new Uint8Array(bytes.subarray(info.from, info.to)) }
}

function asText(value: Value | undefined): string {
  if (typeof value !== 'string') throw noTorrent()
  return value
}

function asNumber(value: Value | undefined, least: number, most: number): number {
  if (typeof value !== 'number' || value < least || value > most) throw noTorrent()
  return value
}

function asDictionary(value: Value | undefined): Dictionary {
  if (!(value instanceof Map)) throw noTorrent()
  return value
}

function asFullList(value: Value | undefined): Value[] {
  if (!Array.isArray(value) || value.length === 0) throw noTorrent()
  return value
}

function asPath(value: Value | undefined): string[] {
  return asFullList(value).map(asText)
}

/** What stands under a key, or in its place what stands under the same key for UTF-8. */
function inUtf8<T>(from: Dictionary, name: string, as: (value: Value | undefined) => T): T {
  const plain = as(from.get(keyFor(name)))
  const other = keyFor(`${name}.utf-8`)
  return from.has(other) ? as(from.get(other)) : plain
}

function decoded(text: string): string {
  return Buffer.from(text, 'latin1').toString('utf8')
}

/** aria2 refuses these names whatever place it is given, and no path can be made of them. */
function usableName(text: string): string {
  const name = decoded(text)
  if (name === '' || name === '.' || name === '..' || UNUSABLE_IN_NAME.test(name)) {
    throw new TorrentError('This torrent has file names this app cannot use')
  }
  return name
}

/** Some programs put fillers between files, so that each file starts with a piece of its own. */
function isFiller(parts: string[], mark: Value | undefined): boolean {
  if (typeof mark === 'string' && mark.includes('p')) return true
  if (parts.length > 1 && parts[0] === '.pad') return true
  return parts[parts.length - 1].startsWith('_____padding_file_')
}

function textsIn(value: Value | undefined): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((entry) => typeof entry === 'string').map(decoded)
}

function trackersIn(top: Dictionary): string[][] {
  const list = top.get(keyFor('announce-list'))
  const groups = Array.isArray(list) ? list.map(textsIn).filter((group) => group.length > 0) : []
  const only = top.get(keyFor('announce'))
  return groups.length === 0 && typeof only === 'string' ? [[decoded(only)]] : groups
}

/** Throws a TorrentError. */
export function readTorrent(bytes: Uint8Array): TorrentMeta {
  if (bytes.length > MAX_TORRENT_BYTES) {
    throw new TorrentError('This torrent file is too big for this app (16 MB at most)')
  }
  const { top, info } = dictionaryOf(bytes)
  const about = asDictionary(top.get(keyFor('info')))
  const isNewer = about.has(keyFor('file tree')) || about.has(keyFor('meta version'))
  if (isNewer && !about.has(keyFor('pieces'))) {
    throw new TorrentError('This torrent is in a newer format this app cannot use')
  }

  const name = inUtf8(about, 'name', asText)
  const pieceBytes = asNumber(about.get(keyFor('piece length')), 1, MAX_PIECE_BYTES)
  const pieces = asText(about.get(keyFor('pieces')))
  const single = about.has(keyFor('length'))
  if (single === about.has(keyFor('files'))) throw noTorrent()
  const entries = single ? [about] : asFullList(about.get(keyFor('files'))).map(asDictionary)
  const files = entries.map((entry) => ({
    path: single ? [name] : inUtf8(entry, 'path', asPath),
    bytes: asNumber(entry.get(keyFor('length')), 0, Number.MAX_SAFE_INTEGER),
    mark: entry.get(keyFor('attr'))
  }))
  const total = files.reduce((sum, file) => sum + file.bytes, 0)
  if (total < 1 || total > Number.MAX_SAFE_INTEGER) throw noTorrent()
  if (pieces.length !== PIECE_HASH_BYTES * Math.ceil(total / pieceBytes)) throw noTorrent()

  if (files.length > MAX_TORRENT_FILES) {
    throw new TorrentError('This torrent has too many files for this app (5000 at most)')
  }
  const list = top.get(keyFor('url-list'))
  return {
    hash: createHash('sha1').update(info).digest('hex'),
    name: usableName(name),
    single,
    files: files.map((file) => {
      const parts = file.path.map(usableName)
      return { parts, bytes: file.bytes, padding: isFiller(parts, file.mark) }
    }),
    info,
    trackers: trackersIn(top),
    webSeeds: typeof list === 'string' ? [decoded(list)] : textsIn(list)
  }
}

/** What stands under a name in a magnet link, in order. Nothing, when it is no magnet link. */
function valuesIn(link: string, name: string): string[] {
  if (link.length > MAX_LINK_LENGTH || SPACE_OR_CONTROL.test(link)) return []
  if (!MAGNET_START.test(link)) return []
  const parts = link.slice('magnet:?'.length).split('&')
  return parts.flatMap((part) => {
    if (!part.startsWith(`${name}=`)) return []
    try {
      // A text from inside the app can hold half a character, which cannot be encoded again.
      return [decodeURIComponent(part.slice(name.length + 1)).toWellFormed()]
    } catch {
      // Not encoded as it should be: it says nothing.
      return []
    }
  })
}

/** The hash a magnet link names, in small hex. null: no magnet link this app can use. */
export function magnetHash(link: string): string | null {
  for (const value of valuesIn(link, 'xt')) {
    const [, hex, letters] = HASH_IN_LINK.exec(value) ?? []
    if (hex) return hex.toLowerCase()
    if (letters) {
      let number = 0n
      for (const letter of letters.toUpperCase()) {
        number = number * 32n + BigInt(BASE32.indexOf(letter))
      }
      return number.toString(16).padStart(40, '0')
    }
  }
  return null
}

/** magnet:?xt=urn:btih:<hash>&dn=<the name, percent-encoded> */
export function magnetFor(hash: string, name: string): string {
  return `magnet:?xt=urn:btih:${hash}&dn=${encodeURIComponent(name)}`
}

/** The first of these addresses that keep lets through, each once. A group left empty goes. */
function keptOf(groups: string[][], keep: (address: string) => boolean, most: number): string[][] {
  const kept = new Set<string>()
  const isKept = (address: string): boolean => {
    if (kept.size === most || kept.has(address) || !keep(address)) return false
    kept.add(address)
    return true
  }
  return groups.map((group) => group.filter(isKept)).filter((group) => group.length > 0)
}

function writtenText(text: string): string {
  return `${Buffer.byteLength(text)}:${text}`
}

function writtenList(entries: string[]): string {
  return `l${entries.join('')}e`
}

/**
 * The torrent file the app keeps and aria2 gets: announce-list, info and url-list in this
 * order, and nothing else. Of the addresses it holds only those that keep lets through.
 */
export function writeTorrent(meta: TorrentMeta, keep: (address: string) => boolean): Buffer {
  const groups = keptOf(meta.trackers, keep, MAX_TRACKERS).map((group) =>
    writtenList(group.map(writtenText))
  )
  const seeds = keptOf([meta.webSeeds], keep, MAX_WEB_SEEDS).flat().map(writtenText)
  const trackerPart = groups.length > 0 ? writtenText('announce-list') + writtenList(groups) : ''
  const seedPart = seeds.length > 0 ? writtenText('url-list') + writtenList(seeds) : ''
  return Buffer.concat([
    Buffer.from(`d${trackerPart}${writtenText('info')}`),
    meta.info,
    Buffer.from(`${seedPart}e`)
  ])
}

/**
 * The link aria2 gets for a magnet link: magnet:?xt=urn:btih:<hash> and a tr for each tracker
 * that keep lets through, percent-encoded. null: no magnet link this app can use.
 */
export function magnetToAsk(link: string, keep: (address: string) => boolean): string | null {
  const hash = magnetHash(link)
  if (hash === null) return null
  const trackers = keptOf([valuesIn(link, 'tr')], keep, MAX_TRACKERS).flat()
  const asked = trackers.map((tracker) => `&tr=${encodeURIComponent(tracker)}`)
  return `magnet:?xt=urn:btih:${hash}${asked.join('')}`
}
