import { win32 as path } from 'node:path'
import { cleanFileName, cutName } from '../files/names'
import { MAX_TORRENT_FILES, TorrentError, type TorrentMeta } from './meta'

/** Of a whole path, before a number is added to it. aria2 fails at a path of more than 260. */
export const MAX_PATH_LENGTH = 240
/** Of the folder of a torrent of several files: it leaves 39 characters for a name in it. */
const MAX_FOLDER_LENGTH = 200
const MAX_TOP_NAME_LENGTH = 120
/** The names Windows makes up itself have eight characters, a full stop and three more at most. */
const MAX_SHORT_NAME_LENGTH = 12
/** aria2 writes its control file as x.aria2__temp and then calls it x.aria2. */
const CONTROL_FILE = /\.aria2(__temp)?$/i

/** Windows itself can have called another file LONGFI~1.TXT, beside its long name. */
function apartFromShortNames(name: string): string {
  return name.length <= MAX_SHORT_NAME_LENGTH ? name.replace(/~(?=\d)/g, '_') : name
}

function apartFromControlFiles(name: string): string {
  return CONTROL_FILE.test(name) ? `${name}_` : name
}

/**
 * The name a torrent's file or folder gets in the Torrents folder, before a taken name gets a
 * number.
 */
export function topNameOf(meta: TorrentMeta): string {
  const name = cutName(cleanFileName(meta.name), MAX_TOP_NAME_LENGTH, meta.single)
  if (!CONTROL_FILE.test(name)) return name
  // Where there is no room for one more character, it takes the place of the last one.
  return `${name.slice(0, MAX_TOP_NAME_LENGTH - 1)}_`
}

/** The folders on the way to a file, from the outermost on: of a\b\c.txt they are a and a\b. */
function foldersOf(way: string): string[] {
  const folders: string[] = []
  for (let at = way.indexOf('\\'); at >= 0; at = way.indexOf('\\', at + 1)) {
    folders.push(way.slice(0, at))
  }
  return folders
}

/**
 * The way from a torrent's folder to one of its files, before a taken one gets a number. room is
 * how long it may be, and files are the ways of the files before it, in capitals. Where the
 * torrent's own path does not do, the file goes directly into the folder.
 */
function wayOf(parts: string[], room: number, files: Set<string>): string {
  const names = parts.map((part) => apartFromShortNames(cleanFileName(part)))
  // Directly in the folder nothing but aria2's control file has a name like that.
  names[0] = apartFromControlFiles(names[0])
  const way = names.join('\\')
  // The length comes first: to look at each folder of a path of 100000 takes all the memory.
  if (way.length <= room && !foldersOf(way.toUpperCase()).some((folder) => files.has(folder))) {
    return way
  }

  const name = apartFromControlFiles(names[names.length - 1])
  // A cut can leave a name of either kind again. Here there is no room for one more character.
  const cut = apartFromShortNames(cutName(name, room, true))
  return CONTROL_FILE.test(cut) ? `${cut.slice(0, -1)}_` : cut
}

/**
 * Where each file of a torrent goes, in the torrent's order, as full paths. root is the
 * torrent's own file (one file) or its own folder (several). Throws a TorrentError.
 */
export function placesOf(meta: TorrentMeta, root: string): string[] {
  if (root.length > (meta.single ? MAX_PATH_LENGTH : MAX_FOLDER_LENGTH)) {
    throw new TorrentError('The path of the Torrents folder is too long for this torrent')
  }
  if (meta.single) return [root]

  const room = MAX_PATH_LENGTH - root.length - 1
  // The ways taken so far, in capitals: Windows makes no difference between a.txt and A.TXT.
  const files = new Set<string>()
  const folders = new Set<string>()
  const lastNumbers = new Map<string, number>()
  const isTaken = (way: string): boolean => {
    const inCapitals = way.toUpperCase()
    return files.has(inCapitals) || folders.has(inCapitals)
  }

  return meta.files.map(({ parts }) => {
    const wanted = wayOf(parts, room, files)
    const ending = path.extname(wanted)
    const start = wanted.slice(0, wanted.length - ending.length)
    // It goes on from the last number. From 1 on, 5000 files of one name would take seconds.
    let number = lastNumbers.get(wanted.toUpperCase()) ?? 0
    let way = wanted
    while (isTaken(way)) way = `${start} (${++number})${ending}`
    lastNumbers.set(wanted.toUpperCase(), number)

    files.add(way.toUpperCase())
    for (const folder of foldersOf(way.toUpperCase())) folders.add(folder)
    return `${root}\\${way}`
  })
}

/** aria2's words for a set of file numbers, 1 being the first file: "1-3,7". */
export function selectWords(numbers: number[]): string {
  const sorted = [...new Set(numbers)].sort((a, b) => a - b)
  const words: string[] = []
  for (let from = 0; from < sorted.length;) {
    let to = from
    while (sorted[to + 1] === sorted[to] + 1) to++
    words.push(from === to ? `${sorted[from]}` : `${sorted[from]}-${sorted[to]}`)
    from = to + 1
  }
  return words.join(',')
}

/** The numbers such words name, in order. null: they are no such words. */
export function numbersOf(words: string): number[] | null {
  const numbers: number[] = []
  for (const word of words.split(',')) {
    const [, first, last = first] = /^([1-9]\d*)(?:-([1-9]\d*))?$/.exec(word) ?? []
    if (first === undefined) return null
    const from = Number(first)
    const to = Number(last)
    if (from <= (numbers.at(-1) ?? 0) || to < from || to > MAX_TORRENT_FILES) return null
    for (let number = from; number <= to; number++) numbers.push(number)
  }
  return numbers
}
